import { useMemo } from "react";

import {
  accountDisplayName,
  studentKey,
  useStudentAccounts,
  type AccountData,
} from "../../services/accountLookup";
import { useDetailsFor } from "../../services/detailLookup";

import "./GroupParticipants.css";

/*
 * Everyone included in a group document request: the host who made it
 * and the classmates who accepted the invitation. Staff screens
 * (Registrar, Cashier, Admin) and the receipt use this, so each of them
 * shows the whole group, not only the host.
 */

export type GroupParticipant = {
  studentId: string;
  name: string;
  role: "Host" | "Member";
  college: string;
  program: string;
  yearSection: string;
};

export type GroupRequestRef = {
  /** The request_id the members are saved under. */
  requestId: string;
  hostId: string;
  /** request_method from the request ("WITH_OTHERS" is a group). */
  method?: unknown;
};

export const isGroupRequest = (method: unknown) =>
  String(method || "").toUpperCase() === "WITH_OTHERS";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function toParticipant(
  studentId: string,
  role: GroupParticipant["role"],
  account: AccountData | undefined
): GroupParticipant {
  const year = text(account?.yearLevel);
  const section = text(account?.section);
  return {
    studentId,
    name: accountDisplayName(account) || "Name not loaded",
    role,
    college: text(account?.college),
    program: text(account?.program),
    yearSection: [year, section && `Section ${section}`].filter(Boolean).join(" · "),
  };
}

/**
 * Participants of each group request among `requests`, keyed by
 * request ID (host first). Individual requests are left out, so
 * `result[id]` is undefined for them. Members are loaded once per
 * request; they can't change after a group request is submitted.
 */
export function useGroupParticipants(requests: GroupRequestRef[]) {
  const groups = requests.filter(
    (request) => request.requestId && isGroupRequest(request.method)
  );

  const membersByRequest = useDetailsFor(
    "group_request_members",
    "request_id",
    groups.map((request) => request.requestId)
  );

  const studentIds = groups.flatMap((request) => [
    request.hostId,
    ...(membersByRequest[request.requestId] ?? []).map((row) => row.student_id),
  ]);
  const { accounts } = useStudentAccounts(studentIds);

  const groupsKey = groups.map((request) => `${request.requestId}:${request.hostId}`).join("|");

  return useMemo(() => {
    const result: Record<string, GroupParticipant[]> = {};
    groupsKey.split("|").filter(Boolean).forEach((entry) => {
      const [requestId, hostId] = entry.split(":");
      const rows = membersByRequest[requestId];
      if (!rows) return; // still loading

      const hostKey = studentKey(hostId);
      const memberIds = [
        ...new Set(
          rows
            .filter((row) => String(row.invitation_status || "").toUpperCase() === "ACCEPTED")
            .map((row) => studentKey(row.student_id))
            .filter((id) => id && id !== hostKey)
        ),
      ];

      result[requestId] = [
        toParticipant(String(hostId || ""), "Host", accounts.get(hostKey)),
        ...memberIds.map((id) => toParticipant(id, "Member", accounts.get(id))),
      ];
    });
    return result;
  }, [groupsKey, membersByRequest, accounts]);
}

/** "Juan Dela Cruz + 3 others" style summary for table rows. */
export function GroupBadge({ participants }: { participants?: GroupParticipant[] }) {
  if (!participants) return null;
  const others = participants.length - 1;
  return (
    <span
      className="gp-badge"
      title={participants.map((person) => `${person.name} (${person.studentId})`).join("\n")}
    >
      Group · {participants.length} {participants.length === 1 ? "student" : "students"}
      {others > 0 && <span className="gp-badge__more"> (host + {others})</span>}
    </span>
  );
}

/** The full list: name, student ID, role, college and program of each. */
export function GroupParticipantList({
  participants,
  compact = false,
}: {
  participants?: GroupParticipant[];
  compact?: boolean;
}) {
  if (!participants) {
    return <p className="gp-muted">Loading group members…</p>;
  }

  return (
    <ol className={`gp-list${compact ? " gp-list--compact" : ""}`}>
      {participants.map((person) => (
        <li key={`${person.role}-${person.studentId}`} className="gp-person">
          <span className={`gp-role gp-role--${person.role.toLowerCase()}`}>
            {person.role}
          </span>
          <span className="gp-person__main">
            <strong>{person.name}</strong>
            <small>{person.studentId || "No student ID"}</small>
          </span>
          {!compact && (person.program || person.college || person.yearSection) && (
            <span className="gp-person__extra">
              {[person.program, person.yearSection, person.college].filter(Boolean).join(" · ")}
            </span>
          )}
        </li>
      ))}
      {participants.length === 1 && (
        <li className="gp-muted">No classmates accepted the invitation.</li>
      )}
    </ol>
  );
}
