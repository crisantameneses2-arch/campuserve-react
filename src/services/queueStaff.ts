import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  where,
  type DocumentData,
} from "firebase/firestore";

import { db } from "../../firebase";
import type { QueueOffice, QueueOfficeStatus } from "../constants/queue";
import { notifyOnce, studentAudience } from "./notifications";
import { todayKey, type QueueTicket } from "./queue";
import { canPickUpDocument, isGroupDocumentRequest } from "../utils/documentPickup";
import { millis } from "../utils/format";

/*
 * SMART QUEUING (Registrar side)
 *
 * Works on the same two collections as the student side (see queue.ts):
 * queue_offices/{office} and queue_tickets/{id}. Every change that touches
 * both runs in one transaction so the public line and the tickets agree.
 */

export type StaffActor = { id: string; name: string };

/** Today's tickets for one office, oldest first. Staff only. */
export function subscribeToTodayTickets(
  office: QueueOffice,
  callback: (tickets: QueueTicket[]) => void,
  onError?: (error: Error) => void
): () => void {
  return onSnapshot(
    query(
      collection(db, "queue_tickets"),
      where("office", "==", office),
      where("queue_date", "==", todayKey())
    ),
    (snapshot) => {
      const tickets = snapshot.docs
        .map((item) => ({ id: item.id, ...item.data() }) as QueueTicket)
        .sort((a, b) => Number(a.sequence || 0) - Number(b.sequence || 0));
      callback(tickets);
    },
    (error) => onError?.(error)
  );
}

/** Reads the office document and treats yesterday's line as empty. */
function readOffice(data: DocumentData | undefined) {
  const office = data || {};
  const isToday = office.queue_date === todayKey();
  const list = (value: unknown) =>
    isToday && Array.isArray(value) ? value.map(String) : [];

  return {
    isToday,
    waiting: list(office.waiting),
    priority: list(office.priority),
    nowServingTicketId: isToday ? (office.now_serving_ticket_id as string) || null : null,
    servedCount: isToday ? Number(office.served_count || 0) : 0,
    avgMinutes: Number(office.avg_service_minutes || 0),
  };
}

function ticketRef(id: string) {
  return doc(db, "queue_tickets", id);
}

function officeRef(office: QueueOffice) {
  return doc(db, "queue_offices", office);
}

/* =========================================
   OFFICE STATUS
========================================= */

export async function setQueueOfficeStatus(
  office: QueueOffice,
  status: QueueOfficeStatus,
  actor: StaffActor
) {
  await runTransaction(db, async (transaction) => {
    transaction.set(
      officeRef(office),
      {
        office,
        status,
        status_updated_by: actor.id,
        status_updated_by_name: actor.name,
        updated_at: serverTimestamp(),
      },
      { merge: true }
    );
  });
}

/* =========================================
   CALL NEXT
========================================= */

/**
 * Calls the first number in line. `tickets` is the live list from
 * subscribeToTodayTickets; the transaction checks it again.
 */
export async function callNextTicket(
  office: QueueOffice,
  tickets: QueueTicket[],
  actor: StaffActor
): Promise<QueueTicket> {
  const called = await runTransaction(db, async (transaction) => {
    const officeSnapshot = await transaction.get(officeRef(office));
    const state = readOffice(officeSnapshot.data());

    if (state.nowServingTicketId) {
      const current = await transaction.get(ticketRef(state.nowServingTicketId));
      const status = current.data()?.status;
      if (status === "CALLED" || status === "SERVING") {
        throw new Error(
          `Release or skip ${current.data()?.queue_number} before calling the next number.`
        );
      }
    }

    const nextNumber = state.waiting[0];
    if (!nextNumber) throw new Error("No one is waiting in line.");

    const next = tickets.find((ticket) => ticket.queue_number === nextNumber);
    if (!next) throw new Error("The line just changed. Please try again.");

    const nextSnapshot = await transaction.get(ticketRef(next.id));
    if (nextSnapshot.data()?.status !== "WAITING") {
      throw new Error("The line just changed. Please try again.");
    }

    transaction.set(
      officeRef(office),
      {
        waiting: state.waiting.slice(1),
        priority: state.priority.filter((number) => number !== nextNumber),
        now_serving: nextNumber,
        now_serving_ticket_id: next.id,
        updated_at: serverTimestamp(),
      },
      { merge: true }
    );

    const callCount = Number(nextSnapshot.data()?.call_count || 0) + 1;

    transaction.update(ticketRef(next.id), {
      status: "CALLED",
      called_at: serverTimestamp(),
      called_by: actor.id,
      called_by_name: actor.name,
      call_count: callCount,
      updated_at: serverTimestamp(),
    });

    return { ...next, status: "CALLED" as const, call_count: callCount };
  });

  // Tell the student it's their turn, and warn the next people in line.
  const line = tickets.filter((ticket) => ticket.status === "WAITING" && ticket.id !== called.id);
  const order = (await readWaitingOrder(office)) || [];
  const byNumber = new Map(line.map((ticket) => [ticket.queue_number, ticket]));
  const upNext = order.map((number) => byNumber.get(number)).filter(Boolean) as QueueTicket[];

  void notifyOnce(`queue-${called.id}-${called.queue_number}-called-${called.call_count}`, {
    audience: studentAudience(called.student_id),
    type: "REMINDER",
    title: "It's your turn!",
    message: `Queue number ${called.queue_number}: please go to the Registrar's window now and show your claim code.`,
    kind: "DOCUMENT",
    relatedId: called.request_ids?.[0] || null,
  });

  if (upNext[0]) {
    void notifyOnce(`queue-${upNext[0].id}-next-${upNext[0].queue_number}`, {
      audience: studentAudience(upNext[0].student_id),
      type: "REMINDER",
      title: "You're next in line",
      message: `Queue number ${upNext[0].queue_number}: you're next at the Registrar's window. Please stay nearby.`,
      kind: "DOCUMENT",
      relatedId: upNext[0].request_ids?.[0] || null,
    });
  }

  if (upNext[1]) {
    void notifyOnce(`queue-${upNext[1].id}-near-${upNext[1].queue_number}`, {
      audience: studentAudience(upNext[1].student_id),
      type: "REMINDER",
      title: "Almost your turn",
      message: `Queue number ${upNext[1].queue_number}: 1 person is ahead of you. Please head back to the Registrar's office.`,
      kind: "DOCUMENT",
      relatedId: upNext[1].request_ids?.[0] || null,
    });
  }

  return called;
}

async function readWaitingOrder(office: QueueOffice): Promise<string[] | null> {
  try {
    const snapshot = await getDoc(officeRef(office));
    return readOffice(snapshot.data()).waiting;
  } catch {
    return null;
  }
}

/** Calls the current number again (the student gets another notice). */
export async function recallTicket(ticket: QueueTicket, actor: StaffActor) {
  const callCount = await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ticketRef(ticket.id));
    if (snapshot.data()?.status !== "CALLED") {
      throw new Error("Only a called number can be called again.");
    }
    const count = Number(snapshot.data()?.call_count || 0) + 1;
    transaction.update(ticketRef(ticket.id), {
      call_count: count,
      called_at: serverTimestamp(),
      called_by: actor.id,
      called_by_name: actor.name,
      updated_at: serverTimestamp(),
    });
    return count;
  });

  void notifyOnce(`queue-${ticket.id}-${ticket.queue_number}-called-${callCount}`, {
    audience: studentAudience(ticket.student_id),
    type: "REMINDER",
    title: "Calling your number again",
    message: `Queue number ${ticket.queue_number}: please go to the Registrar's window now.`,
    kind: "DOCUMENT",
    relatedId: ticket.request_ids?.[0] || null,
  });
}

/* =========================================
   AT THE WINDOW
========================================= */

/** The claim code matched: the student is being served. */
export async function startServingTicket(ticket: QueueTicket, actor: StaffActor) {
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ticketRef(ticket.id));
    if (snapshot.data()?.status !== "CALLED") return;
    transaction.update(ticketRef(ticket.id), {
      status: "SERVING",
      serving_started_at: serverTimestamp(),
      served_by: actor.id,
      served_by_name: actor.name,
      updated_at: serverTimestamp(),
    });
  });
}

/** The student didn't come to the window. */
export async function skipTicket(office: QueueOffice, ticket: QueueTicket, actor: StaffActor) {
  await runTransaction(db, async (transaction) => {
    const officeSnapshot = await transaction.get(officeRef(office));
    const snapshot = await transaction.get(ticketRef(ticket.id));
    const state = readOffice(officeSnapshot.data());
    const status = snapshot.data()?.status;

    if (status !== "CALLED" && status !== "SERVING") {
      throw new Error("Only the number at the window can be skipped.");
    }

    if (state.nowServingTicketId === ticket.id) {
      transaction.set(
        officeRef(office),
        { now_serving: null, now_serving_ticket_id: null, updated_at: serverTimestamp() },
        { merge: true }
      );
    }

    transaction.update(ticketRef(ticket.id), {
      status: "SKIPPED",
      skipped_at: serverTimestamp(),
      skipped_by: actor.id,
      skipped_by_name: actor.name,
      updated_at: serverTimestamp(),
    });
  });

  void notifyOnce(`queue-${ticket.id}-${ticket.queue_number}-skipped-${ticket.call_count || 1}`, {
    audience: studentAudience(ticket.student_id),
    type: "REMINDER",
    title: "Your queue number was skipped",
    message: `Queue number ${ticket.queue_number} was skipped because you weren't at the window. Scan the QR code at the Registrar's office again to get a new number.`,
    kind: "DOCUMENT",
    relatedId: ticket.request_ids?.[0] || null,
  });
}

/** Puts a skipped student back at the end of the line, keeping their number. */
export async function returnTicketToLine(office: QueueOffice, ticket: QueueTicket) {
  await runTransaction(db, async (transaction) => {
    const officeSnapshot = await transaction.get(officeRef(office));
    const snapshot = await transaction.get(ticketRef(ticket.id));
    const state = readOffice(officeSnapshot.data());

    if (snapshot.data()?.status !== "SKIPPED") {
      throw new Error("Only a skipped number can go back in line.");
    }

    transaction.set(
      officeRef(office),
      {
        queue_date: todayKey(),
        waiting: [...state.waiting.filter((number) => number !== ticket.queue_number), ticket.queue_number],
        updated_at: serverTimestamp(),
      },
      { merge: true }
    );

    transaction.update(ticketRef(ticket.id), {
      status: "WAITING",
      returned_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  });
}

/**
 * Priority lane (PWD, senior citizen, pregnant). A priority number moves
 * ahead of everyone who isn't priority, behind earlier priority numbers.
 */
export async function setTicketPriority(
  office: QueueOffice,
  ticket: QueueTicket,
  priority: boolean
) {
  await runTransaction(db, async (transaction) => {
    const officeSnapshot = await transaction.get(officeRef(office));
    const state = readOffice(officeSnapshot.data());
    const number = ticket.queue_number;

    let waiting = state.waiting;
    let priorityList = state.priority.filter((item) => item !== number);

    if (priority && waiting.includes(number)) {
      const rest = waiting.filter((item) => item !== number);
      const priorityAhead = rest.filter((item) => priorityList.includes(item)).length;
      // Priority numbers sit at the front of `waiting`, in the order marked.
      waiting = [...rest.slice(0, priorityAhead), number, ...rest.slice(priorityAhead)];
      priorityList = [...priorityList, number];
    }

    transaction.set(
      officeRef(office),
      { waiting, priority: priorityList, updated_at: serverTimestamp() },
      { merge: true }
    );

    transaction.update(ticketRef(ticket.id), {
      priority,
      updated_at: serverTimestamp(),
    });
  });
}

/* =========================================
   RELEASE
========================================= */

/**
 * Releases every document on the ticket that is still READY_FOR_PICKUP,
 * marks them COMPLETED and finishes the ticket.
 */
export async function releaseTicket(
  office: QueueOffice,
  ticket: QueueTicket,
  actor: StaffActor
): Promise<string[]> {
  const released = await runTransaction(db, async (transaction) => {
    const officeSnapshot = await transaction.get(officeRef(office));
    const current = (await transaction.get(ticketRef(ticket.id))).data() as QueueTicket | undefined;
    if (!current || (current.status !== "CALLED" && current.status !== "SERVING")) {
      throw new Error("Only the number at the window can be released.");
    }
    const requestSnapshots = await Promise.all(current.request_ids.map((id) =>
      transaction.get(doc(db, "document_requests", id))
    ));

    const ready = requestSnapshots.filter((item) => {
      const request = item.data();
      if (!request || String(request.status || "").toUpperCase() !== "READY_FOR_PICKUP") return false;
      // Before pickup assignments existed, accepted members could already be in line.
      const legacyGroup = isGroupDocumentRequest(request) && !request.pickup_student_id;
      return current.claim_codes.includes(String(request.claim_code)) &&
        (legacyGroup || canPickUpDocument(request, current.student_id));
    });

    if (ready.length === 0) {
      throw new Error("None of this student's documents are ready for pickup.");
    }

    ready.forEach((item) => {
      transaction.update(item.ref, {
        status: "COMPLETED",
        released_at: serverTimestamp(),
        released_by: actor.id,
        released_by_name: actor.name,
        queue_number: current.queue_number,
        updated_at: serverTimestamp(),
      });
    });

    // Average serving time feeds the students' wait estimate.
    const state = readOffice(officeSnapshot.data());
    const startedMs = millis(current.called_at);
    const minutes = startedMs ? Math.max(1, Math.min(60, (Date.now() - startedMs) / 60000)) : null;
    const servedCount = state.servedCount + 1;
    const avg =
      minutes === null
        ? state.avgMinutes || null
        : state.avgMinutes
          ? (state.avgMinutes * state.servedCount + minutes) / servedCount
          : minutes;

    transaction.set(
      officeRef(office),
      {
        served_count: servedCount,
        ...(avg ? { avg_service_minutes: Math.round(avg * 10) / 10 } : {}),
        ...(state.nowServingTicketId === ticket.id
          ? { now_serving: null, now_serving_ticket_id: null }
          : {}),
        updated_at: serverTimestamp(),
      },
      { merge: true }
    );

    transaction.update(ticketRef(ticket.id), {
      status: "DONE",
      done_at: serverTimestamp(),
      released_by: actor.id,
      released_by_name: actor.name,
      updated_at: serverTimestamp(),
    });

    return ready.map((item) => String(item.data()?.request_id || item.id));
  });

  void notifyOnce(`queue-${ticket.id}-${ticket.queue_number}-done`, {
    audience: studentAudience(ticket.student_id),
    type: "STATUS",
    title: "Documents released",
    message: `Your document request${released.length > 1 ? "s" : ""} ${released.join(", ")} ${released.length > 1 ? "were" : "was"} released and marked completed. Thank you!`,
    kind: "DOCUMENT",
    relatedId: released[0] || null,
  });

  return released;
}

/* =========================================
   QR POSTER (Head of the Registrar)
========================================= */

function newToken() {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(36).padStart(2, "0"))
    .join("")
    .slice(0, 12);
}

/**
 * Makes a new poster key. Posters printed before this, and photos of them,
 * stop working right away.
 */
export async function renewQueueQr(office: QueueOffice, actor: StaffActor): Promise<string> {
  const token = newToken();

  await runTransaction(db, async (transaction) => {
    transaction.set(
      officeRef(office),
      {
        office,
        qr_token: token,
        qr_generated_at: serverTimestamp(),
        qr_generated_by: actor.id,
        qr_generated_by_name: actor.name,
        updated_at: serverTimestamp(),
      },
      { merge: true }
    );
  });

  return token;
}
