import { studentText, studentLocale, useStudentTranslation, type StudentLanguage } from "../../dashboards/StudentDashboard/studentLanguage";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  respondToGroupInvite,
  subscribeToGroupInvites,
  subscribeToGroupMembers,
  type GroupInvite,
  type InvitationStatus,
} from "../../services/groupRequests";
import { cancelDraftGroupDocumentRequest, subscribeToStudentDraftGroupRequests } from "../../services/documentRequests";
import { millis, toDate } from "../../utils/format";
import CheckMark from "../CheckMark";

/*
 * Group document request invitations, shown as a chat conversation
 * inside the student's Messages panel.
 *
 *   - Each invitation a classmate sent is an incoming bubble with
 *     the request details and Accept / Decline buttons.
 *   - Once answered, the student's reply appears as their own bubble.
 *   - Group requests the student started appear as outgoing bubbles
 *     that show who has answered, with a "Continue request" button.
 */

type DraftMember = {
  studentId: string;
  name: string;
  status: InvitationStatus;
};

type Draft = {
  requestId: string;
  createdAt: unknown;
};

export const GROUP_THREAD_KEY = "group-invites";

/* ---------------- data ---------------- */

export function useGroupInvites(studentId: string) {
  const { t } = useStudentTranslation();
  const [invites, setInvites] = useState<GroupInvite[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [members, setMembers] = useState<Record<string, DraftMember[]>>({});

  useEffect(() => {
    if (!studentId) {
      setInvites([]);
      return;
    }

    return subscribeToGroupInvites(studentId, setInvites);
  }, [studentId]);

  useEffect(() => {
    if (!studentId) {
      setDrafts([]);
      return;
    }

    return subscribeToStudentDraftGroupRequests(studentId, (rows) =>
      setDrafts(
        rows
          .map((row) => ({
            requestId: String(row.request_id ?? ""),
            createdAt: row.created_at,
          }))
          .filter((draft) => draft.requestId)
      )
    );
  }, [studentId]);

  // Re-subscribe only when the set of draft IDs changes.
  const draftIds = drafts.map((draft) => draft.requestId).join("|");

  useEffect(() => {
    if (!draftIds) {
      setMembers({});
      return;
    }

    const unsubscribers = draftIds.split("|").map((requestId) =>
      subscribeToGroupMembers(requestId, (rows) =>
        setMembers((previous) => ({ ...previous, [requestId]: rows }))
      )
    );

    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [draftIds]);

  const pending = invites.filter((invite) => invite.status === "PENDING");

  // Newest activity, for sorting the thread list and its preview.
  const latest = useMemo(() => {
    const items = [
      ...invites.map((invite) => ({
        at: invite.createdAt,
        text:
          invite.status === "PENDING"
            ? t("{name} invited you to a group request", { name: invite.requesterName })
            : t(invite.status === "ACCEPTED" ? "You accepted {name}'s invitation" : "You declined {name}'s invitation", { name: invite.requesterName }),
      })),
      ...drafts.map((draft) => ({
        at: draft.createdAt,
        text: t("You started a group request"),
      })),
    ].sort((a, b) => millis(b.at) - millis(a.at));

    return items[0] ?? null;
  }, [invites, drafts, t]);

  return { invites, drafts, members, pendingCount: pending.length, latest };
}

/* ---------------- conversation ---------------- */

export default function GroupInviteChat({
  studentId,
  studentName,
  data,
  onContinueDraft,
}: {
  studentId: string;
  studentName: string;
  data: ReturnType<typeof useGroupInvites>;
  onContinueDraft?: (requestId: string) => void;
}) {
  const { language, t } = useStudentTranslation();
  const { invites, drafts, members } = data;
  const [respondingId, setRespondingId] = useState("");
  const [error, setError] = useState("");

  async function respond(
    invite: GroupInvite,
    response: "ACCEPTED" | "DECLINED"
  ) {
    if (invite.status !== "PENDING" || respondingId) return;

    setError("");
    setRespondingId(invite.memberDocId);

    try {
      await respondToGroupInvite(invite, response, studentName);
    } catch (err) {
      console.error("Could not respond to group invitation:", err);
      setError("Your response could not be saved. Please try again.");
    } finally {
      setRespondingId("");
    }
  }

  // Invitations and the student's own requests, oldest first like a chat.
  const items = useMemo(
    () =>
      [
        ...invites.map((invite) => ({
          kind: "invite" as const,
          at: invite.createdAt,
          invite,
        })),
        ...drafts.map((draft) => ({
          kind: "draft" as const,
          at: draft.createdAt,
          draft,
        })),
      ].sort((a, b) => millis(a.at) - millis(b.at)),
    [invites, drafts]
  );

  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [items.length]);

  return (
    <>
      <div className="msx-messages" aria-live="polite">
        {items.length === 0 ? (
          <div className="msx-start">
            <strong>{t("No group invitations yet")}</strong>
            <p>
              {t("When a classmate invites you to a group document request, it will appear here so you can accept or decline it.")}
            </p>
          </div>
        ) : (
          items.map((item, index) => {
            const previous = items[index - 1];
            const showDay =
              !previous || dayKey(previous.at) !== dayKey(item.at);

            return (
              <div
                key={
                  item.kind === "invite"
                    ? item.invite.memberDocId
                    : item.draft.requestId
                }
                className="msx-msg-wrap"
              >
                {showDay && (
                  <div className="msx-day">
                    <span>{formatDay(item.at, language)}</span>
                  </div>
                )}

                {item.kind === "invite" ? (
                  <InviteBubbles
                    invite={item.invite}
                    responding={respondingId === item.invite.memberDocId}
                    onRespond={respond}
                  />
                ) : (
                  <DraftBubble
                    requestId={item.draft.requestId}
                    studentId={studentId}
                    at={item.at}
                    members={members[item.draft.requestId] ?? []}
                    onContinue={onContinueDraft}
                  />
                )}
              </div>
            );
          })
        )}

        <div ref={endRef} />
      </div>

      <div className="msx-composer msx-composer--note">
        {error && <p className="msx-error">{t(error)}</p>}
        <small className="msx-hint">
          {t("Reply to an invitation with Accept or Decline. Your answer is sent to the classmate who invited you.")}
        </small>
      </div>
    </>
  );
}

function InviteBubbles({
  invite,
  responding,
  onRespond,
}: {
  invite: GroupInvite;
  responding: boolean;
  onRespond: (invite: GroupInvite, response: "ACCEPTED" | "DECLINED") => void;
}) {
  const { language, t } = useStudentTranslation();
  const answered = invite.status !== "PENDING";

  return (
    <>
      <div className="msx-msg msx-invite">
        <span className="msx-msg__name">{invite.requesterName}</span>

        <p>
          {t("Hi! I'm requesting documents as a group. Do you want to join my request?")}
        </p>

        <div className="msx-invite__card">
          <span className="msx-invite__tag">{t("GROUP DOCUMENT REQUEST")}</span>
          <strong>{invite.documentsLabel || t("Documents to be chosen")}</strong>

          <dl>
            <div>
              <dt>{t("Purpose")}</dt>
              <dd>{invite.purpose || t("Not specified yet")}</dd>
            </div>
            {invite.totalAmount > 0 && (
              <div>
                <dt>{t("Total")}</dt>
                <dd>₱{invite.totalAmount.toFixed(2)}</dd>
              </div>
            )}
            <div>
              <dt>{t("Request ID")}</dt>
              <dd>{invite.requestId}</dd>
            </div>
          </dl>

          {!answered && (
            <div className="msx-invite__actions">
              <button
                type="button"
                className="msx-btn msx-btn--primary"
                disabled={responding}
                onClick={() => onRespond(invite, "ACCEPTED")}
              >
                {responding ? t("Sending…") : t("Accept")}
              </button>
              <button
                type="button"
                className="msx-btn msx-btn--soft"
                disabled={responding}
                onClick={() => onRespond(invite, "DECLINED")}
              >
                {t("Decline")}
              </button>
            </div>
          )}
        </div>

        <time>{formatTime(invite.createdAt, studentLocale(language))}</time>
      </div>

      {answered && (
        <div className="msx-msg is-mine">
          <p>
            {invite.status === "ACCEPTED"
              ? <><CheckMark size="1.15em" className="msx-msg__check" />{t("I accepted the invitation.")}</>
              : t("I declined the invitation.")}
          </p>
        </div>
      )}
    </>
  );
}

function DraftBubble({
  requestId,
  studentId,
  at,
  members,
  onContinue,
}: {
  requestId: string;
  studentId: string;
  at: unknown;
  members: DraftMember[];
  onContinue?: (requestId: string) => void;
}) {
  const { language, t } = useStudentTranslation();
  const waiting = members.filter((m) => m.status === "PENDING").length;
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");

  async function cancelDraft() {
    if (cancelling || !window.confirm(t("Cancel this group draft and withdraw its invitations?"))) return;
    setError("");
    setCancelling(true);
    try {
      await cancelDraftGroupDocumentRequest(requestId, studentId);
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "Could not cancel the group draft. Please try again.");
      setCancelling(false);
    }
  }

  return (
    <div className="msx-msg is-mine msx-invite">
      <p>
        {members.length === 0
          ? t("I started a group request but haven't invited anyone yet.")
          : t(members.length === 1 ? "I invited {count} classmate to my group request." : "I invited {count} classmates to my group request.", { count: members.length })}
      </p>

      <div className="msx-invite__card">
        <span className="msx-invite__tag">
          {t("YOUR GROUP REQUEST ·")}{" "} {requestId}
        </span>

        {members.length > 0 && (
          <ul className="msx-invite__members">
            {members.map((member) => (
              <li key={member.studentId}>
                <span>{member.name}</span>
                <em className={`is-${member.status.toLowerCase()}`}>
                  {member.status === "PENDING"
                    ? t("Waiting")
                    : member.status === "ACCEPTED"
                      ? t("Accepted")
                      : t("Declined")}
                </em>
              </li>
            ))}
          </ul>
        )}

        {waiting > 0 && (
          <small className="msx-invite__note">
            {t(waiting === 1 ? "Waiting for {count} reply" : "Waiting for {count} replies", { count: waiting })}
          </small>
        )}

        {onContinue && (
          <div className="msx-invite__actions">
            <button
              type="button"
              className="msx-btn msx-btn--primary"
              onClick={() => onContinue(requestId)}
              disabled={cancelling}
            >
              {t("Continue request")}
            </button>
            <button type="button" className="msx-btn msx-btn--soft" onClick={cancelDraft} disabled={cancelling}>
              {t(cancelling ? "Cancelling draft…" : "Cancel draft")}
            </button>
          </div>
        )}
        {error && <p className="msx-error" role="alert">{t(error)}</p>}
      </div>

      <time>{formatTime(at, studentLocale(language))}</time>
    </div>
  );
}

/* ---------------- helpers ---------------- */

function dayKey(value: unknown) {
  return (toDate(value) ?? new Date()).toDateString();
}

function formatDay(value: unknown, language: StudentLanguage) {
  const date = toDate(value) ?? new Date();
  const today = new Date();
  const yesterday = new Date();

  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return studentText(language, "Today");
  if (date.toDateString() === yesterday.toDateString()) return studentText(language, "Yesterday");

  return date.toLocaleDateString(studentLocale(language), {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function formatTime(value: unknown, locale: string) {
  return (toDate(value) ?? new Date()).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });
}
