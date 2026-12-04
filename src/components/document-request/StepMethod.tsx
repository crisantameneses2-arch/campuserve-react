import type { ReactNode } from "react";
import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import {
  KeyboardEvent,
  useState,
} from "react";

import {
  lookupGroupStudent,
  type GroupStudent,
} from "../../services/groupRequests";
import { MAX_GROUP_INVITES } from "../../services/documentRequests";
import { useIconPaint } from "./iconPaint";

/* =========================================================
   TYPES
========================================================= */

type GroupMemberStatus =
  | "PENDING"
  | "ACCEPTED"
  | "DECLINED";

type GroupMember = {
  student_id: string;
  invitation_status: GroupMemberStatus;
};

/* =========================================================
   PROPS
========================================================= */

interface StepMethodProps {
  requestMethod:
    | "OWN"
    | "WITH_OTHERS";

  onRequestMethodChange: (
    method:
      | "OWN"
      | "WITH_OTHERS"
  ) => void;

  groupMembers: GroupMember[];

  onAddMember: (
    studentId: string
  ) => void | Promise<void>;

  onRemoveMember: (
    studentId: string
  ) => void | Promise<void>;

  currentStudentId: string;

  /*
   * Members can only be added/removed while
   * the group request is still being prepared.
   *
   * DRAFT = true
   * PENDING/submitted = false
   */
  canEditMembers: boolean;
}

/* =========================================================
   COMPONENT
========================================================= */

export default function StepMethod({
  requestMethod,
  onRequestMethodChange,
  groupMembers,
  onAddMember,
  onRemoveMember,
  currentStudentId,
  canEditMembers,
}: StepMethodProps) {
  const { t } = useStudentTranslation();
  // ======================================================
  // SEARCH STATE
  // ======================================================

  const [studentIdInput, setStudentIdInput] =
    useState("");

  // Declined invitations don't count toward the limit.
  const activeInviteCount = groupMembers.filter(
    (member) => member.invitation_status !== "DECLINED"
  ).length;
  const groupFull = activeInviteCount >= MAX_GROUP_INVITES;

  const [
    searchedStudent,
    setSearchedStudent,
  ] = useState<GroupStudent | null>(
    null
  );

  const [
    searchError,
    setSearchError,
  ] = useState("");

  const [
    isSearching,
    setIsSearching,
  ] = useState(false);

  const [
    isAdding,
    setIsAdding,
  ] = useState(false);

  const [
    removingStudentId,
    setRemovingStudentId,
  ] = useState<string | null>(
    null
  );

  // ======================================================
  // SEARCH STUDENT
  // ======================================================

  async function handleSearchStudent() {
    if (!canEditMembers) {
      setSearchError(
        "The group member list is locked because this request has already been submitted."
      );

      return;
    }

    const cleanedStudentId =
      studentIdInput.trim();

    setSearchError("");
    setSearchedStudent(null);

    if (!cleanedStudentId) {
      setSearchError(
        "Please enter a Student ID."
      );

      return;
    }

    // ----------------------------------------------------
    // PREVENT SELF
    // ----------------------------------------------------

    if (
      cleanedStudentId
        .toLowerCase() ===
      currentStudentId
        .trim()
        .toLowerCase()
    ) {
      setSearchError(
        "You cannot add yourself to the group request."
      );

      return;
    }

    // ----------------------------------------------------
    // PREVENT DUPLICATE
    // ----------------------------------------------------

    const alreadyAdded =
      groupMembers.some(
        (member) =>
          member.student_id
            .trim()
            .toLowerCase() ===
          cleanedStudentId.toLowerCase()
      );

    if (alreadyAdded) {
      setSearchError(
        "This student has already been invited."
      );

      return;
    }

    // ----------------------------------------------------
    // SEARCH
    // ----------------------------------------------------

    try {
      setIsSearching(true);

      const student =
        await lookupGroupStudent(
          cleanedStudentId
        );

      if (!student) {
        setSearchError(
          "Student ID not found."
        );

        return;
      }

      setSearchedStudent(
        student
      );
    } catch (error) {
      console.error(
        "Failed to search student:",
        error
      );

      setSearchError(
        "Unable to search for this student. Please try again."
      );
    } finally {
      setIsSearching(false);
    }
  }

  // ======================================================
  // ADD STUDENT
  // ======================================================

  async function handleEnterStudent() {
    if (!canEditMembers) {
      setSearchError(
        "The group member list is locked because this request has already been submitted."
      );

      return;
    }

    if (!searchedStudent) {
      return;
    }

    if (isAdding) {
      return;
    }

    const studentId =
      searchedStudent.studentId;

    // ----------------------------------------------------
    // FINAL DUPLICATE CHECK
    // ----------------------------------------------------

    const alreadyAdded =
      groupMembers.some(
        (member) =>
          member.student_id
            .trim()
            .toLowerCase() ===
          studentId
            .trim()
            .toLowerCase()
      );

    if (alreadyAdded) {
      setSearchError(
        "This student has already been invited."
      );

      return;
    }

    try {
      setIsAdding(true);
      setSearchError("");

      /*
       * DocumentRequestWizard's addGroupMember()
       * handles:
       *
       * 1. Creating the DRAFT request if needed
       * 2. Creating group_request_members
       * 3. Setting invitation_status to PENDING
       * 4. Sending the Gmail invitation
       */

      await onAddMember(
        studentId
      );

      // --------------------------------------------------
      // CLEAR SEARCH AFTER SUCCESS
      // --------------------------------------------------

      setStudentIdInput("");

      setSearchedStudent(
        null
      );

      setSearchError("");
    } catch (error) {
      console.error(
        "Failed to add student:",
        error
      );

      setSearchError(
        "Unable to add this student. Please try again."
      );
    } finally {
      setIsAdding(false);
    }
  }

  // ======================================================
  // REMOVE STUDENT
  // ======================================================

  async function handleRemoveStudent(
    studentId: string
  ) {
    if (!canEditMembers) {
      return;
    }

    if (removingStudentId) {
      return;
    }

    const confirmed =
      window.confirm(
        `Are you sure you want to remove ${studentId} from this group request?\n\nThis will remove their invitation from the request.`
      );

    if (!confirmed) {
      return;
    }

    try {
      setRemovingStudentId(
        studentId
      );

      setSearchError("");

      await onRemoveMember(
        studentId
      );
    } catch (error) {
      console.error(
        "Failed to remove student:",
        error
      );

      setSearchError(
        "Unable to remove this student. Please try again."
      );
    } finally {
      setRemovingStudentId(
        null
      );
    }
  }

  // ======================================================
  // KEYBOARD HANDLING
  // ======================================================

  function handleStudentIdKeyDown(
    event: KeyboardEvent<HTMLInputElement>
  ) {
    if (
      event.key !== "Enter"
    ) {
      return;
    }

    event.preventDefault();

    if (!canEditMembers) {
      return;
    }

    /*
     * If a student has already been searched,
     * Enter adds that student.
     *
     * Otherwise Enter performs the search.
     */

    if (searchedStudent) {
      void handleEnterStudent();
    } else {
      void handleSearchStudent();
    }
  }

  // ======================================================
  // STATUS LABEL
  // ======================================================

  function getStatusLabel(
    status: GroupMemberStatus
  ) {
    if (
      status === "ACCEPTED"
    ) {
      return "Accepted";
    }

    if (
      status === "DECLINED"
    ) {
      return "Declined";
    }

    return "Pending";
  }

  // ======================================================
  // STATUS CLASS
  // ======================================================

  function getStatusClass(
    status: GroupMemberStatus
  ) {
    if (
      status === "ACCEPTED"
    ) {
      return "accepted";
    }

    if (
      status === "DECLINED"
    ) {
      return "declined";
    }

    return "pending";
  }

  // ======================================================
  // RENDER
  // ======================================================

  function selectMethod(method: "OWN" | "WITH_OTHERS") {
    onRequestMethodChange(method);

    setSearchError("");
    setSearchedStudent(null);
  }

  return (
    <section className="rwx-screen">
      <div className="rwx-screen-heading">
        <div>
          <span className="rwx-eyebrow">
            {t("STEP 01 · REQUEST METHOD")}
          </span>

          <h2>{t("How would you like to request?")}</h2>

          <p>
            {t("Choose whether this request is only for you or shared with other students.")}
          </p>
        </div>
      </div>

      {/* METHOD OPTIONS */}

      <div className="rwx-choice-grid">
        <button
          type="button"
          className="rwx-choice"
          aria-pressed={requestMethod === "OWN"}
          onClick={() => selectMethod("OWN")}
        >
          <span className="rwx-choice__art" aria-hidden="true">
            <SoloIcon />
          </span>

          <span className="rwx-choice__copy">
            <strong>{t("Solo request")}</strong>
            <small>{t("Request documents only for yourself.")}</small>
          </span>

          <span className="rwx-radio" aria-hidden="true" />
        </button>

        <button
          type="button"
          className="rwx-choice"
          aria-pressed={requestMethod === "WITH_OTHERS"}
          onClick={() => selectMethod("WITH_OTHERS")}
        >
          <span className="rwx-choice__art" aria-hidden="true">
            <GroupIcon />
          </span>

          <span className="rwx-choice__copy">
            <strong>{t("Group request")}</strong>
            <small>{t("Invite other students to join this request.")}</small>
          </span>

          <span className="rwx-radio" aria-hidden="true" />
        </button>
      </div>

      {requestMethod === "OWN" && (
        <p className="rwx-note">
          {t("Click")}{" "} <strong>{t("Next")}</strong> {" "}{t("to choose your documents.")}
        </p>
      )}

      {/* GROUP REQUEST */}

      {requestMethod === "WITH_OTHERS" && (
        <div className="rwx-group">
          {!canEditMembers && (
            <div className="rwx-notice rwx-notice--warn">
              {t("This group request has already been submitted. The participant list is now locked and cannot be changed.")}
            </div>
          )}

          <div className="rwx-group__head">
            <h3>
              {t("Add students")}
              <span
                className={`rwx-invite-count${groupFull ? " is-full" : ""}`}
                aria-label={t("{count} of {max} students invited", { count: activeInviteCount, max: MAX_GROUP_INVITES })}
              >
                {activeInviteCount}/{MAX_GROUP_INVITES}
              </span>
            </h3>

            <p>
              {canEditMembers
                ? `Search for another student using their Student ID. Once you add them, an invitation will be sent to their dashboard. You can invite up to ${MAX_GROUP_INVITES} students.`
                : t("The students already included in this request are shown below.")}
            </p>
          </div>

          {canEditMembers && groupFull && (
            <div className="rwx-notice" role="status">
              {t("This group already has")}{" "} {MAX_GROUP_INVITES} {" "}{t("invited students, the most one request can have. Remove someone to invite another.")}
            </div>
          )}

          {/* SEARCH AREA */}

          {canEditMembers && !groupFull && (
            <div className="rwx-search">
              <label
                className="rwx-visually-hidden"
                htmlFor="rwx-student-search"
              >
                {t("Student ID")}
              </label>

              <input
                id="rwx-student-search"
                className="rwx-input"
                type="text"
                value={studentIdInput}
                onChange={(event) => {
                  setStudentIdInput(event.target.value);
                  setSearchError("");
                  setSearchedStudent(null);
                }}
                onKeyDown={handleStudentIdKeyDown}
                placeholder={t("Enter Student ID")}
                disabled={isSearching || isAdding}
              />

              <button
                type="button"
                className="rwx-btn rwx-btn--secondary"
                onClick={() => void handleSearchStudent()}
                disabled={
                  isSearching ||
                  isAdding ||
                  !studentIdInput.trim()
                }
              >
                {isSearching ? t("Searching...") : t("Search")}
              </button>
            </div>
          )}

          {searchError && (
            <div className="rwx-notice rwx-notice--error" role="alert">
              {t(searchError)}
            </div>
          )}

          {/* SEARCHED STUDENT */}

          {searchedStudent && canEditMembers && !groupFull && (
            <div className="rwx-found">
              <span className="rwx-avatar">
                {getInitials(searchedStudent.name || searchedStudent.studentId)}
              </span>

              <div className="rwx-found__copy">
                <span className="rwx-eyebrow">{t("STUDENT FOUND")}</span>
                <strong>{searchedStudent.name}</strong>
                <small>
                  {searchedStudent.studentId}
                  {searchedStudent.email
                    ? ` · ${searchedStudent.email}`
                    : ""}
                </small>
              </div>

              <button
                type="button"
                className="rwx-btn rwx-btn--primary rwx-found__invite"
                onClick={() => void handleEnterStudent()}
                disabled={isAdding}
              >
                {isAdding ? t("Inviting...") : t("Invite")}
              </button>
            </div>
          )}

          {/* INVITED STUDENTS */}

          {groupMembers.length > 0 && (
            <div className="rwx-members">
              <h3>{t("Group members")}</h3>

              {groupMembers.map((member) => {
                const removing =
                  removingStudentId === member.student_id;

                return (
                  <div
                    className="rwx-member"
                    key={member.student_id}
                  >
                    <span className="rwx-avatar" aria-hidden="true">
                      <PersonIcon />
                    </span>

                    <div className="rwx-member__copy">
                      <strong>{member.student_id}</strong>
                      <small>
                        {t(member.invitation_status === "PENDING"
                          ? "Invitation sent — waiting for response"
                          : "Invitation sent")}
                      </small>
                    </div>

                    <span
                      className={`rwx-status rwx-status--${getStatusClass(
                        member.invitation_status
                      )}`}
                    >
                      {t(getStatusLabel(member.invitation_status))}
                    </span>

                    {/* Only visible while the request is still DRAFT. */}
                    {canEditMembers && (
                      <button
                        type="button"
                        className="rwx-btn rwx-btn--danger rwx-btn--small"
                        onClick={() =>
                          void handleRemoveStudent(
                            member.student_id
                          )
                        }
                        disabled={removing || isAdding}
                      >
                        {removing ? t("Removing...") : t("Remove")}
                      </button>
                    )}
                  </div>
                );
              })}

              <div
                className={`rwx-notice ${canEditMembers ? "" : "rwx-notice--warn"}`}
              >
                {canEditMembers
                  ? t("You can remove a student while the request is still being prepared. Students respond through their dashboard notification.")
                  : t("The group member list is locked because this request has already been submitted. Members can no longer be added or removed.")}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/*
 * Icons in the dashboard's layered style: a front shape, a lighter shape
 * behind it and small white details, painted with blue gradients.
 */
/*
 * Request-method icons, glass style: bold gradient figures sit behind a
 * frosted-glass request card. Where the card covers a figure, that part
 * is drawn again blurred and clipped to the card, so it reads like real
 * frosted glass.
 */
type Paint = ReturnType<typeof useIconPaint>;

/* the glass card both icons share: a frosted pane with a light rim and
   two gradient text lines */
const CARD = "M10 23h15a5 5 0 0 1 5 5v11a5 5 0 0 1-5 5H10a5 5 0 0 1-5-5V28a5 5 0 0 1 5-5z";

function GlassCard({ paint, behind }: { paint: Paint; behind: ReactNode }) {
  const clip = `rwx-glass-clip-${paint.uid}`;
  const blur = `rwx-glass-blur-${paint.uid}`;
  const rim = `rwx-glass-rim-${paint.uid}`;
  return (
    <g>
      <defs>
        <clipPath id={clip}>
          <path d={CARD} />
        </clipPath>
        <filter id={blur} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="2.4" />
        </filter>
        <linearGradient id={rim} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.95" />
          <stop offset="1" stopColor="#fff" stopOpacity="0.35" />
        </linearGradient>
      </defs>

      {/* what is behind the glass, softened */}
      <g clipPath={`url(#${clip})`}>
        <g filter={`url(#${blur})`}>{behind}</g>
      </g>

      {/* the pane itself */}
      <path d={CARD} fill="#fff" fillOpacity={0.5} />
      <path d={CARD} fill="none" stroke={`url(#${rim})`} strokeWidth={1.2} />

      {/* text lines on the card */}
      <rect x="10" y="30" width="15" height="3" rx="1.5" fill={paint.front} />
      <rect x="10" y="36" width="9" height="3" rx="1.5" fill={paint.front} opacity={0.55} />
    </g>
  );
}

/* Solo request: one person, with their request card in front. */
function SoloIcon() {
  const paint = useIconPaint();
  const person = (
    <g fill={paint.front}>
      <circle cx="29" cy="12.5" r="7.5" />
      <path d="M29 22.5c7.7 0 14 5.6 14 13.2V40a4 4 0 0 1-4 4H19a4 4 0 0 1-4-4v-4.3c0-7.6 6.3-13.2 14-13.2z" />
    </g>
  );
  return (
    <svg viewBox="0 0 48 48" fill="none">
      {paint.defs}
      {person}
      <GlassCard paint={paint} behind={person} />
    </svg>
  );
}

/* Group request: two people, one behind the other, with the shared
   request card in front. */
function GroupIcon() {
  const paint = useIconPaint();
  const people = (
    <g>
      <g fill={paint.mid}>
        <circle cx="16" cy="11" r="5.6" />
        <path d="M16 18.6c5.8 0 10.4 4.2 10.4 9.8v2.4a3 3 0 0 1-3 3H8.6a3 3 0 0 1-3-3v-2.4c0-5.6 4.6-9.8 10.4-9.8z" />
      </g>
      <g fill={paint.front}>
        <circle cx="32" cy="13" r="7" />
        <path d="M32 22.4c7.2 0 13 5.3 13 12.4V40a4 4 0 0 1-4 4H23a4 4 0 0 1-4-4v-5.2c0-7.1 5.8-12.4 13-12.4z" />
      </g>
    </g>
  );
  return (
    <svg viewBox="0 0 48 48" fill="none">
      {paint.defs}
      {people}
      <GlassCard paint={paint} behind={people} />
    </svg>
  );
}

function PersonIcon() {
  const paint = useIconPaint();
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill={paint.front}>
      {paint.defs}
      <path
        fill={paint.back}
        d="M12 12.5a7.8 7.8 0 0 1 7.8 7.8v.2a1.5 1.5 0 0 1-1.5 1.5H5.7a1.5 1.5 0 0 1-1.5-1.5v-.2a7.8 7.8 0 0 1 7.8-7.8z"
      />
      <circle cx="12" cy="8.2" r="4.6" />
    </svg>
  );
}

function getInitials(value: string) {
  const parts = value
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);

  if (parts.length === 0) return "?";

  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }

  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
