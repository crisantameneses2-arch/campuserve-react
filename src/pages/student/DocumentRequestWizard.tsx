import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import {
  useEffect,
  useMemo,
  useState,
} from "react";
import { createPortal } from "react-dom";

import StepProgress from "../../components/document-request/StepProgress";
import DailyRequestCapacity from "../../components/request-capacity/DailyRequestCapacity";
import PaperPlaneAnimation from "../../components/PaperPlaneAnimation/PaperPlaneAnimation";
import StepMethod from "../../components/document-request/StepMethod";
import StepDocuments, {
  type SelectedDocument,
} from "../../components/document-request/StepDocuments";
import StepDetails from "../../components/document-request/StepDetails";
import { formatPeso } from "../../components/document-request/formatPeso";
import { getCollegeTone } from "../../components/document-request/collegeTone";
import "../../components/document-request/DocumentRequestWizard.css";


import {
  cancelDraftGroupDocumentRequest,
  createDocumentRequest,
  createDraftGroupDocumentRequest,
  createGroupMember,
  MAX_GROUP_INVITES,
  finalizeDraftGroupDocumentRequest,
  removeDraftGroupMember,
  subscribeToDocumentRequest,
  subscribeToGroupRequestMembers,
} from "../../services/documentRequests";
import { announceGroupInvites } from "../../services/transactionEvents";
import {
  lookupGroupStudent,
  type GroupStudent,
} from "../../services/groupRequests";


import { DOCUMENTS } from "../../constants/documents";
import { subscribeToDocumentCatalog, type DocumentCatalogItem } from "../../services/documentCatalog";

/* =========================================================
   TYPES
========================================================= */

type DocumentRequestWizardProps = {
  studentId: string;
  studentName: string;
  draftRequestId?: string | null;
  onBackToDashboard: () => void;
};

type GroupMemberStatus =
  | "PENDING"
  | "ACCEPTED"
  | "DECLINED";

type GroupMember = {
  member_id?: string;
  student_id: string;
  invitation_status: GroupMemberStatus;
  invitation_sent?: boolean;
  invited_at?: unknown;
  responded_at?: unknown;
};

type RequestStatus =
  | "DRAFT"
  | "PENDING"
  | "APPROVED"
  | "PROCESSING"
  | "COMPLETED"
  | "CANCELLED"
  | string;

/* =========================================================
   SAVED PROGRESS
========================================================= */

/*
 * The wizard unmounts when the student opens another page, so its
 * progress is kept in sessionStorage (this browser tab only). On return
 * the student chooses to continue it or start a new request.
 */
type SavedProgress = {
  currentStep: number;
  furthestStep: number;
  requestMethod: "OWN" | "WITH_OTHERS";
  groupRequestId: string | null;
  confirmedGroupSignature: string | null;
  selectedDocuments: SelectedDocument[];
  purpose: string;
};

function progressKey(studentId: string) {
  return `campuserve:request-progress:${studentId}`;
}

function readSavedProgress(studentId: string): SavedProgress | null {
  try {
    const raw = sessionStorage.getItem(progressKey(studentId));
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<SavedProgress>;
    if (
      typeof saved.currentStep !== "number" ||
      !Array.isArray(saved.selectedDocuments)
    ) {
      return null;
    }
    return {
      currentStep: Math.min(3, Math.max(1, saved.currentStep)),
      furthestStep: Math.min(3, Math.max(1, saved.furthestStep ?? saved.currentStep)),
      requestMethod: saved.requestMethod === "WITH_OTHERS" ? "WITH_OTHERS" : "OWN",
      groupRequestId: saved.groupRequestId ?? null,
      confirmedGroupSignature: saved.confirmedGroupSignature ?? null,
      selectedDocuments: saved.selectedDocuments,
      purpose: saved.purpose ?? "",
    };
  } catch {
    return null;
  }
}

function clearSavedProgress(studentId: string) {
  try {
    sessionStorage.removeItem(progressKey(studentId));
  } catch {
    // Storage unavailable (e.g. private mode): nothing to clear.
  }
}

/* =========================================================
   COMPONENT
========================================================= */
export default function DocumentRequestWizard({
  studentId,
  studentName,
  draftRequestId = null,
  onBackToDashboard,
}: DocumentRequestWizardProps) {
  const { t } = useStudentTranslation();
  /* =======================================================
     WIZARD STATE
  ======================================================= */

  const [currentStep, setCurrentStep] =
    useState(1);

  /*
   * The furthest step the student has reached.
   * Lets students go back to an earlier step to review
   * their choices, then jump straight back again.
   */
  const [furthestStep, setFurthestStep] =
    useState(1);

  useEffect(() => {
    setFurthestStep((step) =>
      Math.max(step, currentStep)
    );
  }, [currentStep]);

  /* =======================================================
     STEP 1 - REQUEST METHOD
  ======================================================= */

  const [requestMethod, setRequestMethod] =
    useState<"OWN" | "WITH_OTHERS">(
      "OWN"
    );

  const [groupMembers, setGroupMembers] =
    useState<GroupMember[]>([]);

  /*
   * Actual Firestore document request ID.
   *
   * OWN:
   *   Created when finally submitted.
   *
   * WITH_OTHERS:
   *   Created as DRAFT when the first
   *   invitation is created.
   */
  const [groupRequestId, setGroupRequestId] =
    useState<string | null>(null);

  const [groupRequestStatus, setGroupRequestStatus] =
    useState<RequestStatus>("DRAFT");
  useEffect(() => {
    if (!draftRequestId) return;

    setRequestMethod("WITH_OTHERS");
    setGroupRequestId(draftRequestId);
    setGroupRequestStatus("DRAFT");
    setCurrentStep(1);
    setError("");
  }, [draftRequestId]);

  const [creatingGroupRequest, setCreatingGroupRequest] =
    useState(false);

  const [sendingInvitation, setSendingInvitation] =
    useState(false);

  /*
   * Confirmation box shown after all
   * invitations have received a response.
   */
  const [showGroupConfirmation, setShowGroupConfirmation] =
    useState(false);

  /*
   * Name and department of each invited student, looked up from their
   * account when the confirmation pop-up opens. null = no account found.
   */
  const [memberProfiles, setMemberProfiles] =
    useState<Record<string, GroupStudent | null>>({});

  useEffect(() => {
    if (!showGroupConfirmation) return;

    const missing = groupMembers
      .map((member) => member.student_id)
      .filter((id) => !(id in memberProfiles));

    if (missing.length === 0) return;

    let cancelled = false;

    void Promise.all(
      missing.map((id) =>
        lookupGroupStudent(id).catch(() => null)
      )
    ).then((results) => {
      if (cancelled) return;
      setMemberProfiles((current) => {
        const next = { ...current };
        missing.forEach((id, index) => {
          next[id] = results[index];
        });
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [showGroupConfirmation, groupMembers, memberProfiles]);

  /* Escape closes the confirmation pop-up. */
  useEffect(() => {
    if (!showGroupConfirmation) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setShowGroupConfirmation(false);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showGroupConfirmation]);

  /* =======================================================
     STEP 2 - DOCUMENTS
  ======================================================= */

  const [selectedDocuments, setSelectedDocuments] =
    useState<SelectedDocument[]>([]);
  const [documentCatalog, setDocumentCatalog] = useState<DocumentCatalogItem[]>(DOCUMENTS);

  useEffect(() => subscribeToDocumentCatalog(setDocumentCatalog, (catalogError) => {
    console.warn("Could not load live document prices; using the default catalog:", catalogError);
  }), []);

  useEffect(() => {
    setSelectedDocuments((current) => current.map((selected) => {
      const catalogDocument = documentCatalog.find((document) => document.id === selected.id);
      if (!catalogDocument) return selected;
      const quantity = Math.min(selected.quantity, catalogDocument.maxPerTransaction);
      return {
        ...selected,
        document_type: catalogDocument.id === "others" ? "Others" : catalogDocument.name,
        quantity,
        unit_price: catalogDocument.price,
        subtotal: catalogDocument.price === null ? null : catalogDocument.price * quantity,
      };
    }));
  }, [documentCatalog]);

  /* =======================================================
     STEP 3 - DETAILS
  ======================================================= */

  const [purpose, setPurpose] =
    useState("");

  /* =======================================================
     SUBMISSION STATE
  ======================================================= */

  const [loading, setLoading] =
    useState(false);
  const [cancellingDraft, setCancellingDraft] = useState(false);

  const [error, setError] =
    useState("");

  const [successRequestId, setSuccessRequestId] =
    useState<string | null>(null);

  // Each step (and the success screen) starts at the top of the page,
  // not wherever the previous step was scrolled to.
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [currentStep, successRequestId]);

  /* Success screen phases:
     1. "plane": a big paper plane in the middle of the screen — the
        document shows for 2 s, then folds and flies away in 2 s;
     2. "details": "Successfully sent!" with the request details. */
  const [successPhase, setSuccessPhase] = useState<"plane" | "details">("plane");

  useEffect(() => {
    if (successRequestId) setSuccessPhase("plane");
  }, [successRequestId]);

  /* =======================================================
     CALCULATED VALUES
  ======================================================= */

  const numberOfCopies = useMemo(() => {
    return selectedDocuments.reduce(
      (total, document) =>
        total + document.quantity,
      0
    );
  }, [selectedDocuments]);

  const amountPerMember = useMemo(() => {
    return selectedDocuments.reduce(
      (total, document) =>
        total +
        (document.subtotal ?? 0),
      0
    );
  }, [selectedDocuments]);

  /* =======================================================
     DOCUMENT CATALOG
  ======================================================= */

  function getCatalogDocument(
    documentId: string
  ) {
    return documentCatalog.find(
      (document) =>
        document.id === documentId
    );
  }

  /* =======================================================
     GROUP REQUEST - CREATE DRAFT
  ======================================================= */

  async function ensureGroupDraft(): Promise<string> {
    if (groupRequestId) {
      return groupRequestId;
    }

    if (creatingGroupRequest) {
      throw new Error(
        "A group request is already being created."
      );
    }

    if (!studentId.trim()) {
      throw new Error(
        "Your student account could not be identified."
      );
    }

    try {
      setCreatingGroupRequest(true);

      const requestId =
        await createDraftGroupDocumentRequest(
          studentId
        );

      setGroupRequestId(requestId);
      setGroupRequestStatus("DRAFT");

      return requestId;
    } finally {
      setCreatingGroupRequest(false);
    }
  }

  /* =======================================================
     GROUP REQUEST - SUBSCRIBE TO REQUEST
  ======================================================= */

  useEffect(() => {
    if (
      requestMethod !== "WITH_OTHERS" ||
      !groupRequestId
    ) {
      return;
    }

    const unsubscribe =
      subscribeToDocumentRequest(
        groupRequestId,
        (requestData) => {
          if (!requestData) {
            setGroupRequestStatus("CANCELLED");
            return;
          }

          const status =
            String(
              requestData.status ??
              "DRAFT"
            );

          setGroupRequestStatus(
            status
          );
        }
      );

    return unsubscribe;
  }, [
    requestMethod,
    groupRequestId,
  ]);

  /* =======================================================
     GROUP REQUEST - SUBSCRIBE TO MEMBERS
  ======================================================= */

  useEffect(() => {
    if (
      requestMethod !== "WITH_OTHERS" ||
      !groupRequestId
    ) {
      return;
    }

    const unsubscribe =
      subscribeToGroupRequestMembers(
        groupRequestId,
        (members) => {
          const normalizedMembers =
            members.map((member) => ({
              member_id:
                typeof member.member_id ===
                  "string"
                  ? member.member_id
                  : undefined,

              student_id:
                String(
                  member.student_id ??
                  ""
                ),

              invitation_status:
                (
                  member.invitation_status ??
                  "PENDING"
                ) as GroupMemberStatus,

              invitation_sent:
                Boolean(
                  member.invitation_sent
                ),

              invited_at:
                member.invited_at,

              responded_at:
                member.responded_at,
            }));

          setGroupMembers(
            normalizedMembers
          );
        }
      );

    return unsubscribe;
  }, [
    requestMethod,
    groupRequestId,
  ]);

  /* =======================================================
     GROUP REQUEST - STATUS HELPERS
  ======================================================= */

  const isGroupDraft =
    requestMethod === "WITH_OTHERS" &&
    groupRequestStatus === "DRAFT";

  const hasPendingMembers =
    groupMembers.some(
      (member) =>
        member.invitation_status ===
        "PENDING"
    );

  const acceptedStudentIds = [...new Set(groupMembers
    .filter((member) => member.invitation_status === "ACCEPTED")
    .map((member) => member.student_id))];
  const hasAcceptedMembers = acceptedStudentIds.length > 0;
  const memberCount = requestMethod === "WITH_OTHERS" ? acceptedStudentIds.length + 1 : 1;
  const totalAmount = amountPerMember * memberCount;
  const busy = loading || sendingInvitation || creatingGroupRequest || cancellingDraft;

  const allMembersAnswered =
    groupMembers.length > 0 &&
    !hasPendingMembers;

  /*
   * Remembers which group (members + responses) the
   * student already confirmed, so going back to Step 1
   * and pressing Next again does not ask a second time.
   * Any change to the members resets it.
   */
  const groupSignature = groupMembers
    .map(
      (member) =>
        `${member.student_id}:${member.invitation_status}`
    )
    .sort()
    .join("|");

  const [confirmedGroupSignature, setConfirmedGroupSignature] =
    useState<string | null>(null);

  const isGroupConfirmed =
    requestMethod === "WITH_OTHERS" &&
    confirmedGroupSignature !== null &&
    confirmedGroupSignature === groupSignature;

  /* =======================================================
     SAVED PROGRESS - CONTINUE OR START NEW
  ======================================================= */

  /*
   * Unfinished progress found when the page opens. While it is set the
   * "Continue or start new?" pop-up shows and nothing is saved over it.
   * Opening a specific group draft skips the question.
   */
  const [resumeOffer, setResumeOffer] = useState<SavedProgress | null>(
    () => (draftRequestId ? null : readSavedProgress(studentId))
  );

  function continueSavedRequest() {
    if (!resumeOffer) return;
    setRequestMethod(resumeOffer.requestMethod);
    setGroupRequestId(resumeOffer.groupRequestId);
    setConfirmedGroupSignature(resumeOffer.confirmedGroupSignature);
    setSelectedDocuments(resumeOffer.selectedDocuments);
    setPurpose(resumeOffer.purpose);
    setCurrentStep(resumeOffer.currentStep);
    setFurthestStep(resumeOffer.furthestStep);
    setError("");
    setResumeOffer(null);
  }

  function startNewRequest() {
    clearSavedProgress(studentId);
    setResumeOffer(null);
  }

  /* Escape keeps the saved request (the choice that loses nothing). */
  useEffect(() => {
    if (!resumeOffer) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") continueSavedRequest();
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  /* Save progress as the student works; forget it once submitted. */
  useEffect(() => {
    if (resumeOffer) return;

    const hasProgress =
      currentStep > 1 ||
      requestMethod === "WITH_OTHERS" ||
      selectedDocuments.length > 0 ||
      purpose.trim() !== "";

    if (successRequestId || !hasProgress) {
      clearSavedProgress(studentId);
      return;
    }

    const progress: SavedProgress = {
      currentStep,
      furthestStep,
      requestMethod,
      groupRequestId,
      confirmedGroupSignature,
      selectedDocuments,
      purpose,
    };

    try {
      sessionStorage.setItem(progressKey(studentId), JSON.stringify(progress));
    } catch {
      // Storage full or unavailable: the request still works, it just
      // won't be offered for continuing later.
    }
  }, [
    resumeOffer,
    successRequestId,
    studentId,
    currentStep,
    furthestStep,
    requestMethod,
    groupRequestId,
    confirmedGroupSignature,
    selectedDocuments,
    purpose,
  ]);

  /* =======================================================
     STEP 1 - ADD GROUP MEMBER
  ======================================================= */


  async function addGroupMember(
    memberStudentId: string
  ) {
    if (busy) return;
    const cleanedStudentId =
      memberStudentId.trim();

    setError("");

    if (!cleanedStudentId) {
      return;
    }

    if (requestMethod !== "WITH_OTHERS") {
      setError(
        "Please select With Others first."
      );
      return;
    }

    if (!isGroupDraft) {
      setError(
        "This group request has already been submitted. Members can no longer be changed."
      );
      return;
    }

    if (
      cleanedStudentId.toLowerCase() ===
      studentId.trim().toLowerCase()
    ) {
      setError(
        "You cannot add yourself to the group request."
      );
      return;
    }

    if (
      groupMembers.some(
        (member) =>
          member.student_id.toLowerCase() ===
          cleanedStudentId.toLowerCase()
      )
    ) {
      setError(
        "This student is already in the group request."
      );
      return;
    }

    const activeInvites = groupMembers.filter(
      (member) =>
        String(member.invitation_status || "").toUpperCase() !== "DECLINED"
    ).length;

    if (activeInvites >= MAX_GROUP_INVITES) {
      setError(
        t("You can invite up to {count} students in one group request.", { count: MAX_GROUP_INVITES })
      );
      return;
    }

    try {
      setSendingInvitation(true);

      // 1. Ensure the group DRAFT exists.
      const requestId =
        await ensureGroupDraft();

      await createGroupMember(
        requestId,
        cleanedStudentId
      );

      void announceGroupInvites({
        kind: "DOCUMENT",
        id: requestId,
        studentId,
        studentName,
        label: "document",
      }, [cleanedStudentId]).catch((notificationError) => {
        console.warn("Could not send the group invitation notification:", notificationError);
      });
    } catch (addError) {
      console.error(
        "Failed to add group member:",
        addError
      );

      setError(
        addError instanceof Error
          ? addError.message
          : "The invitation could not be created. Please try again."
      );
    } finally {
      setSendingInvitation(false);
    }
  }


  /* =======================================================
     STEP 1 - REMOVE GROUP MEMBER
  ======================================================= */

  async function removeGroupMember(
    memberStudentId: string
  ) {
    if (busy || !groupRequestId) return;
    setError("");

    /*
     * IMPORTANT:
     *
     * Members may only be removed while
     * the parent request is DRAFT.
     */
    if (!isGroupDraft) {
      setError(
        "This group request has already been submitted. Members can no longer be removed."
      );
      return;
    }

    const member =
      groupMembers.find(
        (item) =>
          item.student_id ===
          memberStudentId
      );

    if (!member) {
      return;
    }

    if (!member.member_id) {
      setError(
        "This group member record could not be identified."
      );
      return;
    }

    try {
      await removeDraftGroupMember(groupRequestId, studentId, member.member_id);

      /*
       * The Firestore subscription will
       * normally update this automatically.
       *
       * We also update local state immediately
       * so the UI responds without waiting.
       */
      setGroupMembers(
        (current) =>
          current.filter(
            (item) =>
              item.member_id !==
              member.member_id
          )
      );
    } catch (removeError) {
      console.error(
        "Failed to remove group member:",
        removeError
      );

      setError(
        "The group member could not be removed. Please try again."
      );
    }
  }

  async function cancelGroupDraft() {
    if (!groupRequestId || !isGroupDraft || busy) return;
    if (!window.confirm(t("Cancel this group draft and withdraw its invitations?"))) return;

    setError("");
    setCancellingDraft(true);
    try {
      await cancelDraftGroupDocumentRequest(groupRequestId, studentId);
      onBackToDashboard();
    } catch (cancelError) {
      console.error("Could not cancel the group draft:", cancelError);
      setError(cancelError instanceof Error ? cancelError.message : "Could not cancel the group draft. Please try again.");
    } finally {
      setCancellingDraft(false);
    }
  }

  /* =======================================================
     STEP 2 - DOCUMENT SELECTION
  ======================================================= */

  function toggleDocument(
    documentId: string
  ) {
    setError("");

    setSelectedDocuments(
      (current) => {
        const existing =
          current.find(
            (item) =>
              item.id ===
              documentId
          );

        /*
         * If already selected,
         * remove it.
         */
        if (existing) {
          return current.filter(
            (item) =>
              item.id !==
              documentId
          );
        }

        /*
         * Find the document in
         * the central catalog.
         */
        const catalogDocument =
          getCatalogDocument(
            documentId
          );

        if (!catalogDocument) {
          return current;
        }

        /*
         * Add the selected document.
         */
        return [
          ...current,

          {
            id:
              catalogDocument.id,

            document_type:
              catalogDocument.id ===
                "others"
                ? "Others"
                : catalogDocument.name,

            custom_document_name:
              catalogDocument.id ===
                "others"
                ? ""
                : null,

            quantity: 1,

            unit_price:
              catalogDocument.price,

            subtotal:
              catalogDocument.price,
          },
        ];
      }
    );
  }

  function changeQuantity(
    documentId: string,
    quantity: number
  ) {
    const safeQuantity =
        Math.min(
        getCatalogDocument(documentId)?.maxPerTransaction || 1,
        Math.max(1, quantity)
      );

    setSelectedDocuments(
      (current) =>
        current.map(
          (document) => {
            if (
              document.id !==
              documentId
            ) {
              return document;
            }

            const subtotal =
              document.unit_price ===
                null
                ? null
                : document.unit_price *
                safeQuantity;

            return {
              ...document,
              quantity:
                safeQuantity,
              subtotal,
            };
          }
        )
    );
  }

  function changeCustomName(
    documentId: string,
    customName: string
  ) {
    setError("");

    setSelectedDocuments(
      (current) =>
        current.map(
          (document) =>
            document.id ===
              documentId
              ? {
                ...document,
                custom_document_name:
                  customName,
              }
              : document
        )
    );
  }

  /* =======================================================
     VALIDATION - METHOD
  ======================================================= */

  function validateMethod(): string | null {
    if (
      requestMethod ===
      "WITH_OTHERS" &&
      groupMembers.length === 0
    ) {
      return (
        "Please add at least one other student."
      );
    }

    /*
     * Every invitation must receive
     * an in-app response before continuing.
     */
    if (
      requestMethod ===
      "WITH_OTHERS" &&
      hasPendingMembers
    ) {
      return (
        "Please wait for all invited students to accept or decline the invitation."
      );
    }

    /*
     * At least one invited student
     * must accept.
     */
    if (
      requestMethod ===
      "WITH_OTHERS" &&
      !hasAcceptedMembers
    ) {
      return (
        "At least one invited student must accept the group request."
      );
    }

    return null;
  }

  /* =======================================================
     VALIDATION - DOCUMENTS
  ======================================================= */

  function validateDocuments(): string | null {
    if (
      selectedDocuments.length ===
      0
    ) {
      return (
        "Please select at least one document."
      );
    }

    for (const document of selectedDocuments) {
      if (
        document.quantity < 1 ||
        document.quantity > (getCatalogDocument(document.id)?.maxPerTransaction || 1)
      ) {
        return (
          `Each document quantity must be between 1 and ${getCatalogDocument(document.id)?.maxPerTransaction || 1}.`
        );
      }

      if (
        document.document_type ===
        "Others" &&
        !document.custom_document_name?.trim()
      ) {
        return (
          "Please enter the custom document name for Others."
        );
      }
    }

    return null;
  }

  /* =======================================================
     VALIDATION - DETAILS
  ======================================================= */

  function validateDetails(): string | null {
    if (!purpose.trim()) {
      return (
        "Please enter the purpose of the request."
      );
    }

    return null;
  }

  /* =======================================================
     VALIDATION - CURRENT STEP
  ======================================================= */

  function validateCurrentStep(): string | null {
    if (currentStep === 1) {
      return validateMethod();
    }

    if (currentStep === 2) {
      return validateDocuments();
    }

    if (currentStep === 3) {
      return validateDetails();
    }

    return null;
  }

  /* =======================================================
     VALIDATION - EVERYTHING
  ======================================================= */

  function validateEverything(): string | null {
    const methodError = validateMethod();

    if (methodError) {
      return methodError;
    }

    const documentError = validateDocuments();

    if (documentError) {
      return documentError;
    }

    const detailsError = validateDetails();

    if (detailsError) {
      return detailsError;
    }

    return null;
  }

  /* =======================================================
     GROUP CONFIRMATION
  ======================================================= */

  function continueFromGroupConfirmation() {
    setError("");

    const methodError =
      validateMethod();

    if (methodError) {
      setError(methodError);
      return;
    }

    setShowGroupConfirmation(
      false
    );

    setConfirmedGroupSignature(
      groupSignature
    );

    setCurrentStep(2);
  }

  /* =======================================================
     WIZARD NAVIGATION
  ======================================================= */

  function handleNext() {
    setError("");

    /*
     * Group Step 1 has a special
     * confirmation screen.
     */
    if (
      currentStep === 1 &&
      requestMethod ===
      "WITH_OTHERS"
    ) {
      if (
        groupMembers.length === 0
      ) {
        setError(
          "Please add at least one other student."
        );
        return;
      }

      if (hasPendingMembers) {
        setError(
          "Please wait for all invited students to respond through CampuServe."
        );
        return;
      }

      if (!hasAcceptedMembers) {
        setError(
          "At least one invited student must accept the group request."
        );
        return;
      }

      // Already confirmed this exact group: go straight on.
      if (isGroupConfirmed) {
        setCurrentStep(2);
        return;
      }

      setShowGroupConfirmation(
        true
      );

      return;
    }

    const validationError =
      validateCurrentStep();

    if (validationError) {
      setError(validationError);
      return;
    }

    if (currentStep < 3) {
      setCurrentStep(
        (step) => step + 1
      );
    }
  }

  function handleBack() {
    setError("");

    /*
     * If confirmation is open,
     * close it first.
     */
    if (showGroupConfirmation) {
      setShowGroupConfirmation(
        false
      );
      return;
    }

    if (currentStep > 1) {
      setCurrentStep(
        (step) => step - 1
      );
    }
  }

  function handleStepClick(
    step: number
  ) {
    if (busy) return;
    setError("");

    if (showGroupConfirmation) {
      return;
    }

    /*
     * Going backward (or staying) is always allowed.
     */
    if (step <= currentStep) {
      setCurrentStep(step);
      return;
    }

    /*
     * Going forward is allowed only to steps the student
     * already reached, and only if every step in between
     * is still valid.
     */
    if (step > furthestStep) {
      return;
    }

    for (let check = currentStep; check < step; check += 1) {
      if (check === 1) {
        const methodError = validateMethod();

        if (methodError) {
          setCurrentStep(1);
          setError(methodError);
          return;
        }

        if (
          requestMethod === "WITH_OTHERS" &&
          !isGroupConfirmed
        ) {
          setCurrentStep(1);
          setError(
            "Your group changed. Please click Next to review and confirm it again."
          );
          return;
        }
      }

      if (check === 2) {
        const documentError = validateDocuments();

        if (documentError) {
          setCurrentStep(2);
          setError(documentError);
          return;
        }
      }
    }

    setCurrentStep(step);
  }

  /* =======================================================
     FINAL SUBMISSION
  ======================================================= */

  async function handleSubmit() {
    setError("");

    const validationError =
      validateEverything();

    if (validationError) {
      setError(validationError);
      return;
    }

    if (!studentId.trim()) {
      setError(
        "Your student account could not be identified. Please log in again."
      );
      return;
    }

    if (busy) {
      return;
    }

    try {
      setLoading(true);

      /* =================================================
         GROUP REQUEST
      ================================================= */

      if (
        requestMethod ===
        "WITH_OTHERS"
      ) {
        /*
         * The group request already exists
         * because it was created as DRAFT
         * when the first invitation was sent.
         */
        if (!groupRequestId) {
          throw new Error(
            "The group request could not be found."
          );
        }

        /*
         * Make sure the request is
         * still DRAFT.
         */
        if (
          groupRequestStatus !==
          "DRAFT"
        ) {
          throw new Error(
            "This group request has already been submitted."
          );
        }

        /*
         * Finalize the existing DRAFT.
         *
         * DRAFT
         *   ↓
         * PENDING
         *
         * Group members are NOT recreated.
         */
        await finalizeDraftGroupDocumentRequest(
          groupRequestId,
          {
            student_id: studentId,
            purpose:
              purpose.trim(),

            acceptedStudentIds,

            details:
              selectedDocuments.map(
                (document) => ({
                  catalog_id: document.id,
                  document_type:
                    document.document_type,

                  custom_document_name:
                    document.document_type ===
                      "Others"
                      ? document
                        .custom_document_name
                        ?.trim() || null
                      : null,

                  quantity:
                    document.quantity,

                  unit_price:
                    document.unit_price,

                })
              ),
          }
        );

        /*
         * The request is now submitted
         * directly to the Cashier.
         *
         * From this point onward,
         * members cannot be added/removed.
         */
        setGroupRequestStatus(
          "APPROVED"
        );

        setSuccessRequestId(
          groupRequestId
        );

        return;
      }

      /* =================================================
         OWN REQUEST
      ================================================= */

      const requestId =
        await createDocumentRequest(
          {
            student_id:
              studentId,

            request_method:
              "OWN",

            purpose:
              purpose.trim(),

            details: selectedDocuments.map((document) => ({
              catalog_id: document.id,
              document_type: document.document_type,
              custom_document_name: document.document_type === "Others" ? document.custom_document_name?.trim() || null : null,
              quantity: document.quantity,
              unit_price: document.unit_price,
              subtotal: document.subtotal,
            })),
          }
        );

      setSuccessRequestId(
        requestId
      );
    } catch (submitError) {
      console.error(
        "Document request submission error:",
        submitError
      );

      setError(
        submitError instanceof Error
          ? submitError.message
          : "Something went wrong while submitting the request. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  /* =======================================================
     RESET FORM
  ======================================================= */

  function resetForm() {
    setCurrentStep(1);

    setFurthestStep(1);

    setConfirmedGroupSignature(null);

    setRequestMethod("OWN");

    setGroupMembers([]);

    setGroupRequestId(null);

    setGroupRequestStatus(
      "DRAFT"
    );

    setCreatingGroupRequest(
      false
    );

    setSendingInvitation(
      false
    );

    setShowGroupConfirmation(
      false
    );

    setSelectedDocuments([]);

    setPurpose("");

    setLoading(false);

    setError("");

    setSuccessRequestId(
      null
    );
  }

  /* =======================================================
     DISPLAY HELPERS
  ======================================================= */

  const acceptedCount = acceptedStudentIds.length;

  const declinedCount = groupMembers.filter(
    (member) => member.invitation_status === "DECLINED"
  ).length;

  const footerHint =
    currentStep === 1
      ? requestMethod === "WITH_OTHERS"
        ? `${t("Group request")} · ${groupMembers.length} ${t("invited")} · ${acceptedCount} ${t("accepted")}`
        : t("Solo request")
      : selectedDocuments.length === 0
        ? t("No documents selected yet")
        : `${t(selectedDocuments.length === 1 ? "{count} document" : "{count} documents", { count: selectedDocuments.length })} · ${t(numberOfCopies * memberCount === 1 ? "{count} copy" : "{count} copies", { count: numberOfCopies * memberCount })} · ${formatPeso(totalAmount)}`;

  /* =======================================================
     SUCCESS SCREEN
     1. check mark + message animate in
     2. the document folds into a paper plane and flies away
     3. the request details appear
  ======================================================= */

  if (successRequestId) {
    return (
      <div className="rwx">
        <section className="rwx-shell">
          <DailyRequestCapacity />
          <div className={`rwx-success is-${successPhase}`} aria-live="polite">
            {successPhase === "details" && (
            <div className="rwx-success__head">
            <span className="rwx-success__mark" aria-hidden="true">
              <svg viewBox="0 0 76 76" fill="none">
                <circle className="rwx-success__halo" cx="38" cy="38" r="35" fill="currentColor" opacity=".12" />
                <circle className="rwx-success__disc" cx="38" cy="38" r="26" fill="currentColor" />
                <path className="rwx-success__tick" d="m27 38.5 7.5 7.5L50 30.5" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" pathLength={1} />
              </svg>
            </span>

            <span className="rwx-eyebrow rwx-success__in" style={{ animationDelay: "0.3s" }}>
              {t("REQUEST SUBMITTED")}
            </span>

            <h2 className="rwx-success__in" style={{ animationDelay: "0.4s" }}>
              {t("Successfully sent!")}
            </h2>

            <p className="rwx-success__in" style={{ animationDelay: "0.5s" }}>
              {t("Your request has been sent to the Cashier. After payment is confirmed, it will automatically enter the processing queue. You can track its status from your dashboard.")}
            </p>

            </div>
            )}

            <div className="rwx-success__body">
            {successPhase !== "details" && (
              <div className="rwx-success__plane">
                <PaperPlaneAnimation
                  size="100%"
                  loop={false}
                  escape
                  holdSeconds={1}
                  foldSeconds={3}
                  onComplete={() => setSuccessPhase("details")}
                  style={{ background: "transparent" }}
                />
                <button
                  type="button"
                  className="rwx-success__skip"
                  onClick={() => setSuccessPhase("details")}
                >
                  {t("Skip")}
                </button>
              </div>
            )}

            {successPhase === "details" && (
            <div className="rwx-success__rest">
            <div className="rwx-success__ref">
              <span>{t("REQUEST ID")}</span>
              <strong>{successRequestId}</strong>
            </div>

            <dl className="rwx-success__details">
              <div>
                <dt>{t("Student ID")}</dt>
                <dd>{studentId}</dd>
              </div>

              <div>
                <dt>{t("Status")}</dt>
                <dd>
                  <span className="rwx-status rwx-status--pending">
                    {t("Awaiting payment")}
                  </span>
                </dd>
              </div>

              <div>
                <dt>{t("Request type")}</dt>
                <dd>
                  {requestMethod === "WITH_OTHERS"
                    ? t("Group request")
                    : t("Solo request")}
                </dd>
              </div>
            </dl>

            {requestMethod === "WITH_OTHERS" && (
              <div className="rwx-members rwx-members--success">
                <h3>{t("Group members")}</h3>

                {acceptedStudentIds.map((memberId) => (
                  <div
                    className="rwx-member"
                    key={memberId}
                  >
                    <div className="rwx-member__copy">
                      <strong>{memberId}</strong>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="rwx-success__actions">
              <button type="button" className="rwx-btn rwx-btn--secondary" onClick={resetForm}>
                {t("Create another request")}
              </button>
              <button type="button" className="rwx-btn rwx-btn--primary" onClick={onBackToDashboard}>
                {t("Back to dashboard")}
              </button>
            </div>
            </div>
            )}
            </div>
          </div>
        </section>
      </div>
    );
  }

  /* =======================================================
     MAIN WIZARD UI
  ======================================================= */

  return (
    <div className="rwx">
      <section className="rwx-shell">
        <DailyRequestCapacity />
        <StepProgress
          currentStep={currentStep}
          furthestStep={furthestStep}
          onStepClick={handleStepClick}
        />

        <div className="rwx-content">
          {/* ERROR */}

          {error && (
            <div className="rwx-notice rwx-notice--error" role="alert">
              {t(error)}
            </div>
          )}

          {/* STEP 1 - METHOD */}

          {currentStep === 1 && (
            <>
              <StepMethod
                requestMethod={requestMethod}
                onRequestMethodChange={(method) => {
                  setRequestMethod(method);
                  setError("");
                }}
                groupMembers={groupMembers}
                onAddMember={addGroupMember}
                onRemoveMember={removeGroupMember}
                currentStudentId={studentId}
                canEditMembers={isGroupDraft && !cancellingDraft}
              />

              {/* GROUP REQUEST STATUS */}

              {requestMethod === "WITH_OTHERS" &&
                groupMembers.length > 0 && (
                  <div className="rwx-group-status">
                    <div className="rwx-group-status__head">
                      <h3>{t("Group request")}</h3>

                      <span className="rwx-chip">
                        {String(groupRequestStatus).replace(/_/g, " ")}
                      </span>
                    </div>

                    {sendingInvitation && (
                      <p className="rwx-busy">{t("Sending invitation...")}</p>
                    )}

                    {creatingGroupRequest && (
                      <p className="rwx-busy">{t("Creating group request...")}</p>
                    )}

                    {hasPendingMembers && (
                      <p>
                        {t("Waiting for invited students to respond through CampuServe.")}
                      </p>
                    )}

                    {allMembersAnswered &&
                      hasAcceptedMembers &&
                      !showGroupConfirmation && (
                        <p>
                          {t("All invitations have been answered. Click")}{" "}
                          <strong>{t("Next")}</strong> {" "}{t("to review the group before continuing.")}
                        </p>
                      )}
                  </div>
                )}

              {/* GROUP CONFIRMATION */}

              {showGroupConfirmation && createPortal(
                <div className="rwx">
                  <div
                    className="rwx-modal-backdrop"
                    onClick={(event) => {
                      if (event.target === event.currentTarget) {
                        setShowGroupConfirmation(false);
                      }
                    }}
                  >
                    <div
                      className="rwx-confirm"
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="rwx-confirm-title"
                    >
                      <h2 id="rwx-confirm-title">{t("Confirm Group Request")}</h2>
  
                      <div className="rwx-confirm__list">
                        {groupMembers.map((member) => {
                          const profile = memberProfiles[member.student_id];
                          const loadingProfile = !(member.student_id in memberProfiles);
                          const name = profile?.name || member.student_id;
                        const tone = getCollegeTone(profile?.college);
  
                          return (
                            <div
                              className={`rwx-confirm__member ${tone ? `rwx-tone--${tone}` : ""}`}
                              key={member.member_id ?? member.student_id}
                            >
                              <span className={`rwx-confirm__avatar ${tone ? `rwx-tone--${tone}` : ""}`} aria-hidden="true">
                                {getInitials(name)}
                              </span>
  
                              <div className="rwx-confirm__who">
                                <div className="rwx-confirm__line">
                                  <strong>{loadingProfile ? t("Loading...") : name}</strong>
                                  {profile?.college && (
                                    <span className={`rwx-confirm__dept ${tone ? `rwx-tone--${tone}` : ""}`}>{profile.college}</span>
                                  )}
                                </div>
                                <small>{member.student_id}</small>
                              </div>
  
                              <span
                                className={`rwx-status rwx-status--${member.invitation_status.toLowerCase()}`}
                              >
                                {t(getMemberStatusLabel(member.invitation_status))}
                              </span>
                            </div>
                          );
                        })}
                      </div>
  
                      <div className="rwx-confirm__footer">
                        <div className="rwx-confirm__counts">
                          <span className="rwx-confirm__count is-declined">
                            <strong>{declinedCount}</strong> {t("Declined")}
                          </span>
                          <span className="rwx-confirm__count is-accepted">
                            <strong>{acceptedCount}</strong> {t("Accepted")}
                          </span>
                        </div>
  
                        <div className="rwx-confirm__actions">
                          <button
                            type="button"
                            className="rwx-btn rwx-btn--secondary"
                            onClick={() => setShowGroupConfirmation(false)}
                          >
                            {t("Back")}
                          </button>
  
                          <button
                            type="button"
                            className="rwx-btn rwx-btn--primary"
                            onClick={continueFromGroupConfirmation}
                            autoFocus
                          >
                            {t("Confirm")}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>,
                document.body
              )}
            </>
          )}

          {/* STEP 2 - DOCUMENTS */}

          {currentStep === 2 && (
            <StepDocuments
              selectedDocuments={selectedDocuments}
              documents={documentCatalog}
              copiesPerMember={requestMethod === "WITH_OTHERS"}
              onToggleDocument={toggleDocument}
              onQuantityChange={changeQuantity}
              onCustomNameChange={changeCustomName}
            />
          )}

          {/* STEP 3 - DETAILS */}

          {currentStep === 3 && (
            <StepDetails
              purpose={purpose}
              onPurposeChange={(value) => {
                setPurpose(value);
                setError("");
              }}
              selectedDocuments={selectedDocuments}
              groupMemberCount={requestMethod === "WITH_OTHERS" ? memberCount : undefined}
              amountPerMember={amountPerMember}
              totalAmount={totalAmount}
            />
          )}
        </div>

        {/* NAVIGATION */}

        <div className="rwx-footer">
          <button
            type="button"
            className="rwx-btn rwx-btn--secondary"
            onClick={handleBack}
            disabled={currentStep === 1 || busy}
          >
            {t("Back")}
          </button>

          {isGroupDraft && groupRequestId && (
            <button type="button" className="rwx-btn rwx-btn--danger" onClick={cancelGroupDraft} disabled={busy}>
              {t(cancellingDraft ? "Cancelling draft…" : "Cancel draft")}
            </button>
          )}

          <span className="rwx-footer__hint">{footerHint}</span>

          {currentStep < 3 && (
            <button
              type="button"
              className="rwx-btn rwx-btn--primary"
              onClick={handleNext}
              disabled={busy}
            >
              {t("Next")}
            </button>
          )}

          {currentStep === 3 && (
            <button
              type="button"
              className="rwx-btn rwx-btn--primary"
              onClick={handleSubmit}
              disabled={busy}
            >
              {loading ? t("Submitting...") : t("Submit request")}
            </button>
          )}
        </div>
      </section>

      {resumeOffer && createPortal(
        <div className="rwx">
          <div className="rwx-modal-backdrop">
            <div
              className="rwx-confirm rwx-resume"
              role="dialog"
              aria-modal="true"
              aria-labelledby="rwx-resume-title"
              aria-describedby="rwx-resume-text"
            >
              <h2 id="rwx-resume-title">{t("Continue your request?")}</h2>

              <div className="rwx-resume__body">
                <p id="rwx-resume-text">
                  {t("You have a document request you haven't finished. Do you want to continue where you left off, or start a new one?")}
                </p>

                <ul className="rwx-resume__summary">
                  <li>
                    {t(resumeOffer.requestMethod === "WITH_OTHERS" ? "Group request" : "Solo request")}
                  </li>
                  <li>
                    {t("Step {step} of 3", { step: resumeOffer.currentStep })}
                  </li>
                  {resumeOffer.selectedDocuments.length > 0 && (
                    <li>
                      {t(
                        resumeOffer.selectedDocuments.length === 1 ? "{count} document" : "{count} documents",
                        { count: resumeOffer.selectedDocuments.length }
                      )}
                    </li>
                  )}
                </ul>

                {resumeOffer.groupRequestId && (
                  <p className="rwx-resume__note">
                    {t("Starting a new request won't delete your group draft or the invitations you sent.")}
                  </p>
                )}
              </div>

              <div className="rwx-resume__actions">
                <button
                  type="button"
                  className="rwx-btn rwx-btn--secondary"
                  onClick={startNewRequest}
                >
                  {t("Start a new request")}
                </button>

                <button
                  type="button"
                  className="rwx-btn rwx-btn--primary"
                  onClick={continueSavedRequest}
                  autoFocus
                >
                  {t("Continue")}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

function getInitials(value: string) {
  const parts = value.trim().split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getMemberStatusLabel(status: GroupMemberStatus) {
  if (status === "ACCEPTED") return "Accepted";
  if (status === "DECLINED") return "Declined";
  return "Pending";
}

