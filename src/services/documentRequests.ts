
import {
  collection,
  doc,
  getDoc,
  getDocsFromServer,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Transaction,
} from "firebase/firestore";

import { db } from "../../firebase";

import {
  assertCopiesAllowed,
  assertFeatureEnabled,
} from "./settings";
import { logActivity } from "./activityLog";
import { canPickUpDocument } from "../utils/documentPickup";
import { DOCUMENTS } from "../constants/documents";
import { assertSameCollege } from "./groupRequests";
import { reserveDailyDocumentRequestSlot } from "./dailyRequestCapacity";

/* =========================================================
   TYPES
========================================================= */

interface CreateDocumentRequestInput {
  student_id: string;
  request_method: "OWN" | "WITH_OTHERS";
  purpose: string;
  details: DocumentDetailInput[];
}

interface DocumentDetailInput {
  catalog_id: string;
  document_type: string;
  custom_document_name: string | null;
  quantity: number;
  unit_price: number | null;
  subtotal: number | null;
}

type DailyUsage = Record<string, Record<string, number>>;

const manilaDayKey = (date: Date) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

const shiftDayKey = (key: string, offset: number) => {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + offset));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
};

const isDateLike = (value: unknown): value is { toDate: () => Date } =>
  typeof value === "object" &&
  value !== null &&
  "toDate" in value &&
  typeof value.toDate === "function";

const dateFromFirestore = (value: unknown): Date | null => {
  if (!value) return null;
  if (isDateLike(value)) {
    const date = value.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (!(value instanceof Date) && typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const requestCatalogIds = (detail: Record<string, unknown>) => {
  const catalogId = String(detail.catalog_id || "").trim();
  if (DOCUMENTS.some((item) => item.id === catalogId)) return [catalogId];
  const type = String(detail.document_type || "").trim().toLowerCase();
  if (type.includes("report of rating/certificate of grades")) return ["report_rating", "certificate_grades"];
  const match = DOCUMENTS.find((item) => item.id !== "others" && item.name.trim().toLowerCase() === type);
  if (match) return [match.id];
  return type === "others" ? ["others"] : [];
};

async function loadHistoricalUsage(studentId: string, now: Date): Promise<DailyUsage> {
  const requestsRef = collection(db, "document_requests");
  const membersRef = collection(db, "group_request_members");
  const [ownedSnapshot, memberSnapshot] = await Promise.all([
    getDocsFromServer(query(requestsRef, where("student_id", "==", studentId))),
    getDocsFromServer(query(membersRef, where("student_id", "==", studentId))),
  ]);
  const requestSnapshots = new Map(ownedSnapshot.docs.map((item) => [item.id, item]));
  const groupRequestIds = new Set(memberSnapshot.docs
    .filter((item) => item.data().invitation_status === "ACCEPTED")
    .map((item) => String(item.data().request_id || "").trim())
    .filter(Boolean));
  await Promise.all(Array.from(groupRequestIds).map(async (requestId) => {
    if (requestSnapshots.has(requestId)) return;
    const snapshot = await getDoc(doc(db, "document_requests", requestId));
    if (snapshot.exists()) requestSnapshots.set(snapshot.id, snapshot);
  }));

  const cutoffKey = shiftDayKey(manilaDayKey(now), -29);
  const relevantRequests = Array.from(requestSnapshots.values()).filter((item) => {
    const data = item.data();
    if (String(data.status || "").toUpperCase() === "DRAFT") return false;
    const submittedAt = dateFromFirestore(data.submitted_at || data.finalized_at || data.created_at);
    return Boolean(submittedAt && manilaDayKey(submittedAt) >= cutoffKey);
  });
  const requestData = new Map(relevantRequests.map((item) => [item.id, item.data()]));
  const requestIds = relevantRequests.map((item) => item.id);
  const readByRequestId = async (collectionName: string) => {
    const result: Record<string, unknown>[] = [];
    for (let offset = 0; offset < requestIds.length; offset += 30) {
      const ids = requestIds.slice(offset, offset + 30);
      const snapshot = await getDocsFromServer(query(collection(db, collectionName), where("request_id", "in", ids)));
      result.push(...snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
    }
    return result;
  };
  if (requestIds.length === 0) return {};
  const [details, members] = await Promise.all([
    readByRequestId("document_request_details"),
    readByRequestId("group_request_members"),
  ]);
  const acceptedGroupCounts = new Map<string, number>();
  members.forEach((member) => {
    if (member.invitation_status === "ACCEPTED") {
      acceptedGroupCounts.set(String(member.request_id || ""), (acceptedGroupCounts.get(String(member.request_id || "")) || 0) + 1);
    }
  });
  const usage: DailyUsage = {};
  details.forEach((detail) => {
    const request = requestData.get(String(detail.request_id || ""));
    if (!request) return;
    const submittedAt = dateFromFirestore(request.submitted_at || request.finalized_at || request.created_at);
    if (!submittedAt) return;
    const dayKey = manilaDayKey(submittedAt);
    const memberCount = request.request_method === "WITH_OTHERS" ? 1 + (acceptedGroupCounts.get(String(detail.request_id)) || 0) : 1;
    const totalQuantity = Math.max(0, Number(detail.quantity || 0));
    const quantity = request.request_method === "WITH_OTHERS" ? Math.floor(totalQuantity / memberCount) : totalQuantity;
    requestCatalogIds(detail).forEach((catalogId) => {
      const days = usage[catalogId] || (usage[catalogId] = {});
      days[dayKey] = (days[dayKey] || 0) + quantity;
    });
  });
  return usage;
}

const sumUsage = (usage: DailyUsage, documentId: string, startDay: string, endDay: string) =>
  Object.entries(usage[documentId] || {}).reduce((total, [day, quantity]) =>
    day >= startDay && day <= endDay ? total + Number(quantity || 0) : total, 0);

function catalogEntry(snapshot: { exists: () => boolean; data: () => Record<string, unknown> | undefined }, catalogId: string) {
  const defaults = DOCUMENTS.find((item) => item.id === catalogId);
  if (!defaults) throw new Error("A requested document is not in the catalog.");
  const data = snapshot.exists() ? snapshot.data() || {} : {};
  const price = data.price === null ? null : Number.isFinite(Number(data.price)) ? Number(data.price) : defaults.price;
  if (price !== null && price < 0) throw new Error(`The catalog price for ${defaults.name} is invalid.`);
  if (price === null && catalogId !== "others") {
    throw new Error(`${defaults.name} is temporarily unavailable until the Registrar sets its price in the document catalog.`);
  }
  return {
    ...defaults,
    price,
  };
}

function validateAndBuildDetails(details: Omit<DocumentDetailInput, "subtotal">[], catalog: Map<string, ReturnType<typeof catalogEntry>>, memberCount: number) {
  if (!details.length) throw new Error("Select at least one document before submitting.");
  return details.map((detail) => {
    if (!Number.isInteger(detail.quantity) || detail.quantity < 1) throw new Error("Each document must have at least one copy.");
    const item = catalog.get(detail.catalog_id);
    if (!item) throw new Error("A selected document is no longer available in the catalog.");
    if (detail.quantity > item.maxPerTransaction) {
      throw new Error(`${item.name} is limited to ${item.maxPerTransaction} per request, per student.`);
    }
    const quantity = detail.quantity * memberCount;
    return {
      ...detail,
      document_type: detail.catalog_id === "others" ? "Others" : item.name,
      custom_document_name: detail.catalog_id === "others" ? detail.custom_document_name?.trim() || null : null,
      quantity,
      unit_price: item.price,
      subtotal: item.price === null ? null : item.price * quantity,
    };
  });
}

function validateUsageAndAdd(
  usageByStudent: Map<string, DailyUsage>,
  memberIds: string[],
    details: Omit<DocumentDetailInput, "subtotal">[],
  catalog: Map<string, ReturnType<typeof catalogEntry>>,
  now: Date,
) {
  const todayKey = manilaDayKey(now);
  const start7 = shiftDayKey(todayKey, -6);
  const start30 = shiftDayKey(todayKey, -29);
  memberIds.forEach((studentId) => {
    const usage = usageByStudent.get(studentId) || {};
    details.forEach((detail) => {
      const item = catalog.get(detail.catalog_id);
      if (!item) throw new Error("A selected document is no longer available in the catalog.");
      const previous7 = sumUsage(usage, item.id, start7, shiftDayKey(todayKey, -1));
      const previous30 = sumUsage(usage, item.id, start30, shiftDayKey(todayKey, -1));
      if (item.maxPer7Days !== null && previous7 + detail.quantity > item.maxPer7Days) {
        throw new Error(`${item.name} is limited to ${item.maxPer7Days} per student every 7 days. You have ${Math.max(0, item.maxPer7Days - previous7)} remaining.`);
      }
      if (item.maxPer30Days !== null && previous30 + detail.quantity > item.maxPer30Days) {
        throw new Error(`${item.name} is limited to ${item.maxPer30Days} per student every 30 days. You have ${Math.max(0, item.maxPer30Days - previous30)} remaining.`);
      }
      const days = usage[item.id] || (usage[item.id] = {});
      days[todayKey] = (days[todayKey] || 0) + detail.quantity;
    });
    Object.keys(usage).forEach((documentId) => {
      Object.keys(usage[documentId]).forEach((day) => {
        if (day < start30) delete usage[documentId][day];
      });
    });
    usageByStudent.set(studentId, usage);
  });
}

export interface GroupMemberInput {
  student_id: string;
  invitation_status:
    | "PENDING"
    | "ACCEPTED"
    | "DECLINED";
}

/* =========================================================
   REQUEST ID
========================================================= */

/*
 * Generates a unique document request ID.
 *
 * Example:
 * DR-A8K29F
 */
export function generateRequestId(): string {
  const random = Math.random()
    .toString(36)
    .substring(2, 8)
    .toUpperCase();

  return `DR-${random}`;
}

/* =========================================================
   CREATE DRAFT GROUP DOCUMENT REQUEST
========================================================= */

/*
 * A group request needs a request_id BEFORE the host
 * finishes the document request.
 *
 * This is because the invitation is sent immediately
 * after the host adds a student.
 *
 * Workflow:
 *
 * Host enters Student ID
 *       ↓
 * Student found
 *       ↓
 * Create DRAFT request
 *       ↓
 * Create group member
 *       ↓
 * Send Gmail invitation
 *       ↓
 * Student responds
 *       ↓
 * Host continues request
 *
 * The request remains DRAFT while the host waits
 * for the invited student's response.
 */
export async function createDraftGroupDocumentRequest(
  student_id: string
): Promise<string> {
    await assertFeatureEnabled("documentRequests");
  const request_id = generateRequestId();

  const requestData = {
    request_id,

    /*
     * The student who created the group request.
     */
    student_id,

    /*
     * This is specifically a group request.
     */
    request_method: "WITH_OTHERS",

    /*
     * These fields will be completed later
     * when the host finishes the request wizard.
     */
    purpose: "",

    number_of_copies: 0,

    total_amount: 0,

    /*
     * Schedule will be assigned later
     * by the Registrar or General Office.
     */
    requested_date: "",

    requested_time: "",

    /*
     * Creation timestamp.
     */
    created_at: serverTimestamp(),

    /*
     * IMPORTANT:
     * The request is not yet an actual submitted
     * document request.
     */
    status: "DRAFT",

    /*
     * Generated later by the office/admin side.
     */
    claim_code: null,
  };

  await setDoc(
    doc(
      db,
      "document_requests",
      request_id
    ),
    requestData
  );

  return request_id;
}

/* =========================================================
   FINALIZE DRAFT GROUP DOCUMENT REQUEST
========================================================= */

/*
 * Once all invited students have responded and the
 * host confirms the group request, the DRAFT request
 * becomes a normal PENDING request.
 *
 * This avoids creating a second request_id.
 */
export async function finalizeDraftGroupDocumentRequest(
  request_id: string,
  input: {
    student_id: string;
    purpose: string;
    acceptedStudentIds: string[];
    details: Omit<DocumentDetailInput, "subtotal">[];
  },
) {
  await assertFeatureEnabled("documentRequests");
  if (!input.details || input.details.length === 0) {
    throw new Error("Select at least one document before submitting.");
  }

  if (!input.purpose.trim()) {
    throw new Error("Please provide the purpose of the request.");
  }

  const copiesPerMember = input.details.reduce((total, detail) => total + detail.quantity, 0);
  await assertCopiesAllowed(copiesPerMember);
  const requestRef = doc(db, "document_requests", request_id);
  const detailRefs = input.details.map(() => doc(collection(db, "document_request_details")));
  const studentIds = [...new Set([input.student_id, ...input.acceptedStudentIds])];
  const catalogRefs = input.details.map((detail) => doc(db, "document_catalog", detail.catalog_id));
  const usageRefs = new Map(studentIds.map((studentId) => [studentId, doc(db, "document_request_usage", encodeURIComponent(studentId))]));
  // A member's past requests may not be readable by the host; then their
  // stored usage record (read in the transaction below) is used alone.
  const historicalUsage = new Map(await Promise.all(studentIds.map(async (studentId) => [
    studentId,
    await loadHistoricalUsage(studentId, new Date()).catch((error) => {
      if (studentId === input.student_id) throw error;
      console.warn(`Could not read past requests of ${studentId}:`, error);
      return {} as DailyUsage;
    }),
  ] as const)));

  const totals = await runTransaction(db, async (transaction) => {
    await readGroupDraft(transaction, request_id, input.student_id);
    const members = await readGroupMembers(transaction, request_id);
    const acceptedIds = [...new Set(members
      .filter((member) => member.data()?.invitation_status === "ACCEPTED")
      .map((member) => String(member.data()?.student_id)))].sort();

    if (acceptedIds.length === 0) {
      throw new Error("At least one group member must accept the invitation.");
    }

    if (members.some((member) => member.data()?.invitation_status === "PENDING")) {
      throw new Error("Wait until all group invitations have been answered.");
    }

    if (JSON.stringify(acceptedIds) !== JSON.stringify([...input.acceptedStudentIds].sort())) {
      throw new Error("Your group changed. Please click Next to review and confirm it again.");
    }

    const catalogSnapshots = await Promise.all(catalogRefs.map((ref) => transaction.get(ref)));
    const usageSnapshots = new Map(await Promise.all(studentIds.map(async (studentId) => [studentId, await transaction.get(usageRefs.get(studentId)!)] as const)));
    const catalog = new Map(input.details.map((detail, index) => [detail.catalog_id, catalogEntry(catalogSnapshots[index], detail.catalog_id)]));
    const memberCount = acceptedIds.length + 1;
    const details = validateAndBuildDetails(input.details, catalog, memberCount);
    const perMemberCopies = details.reduce((total, detail) => total + Math.floor(detail.quantity / memberCount), 0);
    await assertCopiesAllowed(perMemberCopies);
    const usageByStudent = new Map(studentIds.map((studentId) => {
      const storedUsage = usageSnapshots.get(studentId);
      const baseline = storedUsage?.exists() ? storedUsage.data()?.daily as DailyUsage : historicalUsage.get(studentId) || {};
      return [studentId, JSON.parse(JSON.stringify(baseline)) as DailyUsage] as const;
    }));
    validateUsageAndAdd(usageByStudent, studentIds, input.details, catalog, new Date());
    const totals = {
      number_of_copies: details.reduce((total, detail) => total + detail.quantity, 0),
      total_amount: details.reduce((total, detail) => total + (detail.subtotal ?? 0), 0),
    };

    await reserveDailyDocumentRequestSlot(transaction, new Date());

    details.forEach((detail, index) => {
      const ref = detailRefs[index];
      transaction.set(ref, { ...detail, detail_id: ref.id, request_id, created_at: serverTimestamp() });
    });
    studentIds.forEach((studentId) => {
      transaction.set(usageRefs.get(studentId)!, {
        student_id: studentId,
        daily: usageByStudent.get(studentId),
        updated_at: serverTimestamp(),
      }, { merge: true });
    });

    transaction.update(requestRef, {
      purpose: input.purpose.trim(),
      ...totals,
      status: "APPROVED",
      payment_status: "UNPAID",
      finalized_at: serverTimestamp(),
      submitted_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    return totals;
  });

  // The student doesn't wait for the log; it never throws.
  void logActivity(
    { id: input.student_id, name: input.student_id, role: "student" },
    "REQUEST_SUBMITTED",
    `Submitted group document request ${request_id}.`,
    {
      request_method: "WITH_OTHERS",
      ...totals,
    },
    request_id
  );
}
/* =========================================================
   CREATE DOCUMENT REQUEST
========================================================= */

/*
 * Used for normal / OWN requests.
 *
 * Group requests should use:
 *
 * createDraftGroupDocumentRequest()
 *
 * followed later by:
 *
 * finalizeDraftGroupDocumentRequest()
 */
export async function createDocumentRequest(
  input: CreateDocumentRequestInput
): Promise<string> {
  await assertFeatureEnabled("documentRequests");
  if (!input.purpose.trim()) throw new Error("Please provide the purpose of the request.");
  if (!input.details.length) throw new Error("Select at least one document before submitting.");
  const request_id = generateRequestId();
  const now = new Date();
  const historicalUsage = await loadHistoricalUsage(input.student_id, now);
  const usageRef = doc(db, "document_request_usage", encodeURIComponent(input.student_id));
  const catalogRefs = input.details.map((detail) => doc(db, "document_catalog", detail.catalog_id));
  let totals = { number_of_copies: 0, total_amount: 0 };

  await runTransaction(db, async (transaction) => {
    const [catalogSnapshots, usageSnapshot] = await Promise.all([
      Promise.all(catalogRefs.map((ref) => transaction.get(ref))),
      transaction.get(usageRef),
    ]);
    const catalog = new Map(input.details.map((detail, index) => [detail.catalog_id, catalogEntry(catalogSnapshots[index], detail.catalog_id)]));
    const details = validateAndBuildDetails(input.details, catalog, 1);
    await assertCopiesAllowed(details.reduce((total, detail) => total + detail.quantity, 0));
    const storedUsage = usageSnapshot.exists() ? usageSnapshot.data()?.daily as DailyUsage : historicalUsage;
    const usageByStudent = new Map([[input.student_id, JSON.parse(JSON.stringify(storedUsage || {})) as DailyUsage]]);
    validateUsageAndAdd(usageByStudent, [input.student_id], input.details, catalog, now);
    totals = {
      number_of_copies: details.reduce((total, detail) => total + detail.quantity, 0),
      total_amount: details.reduce((total, detail) => total + (detail.subtotal ?? 0), 0),
    };
    await reserveDailyDocumentRequestSlot(transaction, now);
    const requestRef = doc(db, "document_requests", request_id);
    transaction.set(requestRef, {
      request_id,
      student_id: input.student_id,
      request_method: input.request_method,
      purpose: input.purpose.trim(),
      ...totals,
      requested_date: "",
      requested_time: "",
      created_at: serverTimestamp(),
      submitted_at: serverTimestamp(),
      status: "APPROVED",
      payment_status: "UNPAID",
      claim_code: null,
    });
    details.forEach((detail) => {
      const detailRef = doc(collection(db, "document_request_details"));
      transaction.set(detailRef, { ...detail, detail_id: detailRef.id, request_id, created_at: serverTimestamp() });
    });
    transaction.set(usageRef, {
      student_id: input.student_id,
      daily: usageByStudent.get(input.student_id),
      updated_at: serverTimestamp(),
    }, { merge: true });
  });
  // The student doesn't wait for the log; it never throws.
  void logActivity(
    { id: input.student_id, name: input.student_id, role: "student" },
    "REQUEST_SUBMITTED",
    `Submitted document request ${request_id}.`,
    {
      request_method: input.request_method,
      ...totals,
    },
    request_id
  );
  return request_id;
}

/* =========================================================
   CREATE DOCUMENT DETAILS
========================================================= */

export async function createDocumentDetails(
  request_id: string,
  details: DocumentDetailInput[]
): Promise<void> {
  for (const detail of details) {
    const detail_id =
      crypto.randomUUID();

    await setDoc(
      doc(
        db,
        "document_request_details",
        detail_id
      ),
      {
        detail_id,

        request_id,

        catalog_id: detail.catalog_id,

        document_type:
          detail.document_type,

        custom_document_name:
          detail.custom_document_name,

        quantity:
          detail.quantity,

        unit_price:
          detail.unit_price,

        subtotal:
          detail.subtotal,
      }
    );
  }
}

/* =========================================================
   CREATE GROUP MEMBER
========================================================= */

/*
 * Creates ONE group member.
 *
 * This is useful when the host enters a Student ID.
 *
 * The invitation_status initially starts as PENDING.
 *
 * The actual Gmail invitation will be handled by
 * the secure backend / Resend integration.
 */
/** Most students one group request can invite (declined ones don't count). */
export const MAX_GROUP_INVITES = 20;

async function readGroupDraft(transaction: Transaction, requestId: string, ownerId?: string) {
  const request = await transaction.get(doc(db, "document_requests", requestId));
  const data = request.data();

  if (!data) throw new Error("The group request could not be found.");
  if (ownerId !== undefined && data.student_id !== ownerId) {
    throw new Error("You can only change your own group request.");
  }
  if (data.request_method !== "WITH_OTHERS" || data.status !== "DRAFT") {
    throw new Error("This group request is no longer a draft.");
  }

  return { ref: request.ref, studentId: String(data.student_id ?? "") };
}

async function readGroupMembers(transaction: Transaction, requestId: string) {
  const snapshot = await getDocsFromServer(query(
    collection(db, "group_request_members"),
    where("request_id", "==", requestId),
  ));
  const members = await Promise.all(snapshot.docs.map((member) => transaction.get(member.ref)));
  return members.filter((member) => member.exists());
}

export async function createGroupMember(
  request_id: string,
  student_id: string
): Promise<string> {
  const member_id = crypto.randomUUID();
  const invitation_token = crypto.randomUUID();

  // Only classmates from the host's own college can join.
  const draftSnapshot = await getDoc(doc(db, "document_requests", request_id));
  const hostId = String(draftSnapshot.data()?.student_id ?? "");
  if (hostId) await assertSameCollege(hostId, student_id);

  await runTransaction(db, async (transaction) => {
    const draft = await readGroupDraft(transaction, request_id);
    const members = await readGroupMembers(transaction, request_id);
    const inviteeId = student_id.trim().toLowerCase();

    if (inviteeId === draft.studentId.trim().toLowerCase()) {
      throw new Error("You cannot add yourself to the group request.");
    }
    if (members.some((member) => String(member.data()?.student_id).toLowerCase() === inviteeId)) {
      throw new Error("This student is already in the group request.");
    }
    const activeInvites = members.filter((member) => member.data()?.invitation_status !== "DECLINED").length;
    if (activeInvites >= MAX_GROUP_INVITES) {
      throw new Error(`A group request can invite up to ${MAX_GROUP_INVITES} students.`);
    }

    transaction.set(doc(db, "group_request_members", member_id), {
      member_id,
      request_id,
      student_id: student_id.trim(),
      invitation_status: "PENDING",
      invitation_token,
      invitation_sent: false,
      invited_at: serverTimestamp(),
      responded_at: null,
      last_resend_at: null,
    });
    // Touch the draft so concurrent membership changes, submission, and cancellation retry together.
    transaction.update(draft.ref, { updated_at: serverTimestamp() });
  });

  return member_id;
}

export async function removeDraftGroupMember(requestId: string, ownerId: string, memberId: string) {
  await runTransaction(db, async (transaction) => {
    const draft = await readGroupDraft(transaction, requestId, ownerId);
    const member = await transaction.get(doc(db, "group_request_members", memberId));
    if (!member.exists()) return;
    if (member.data().request_id !== requestId) {
      throw new Error("This group member record could not be identified.");
    }
    transaction.delete(member.ref);
    transaction.update(draft.ref, { updated_at: serverTimestamp() });
  });
}

export async function cancelDraftGroupDocumentRequest(requestId: string, ownerId: string) {
  await runTransaction(db, async (transaction) => {
    const draft = await readGroupDraft(transaction, requestId, ownerId);
    const members = await readGroupMembers(transaction, requestId);
    members.forEach((member) => transaction.delete(member.ref));
    transaction.delete(draft.ref);
  });
}

/* =========================================================
   CREATE GROUP MEMBERS
========================================================= */

/*
 * Kept for compatibility with the existing
 * DocumentRequestWizard.
 *
 * New group-request flow should preferably use
 * createGroupMember() because invitations are
 * now created one student at a time.
 */
export async function createGroupMembers(
  request_id: string,
  members: GroupMemberInput[]
): Promise<void> {
  for (const member of members) {
    await createGroupMember(
      request_id,
      member.student_id
    );
  }
}

/* =========================================================
   SUBSCRIBE TO GROUP REQUEST MEMBERS
========================================================= */

/*
 * Watches all participants belonging to a group request.
 *
 * This is what will allow the HOST UI to automatically
 * update:
 *
 * PENDING
 *    ↓
 * ACCEPTED
 *
 * or:
 *
 * PENDING
 *    ↓
 * DECLINED
 *
 * without refreshing the page.
 */
export function subscribeToGroupRequestMembers(
  request_id: string,
  callback: (
    data: Record<string, unknown>[]
  ) => void
): () => void {
  const membersQuery =
    query(
      collection(
        db,
        "group_request_members"
      ),
      where(
        "request_id",
        "==",
        request_id
      )
    );

  return onSnapshot(
    membersQuery,
    (snapshot) => {
      const members =
        snapshot.docs.map(
          (item) => ({
            ...item.data(),
          })
        );

      callback(members);
    }
  );
}

/* =========================================================
   UPDATE GROUP MEMBER INVITATION STATUS
========================================================= */

/*
 * This function will be used by the secure
 * Gmail Accept / Decline endpoint later.
 *
 * Example:
 *
 * PENDING → ACCEPTED
 *
 * or:
 *
 * PENDING → DECLINED
 */
export async function updateGroupMemberInvitationStatus(
  member_id: string,
  invitation_status:
    | "PENDING"
    | "ACCEPTED"
    | "DECLINED"
): Promise<void> {
  const memberRef = doc(
    db,
    "group_request_members",
    member_id
  );

  await updateDoc(
    memberRef,
    {
      invitation_status,

      responded_at:
        serverTimestamp(),
    }
  );
}

/* =========================================================
   GET ONE DOCUMENT REQUEST
========================================================= */

export function subscribeToDocumentRequest(
  request_id: string,
  callback: (
    data: Record<string, unknown> | null
  ) => void
): () => void {
  const requestRef =
    doc(
      db,
      "document_requests",
      request_id
    );

  return onSnapshot(
    requestRef,
    (snapshot) => {
      if (snapshot.exists()) {
        callback(
          snapshot.data()
        );
      } else {
        callback(null);
      }
    }
  );
}

/* =========================================================
   GET STUDENT'S DOCUMENT REQUESTS
========================================================= */


export function subscribeToStudentDocumentRequests(
  student_id: string,
  callback: (
    data: Record<string, unknown>[],
    loaded: boolean,
  ) => void
): () => void {
  // Requests created by the student.
  const ownRequests = new Map<
    string,
    Record<string, unknown>
  >();

  // Requests shared with the student.
  const sharedRequests = new Map<
    string,
    Record<string, unknown>
  >();

  // Active listeners for shared parent requests.
  const requestListeners = new Map<
    string,
    () => void
  >();

  let isActive = true;
  let ownLoaded = false;
  let membershipsLoaded = false;
  const pendingShared = new Set<string>();

  const emitRequests = () => {
    if (!isActive) return;

    // Own requests take priority if a request appears
    // in both collections.
    const combined = new Map(sharedRequests);

    ownRequests.forEach((request, requestId) => {
      combined.set(requestId, {
        ...request,
        is_group_member: false,
      });
    });

    const rows = Array.from(combined.values(), (request) =>
      canPickUpDocument(request, student_id) ? request : { ...request, claim_code: null }
    );
    callback(rows, ownLoaded && membershipsLoaded && pendingShared.size === 0);
  };

  // Listen to requests created by this student.
  const ownRequestsQuery = query(
    collection(db, "document_requests"),
    where("student_id", "==", student_id)
  );

  const unsubscribeOwn = onSnapshot(
    ownRequestsQuery,
    (snapshot) => {
      ownLoaded = true;
      ownRequests.clear();

      snapshot.docs.forEach((item) => {
        ownRequests.set(item.id, {
          ...item.data(),
          is_group_member: false,
        });
      });

      emitRequests();
    },
    (error) => {
      console.warn("Could not load the student's requests:", error);
      ownLoaded = true;
      emitRequests();
    }
  );

  // Listen to group memberships belonging to this student.
  const membershipsQuery = query(
    collection(db, "group_request_members"),
    where("student_id", "==", student_id)
  );

  const unsubscribeMemberships = onSnapshot(
    membershipsQuery,
    (snapshot) => {
      if (!isActive) return;
      membershipsLoaded = true;

      const acceptedRequestIds = new Set<string>();

      snapshot.docs.forEach((member) => {
        const data = member.data();

        if (
          String(data.invitation_status || "")
            .toUpperCase() === "ACCEPTED" &&
          typeof data.request_id === "string"
        ) {
          acceptedRequestIds.add(data.request_id);
        }
      });

      // Remove listeners for memberships that are no
      // longer accepted or no longer exist.
      for (const [requestId, unsubscribe] of requestListeners) {
        if (!acceptedRequestIds.has(requestId)) {
          unsubscribe();
          requestListeners.delete(requestId);
          sharedRequests.delete(requestId);
          pendingShared.delete(requestId);
        }
      }

      // Subscribe to each newly accepted shared request.
      acceptedRequestIds.forEach((requestId) => {
        if (requestListeners.has(requestId)) return;
        pendingShared.add(requestId);

        const requestRef = doc(
          db,
          "document_requests",
          requestId
        );

        const unsubscribe = onSnapshot(
          requestRef,
          (requestSnapshot) => {
            if (!isActive) return;
            pendingShared.delete(requestId);

            if (!requestSnapshot.exists()) {
              sharedRequests.delete(requestId);
              emitRequests();
              return;
            }

            const requestData = requestSnapshot.data();

            // A shared request should not appear until
            // the original requester submits it.
            if (
              String(requestData.status || "")
                .toUpperCase() === "DRAFT"
            ) {
              sharedRequests.delete(requestId);
            } else {
              sharedRequests.set(requestId, {
                ...requestData,
                is_group_member: true,
              });
            }

            emitRequests();
          },
          (error) => {
            console.warn("Could not load a shared request:", error);
            pendingShared.delete(requestId);
            sharedRequests.delete(requestId);
            emitRequests();
          }
        );

        requestListeners.set(requestId, unsubscribe);
      });

      emitRequests();
    },
    (error) => {
      console.warn("Could not load the student's group memberships:", error);
      membershipsLoaded = true;
      emitRequests();
    }
  );

  // Clean up all listeners when the component unmounts
  // or the student ID changes.
  return () => {
    isActive = false;

    unsubscribeOwn();
    unsubscribeMemberships();

    requestListeners.forEach((unsubscribe) => {
      unsubscribe();
    });

    requestListeners.clear();
    ownRequests.clear();
    sharedRequests.clear();
  };
}

/* =========================================================
   GET DOCUMENT REQUEST DETAILS
========================================================= */

export function subscribeToDocumentRequestDetails(
  request_id: string,
  callback: (
    data: Record<string, unknown>[]
  ) => void
): () => void {
  const detailsQuery =
    query(
      collection(
        db,
        "document_request_details"
      ),
      where(
        "request_id",
        "==",
        request_id
      )
    );

  return onSnapshot(
    detailsQuery,
    (snapshot) => {
      const details =
        snapshot.docs.map(
          (item) => ({
            ...item.data(),
          })
        );

      callback(details);
    }
  );
}

export function subscribeToStudentDraftGroupRequests(
  student_id: string,
  callback: (
    data: Record<string, unknown>[]
  ) => void
): () => void {
  const draftsQuery = query(
    collection(db, "document_requests"),
    where("student_id", "==", student_id),
    where("request_method", "==", "WITH_OTHERS"),
    where("status", "==", "DRAFT")
  );

  return onSnapshot(draftsQuery, (snapshot) => {
    const drafts = snapshot.docs.map((item) => ({
      ...item.data(),
    }));

    callback(drafts);
  });
}

/* =========================================================
   CANCEL DOCUMENT REQUEST (student)
========================================================= */

/*
 * Statuses a student may still cancel from — as long as
 * the request has NOT been paid yet. Once the Cashier
 * confirms payment (payment_status = "PAID") the request
 * can no longer be cancelled by the student.
 *
 * Scheduling is handled by the Registrar, so students
 * cannot reschedule from their side.
 */
const STUDENT_CANCELLABLE_STATUSES = [
  "PENDING",
  "APPROVED",
  "RESCHEDULED",
];

function normalizeValue(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
}

/**
 * True when a student is still allowed to cancel this
 * request: it is in an early status and not yet paid.
 */
export function canStudentCancelDocumentRequest(request: {
  status?: unknown;
  payment_status?: unknown;
}): boolean {
  return (
    STUDENT_CANCELLABLE_STATUSES.includes(
      normalizeValue(request.status),
    ) && normalizeValue(request.payment_status) !== "PAID"
  );
}

/*
 * Cancels a student's own document request.
 *
 * Everything is checked inside a transaction against the
 * latest saved data (not what the page last showed):
 *   - the request must belong to this student (the host,
 *     for group requests)
 *   - it must still be in an early status
 *   - it must NOT be paid yet
 */
export async function cancelDocumentRequest(
  request_id: string,
  student_id: string,
  reason?: string,
): Promise<void> {
  if (!request_id || !student_id) {
    throw new Error("Missing request or student information.");
  }

  const requestRef = doc(db, "document_requests", request_id);

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(requestRef);

    if (!snapshot.exists()) {
      throw new Error("This request could not be found.");
    }

    const request = snapshot.data();

    if (String(request.student_id || "") !== student_id) {
      throw new Error("You can only cancel your own requests.");
    }

    const status = normalizeValue(request.status);

    if (status === "CANCELLED") {
      throw new Error("This request is already cancelled.");
    }

    if (normalizeValue(request.payment_status) === "PAID") {
      throw new Error(
        "This request has already been paid, so it can no longer be cancelled.",
      );
    }

    if (!STUDENT_CANCELLABLE_STATUSES.includes(status)) {
      throw new Error("This request can no longer be cancelled.");
    }

    transaction.update(requestRef, {
      status: "CANCELLED",
      previous_status: status,
      cancelled_by: "STUDENT",
      cancelled_by_id: student_id,
      cancellation_reason: reason?.trim() || "Cancelled by the student.",
      cancelled_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  });
}
