import {
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type DocumentData,
} from "firebase/firestore";

import { db } from "../../firebase";
import {
  ACTIVE_QUEUE_STATUSES,
  ENFORCE_QUEUE_SCHEDULE,
  QUEUE_OFFICES,
  type QueueOffice,
  type QueueOfficeStatus,
  type QueueTicketStatus,
} from "../constants/queue";
import { startMinutes } from "./scheduling";
import { canPickUpDocument } from "../utils/documentPickup";

/*
 * SMART QUEUING (student side)
 *
 * Two collections:
 *
 * queue_offices/{office}   e.g. queue_offices/REGISTRAR
 *   The line as everyone may see it: numbers only, never names.
 *   { office, status, queue_date, last_number, now_serving, waiting: string[] }
 *
 * queue_tickets/{office}_{date}_{student_id}
 *   One ticket per student per office per day. Covers every document the
 *   student is claiming that day, so they get one number for all of them.
 *   Only the student and staff should be able to read it (Firestore rules).
 *
 * The Registrar side (not built yet) will call numbers: set now_serving,
 * remove numbers from `waiting`, and change ticket status to CALLED,
 * SERVING, SKIPPED or DONE.
 */

export type QueueTicket = {
  id: string;
  office: QueueOffice;
  queue_date: string;
  queue_number: string;
  sequence: number;
  priority: boolean;
  status: QueueTicketStatus;
  student_id: string;
  student_name: string;
  request_ids: string[];
  claim_codes: string[];
  checked_in_at?: unknown;
  called_at?: unknown;
  call_count?: number;
  called_by_name?: string;
  rejoin_count?: number;
  updated_at?: unknown;
};

export type QueueOfficeState = {
  office: QueueOffice;
  status: QueueOfficeStatus;
  queue_date: string;
  last_number: number;
  now_serving: string | null;
  waiting: string[];
  avg_service_minutes?: number;
  // Staff side
  now_serving_ticket_id: string | null;
  priority: string[];
  served_count: number;
  qr_token: string;
  qr_generated_at?: unknown;
  qr_generated_by_name?: string;
};

/** Today as YYYY-MM-DD on this device, the same format as `requested_date`. */
export function todayKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** The current claiming period, matching the Registrar's AM/PM schedules. */
export function currentPeriod(date = new Date()): "AM" | "PM" {
  return date.getHours() < 12 ? "AM" : "PM";
}

/** "AM", "PM", or an older time slot such as "1:00 PM - 3:00 PM". */
export function periodOf(requestedTime: string): "AM" | "PM" | null {
  const value = requestedTime.trim().toUpperCase();
  if (value === "AM" || value === "PM") return value;
  if (!/\d{1,2}:\d{2}/.test(value)) return null;
  return startMinutes(value) < 12 * 60 ? "AM" : "PM";
}

/** Use the live site for QR posters printed from local development. */
export const QUEUE_PUBLIC_URL: string =
  import.meta.env.VITE_PUBLIC_APP_URL ??
  (import.meta.env.DEV ? "https://campuserve-react.vercel.app" : window.location.origin);

/** The link inside the printed QR poster. */
export function queueCheckInUrl(office: QueueOffice, key: string, origin = window.location.origin) {
  return `${origin}/student/queue?checkin=${office}&key=${encodeURIComponent(key)}`;
}

/**
 * Reads a scanned QR code. The printed poster holds a link like
 * https://campuserve-react.vercel.app/student/queue?checkin=REGISTRAR&key=ab12cd
 * (any host works, so localhost testing does too). Returns null for
 * anything else.
 */
export function officeFromQueueQr(text: string): { office: string; key: string } | null {
  try {
    const url = new URL(text.trim());
    if (!url.pathname.replace(/\/+$/, "").endsWith("/student/queue")) return null;
    const office = (url.searchParams.get("checkin") || "").trim().toUpperCase();
    if (!office) return null;
    return { office, key: (url.searchParams.get("key") || "").trim() };
  } catch {
    return null;
  }
}

export function queueTicketId(office: QueueOffice, studentId: string, date = todayKey()) {
  return `${office}_${date}_${studentId}`;
}

function formatQueueNumber(office: QueueOffice, sequence: number) {
  return `${QUEUE_OFFICES[office].prefix}-${String(sequence).padStart(3, "0")}`;
}

/**
 * Why a ready request can or can't be claimed in the queue right now.
 * Returns null when it can.
 */
export function checkInBlocker(
  request: Record<string, unknown>,
  now = new Date()
): string | null {
  if (String(request.status || "").toUpperCase() !== "READY_FOR_PICKUP") {
    return "This document isn't ready for claiming yet.";
  }

  if (!request.claim_code) {
    return "This document has no claim code yet.";
  }

  if (!ENFORCE_QUEUE_SCHEDULE) return null;

  const date = String(request.requested_date || "");
  if (!date) return "The Registrar hasn't set your claiming schedule yet.";
  if (date !== todayKey(now)) return "Your claiming schedule is on another day.";

  const period = periodOf(String(request.requested_time || ""));
  if (period && period !== currentPeriod(now)) {
    return period === "AM"
      ? "Your claiming schedule is in the morning (AM)."
      : "Your claiming schedule is in the afternoon (PM).";
  }

  return null;
}

/**
 * The one reason to show when none of several ready requests can be claimed
 * right now. A request scheduled for today explains things best (e.g. "it's
 * in the afternoon"), so it wins over one scheduled for another day, which
 * would wrongly tell the student their schedule isn't today.
 * Returns null when at least one request can be claimed.
 */
export function bestCheckInBlocker(
  requests: Record<string, unknown>[],
  now = new Date()
): string | null {
  if (requests.length === 0) return null;

  const blockers = requests.map((request) => checkInBlocker(request, now));
  if (blockers.some((blocker) => blocker === null)) return null;

  const today = todayKey(now);
  const todayIndex = requests.findIndex(
    (request) => String(request.requested_date || "") === today
  );

  return blockers[todayIndex >= 0 ? todayIndex : 0];
}

/* =========================================
   LIVE DATA
========================================= */

export function subscribeToQueueOffice(
  office: QueueOffice,
  callback: (state: QueueOfficeState) => void,
  onError?: (error: Error) => void
): () => void {
  return onSnapshot(
    doc(db, "queue_offices", office),
    (snapshot) => {
      const data: DocumentData = snapshot.data() || {};
      const today = todayKey();
      // Yesterday's line doesn't count; a missing office is open and empty.
      const isToday = data.queue_date === today;

      callback({
        office,
        status: (data.status as QueueOfficeStatus) || "OPEN",
        queue_date: today,
        last_number: isToday ? Number(data.last_number || 0) : 0,
        now_serving: isToday ? (data.now_serving as string) || null : null,
        waiting: isToday && Array.isArray(data.waiting) ? data.waiting.map(String) : [],
        avg_service_minutes: Number(data.avg_service_minutes || 0) || undefined,
        now_serving_ticket_id: isToday ? (data.now_serving_ticket_id as string) || null : null,
        priority: isToday && Array.isArray(data.priority) ? data.priority.map(String) : [],
        served_count: isToday ? Number(data.served_count || 0) : 0,
        qr_token: String(data.qr_token || ""),
        qr_generated_at: data.qr_generated_at,
        qr_generated_by_name: data.qr_generated_by_name ? String(data.qr_generated_by_name) : undefined,
      });
    },
    (error) => onError?.(error)
  );
}

export function subscribeToMyQueueTicket(
  office: QueueOffice,
  studentId: string,
  callback: (ticket: QueueTicket | null) => void,
  onError?: (error: Error) => void
): () => void {
  return onSnapshot(
    doc(db, "queue_tickets", queueTicketId(office, studentId)),
    (snapshot) => {
      callback(
        snapshot.exists()
          ? ({ id: snapshot.id, ...snapshot.data() } as QueueTicket)
          : null
      );
    },
    (error) => onError?.(error)
  );
}

/* =========================================
   CHECK IN (from the printed QR code)
========================================= */

export type CheckInResult = {
  ticket_number: string;
  alreadyInLine: boolean;
};

/**
 * Puts the student in line. Called after they scan the office QR code.
 * `requestIds` are the student's ready requests (own and group); each is
 * checked again here, so a stale screen can't queue a request that isn't
 * claimable today.
 */
export async function checkInToQueue({
  office,
  studentId,
  studentName,
  requestIds,
  qrKey,
}: {
  office: QueueOffice;
  studentId: string;
  studentName: string;
  requestIds: string[];
  /** The `key` in the scanned QR link. */
  qrKey: string;
}): Promise<CheckInResult> {
  if (!studentId) throw new Error("We couldn't find your student ID.");
  if (requestIds.length === 0) {
    throw new Error("You have no documents to claim today.");
  }

  const today = todayKey();
  const officeRef = doc(db, "queue_offices", office);
  const ticketRef = doc(db, "queue_tickets", queueTicketId(office, studentId, today));

  return runTransaction(db, async (transaction) => {
    // ---- reads ----
    const officeSnapshot = await transaction.get(officeRef);
    const ticketSnapshot = await transaction.get(ticketRef);
    const requestSnapshots = await Promise.all(
      requestIds.map((id) => transaction.get(doc(db, "document_requests", id)))
    );

    // ---- checks ----
    const claimable = requestSnapshots
      .filter((snapshot) => snapshot.exists())
      .map((snapshot) => ({ id: snapshot.id, data: snapshot.data() }))
      .filter((request) => canPickUpDocument(request.data, studentId) && !checkInBlocker(request.data));

    if (claimable.length === 0) {
      const pickable = requestSnapshots
        .filter((snapshot) => snapshot.exists() && canPickUpDocument(snapshot.data(), studentId))
        .map((snapshot) => snapshot.data() || {});
      throw new Error(
        bestCheckInBlocker(pickable) || "You have no documents to claim today."
      );
    }

    const officeData: DocumentData = officeSnapshot.data() || {};
    const isToday = officeData.queue_date === today;
    const status = (officeData.status as QueueOfficeStatus) || "OPEN";

    if (status === "CLOSED") {
      throw new Error("The office queue is closed right now.");
    }

    // Once the Head of the Registrar prints a poster, only its key works.
    // Renewing the poster makes old prints and photos stop working.
    if (officeData.qr_token && officeData.qr_token !== qrKey) {
      throw new Error("This QR code is no longer valid. Scan the new one posted at the office.");
    }

    const existing = ticketSnapshot.exists() ? ticketSnapshot.data() : null;

    // Already in line: scanning again keeps the same number.
    if (existing && ACTIVE_QUEUE_STATUSES.includes(existing.status)) {
      const newRequests = claimable.filter((request) => !existing.request_ids?.includes(request.id));
      if (newRequests.length > 0 && existing.status !== "SERVING") {
        transaction.update(ticketRef, {
          request_ids: [...(existing.request_ids || []), ...newRequests.map((request) => request.id)],
          claim_codes: [...(existing.claim_codes || []), ...newRequests.map((request) => String(request.data.claim_code))],
          updated_at: serverTimestamp(),
        });
      }
      return {
        ticket_number: String(existing.queue_number),
        alreadyInLine: true,
      };
    }

    // Served earlier today: a new number is fine for documents that became
    // ready since (released ones are COMPLETED, so they aren't claimable).
    const servedEarlier = existing?.status === "DONE";
    if (servedEarlier) {
      const claimedBefore = new Set<string>(
        Array.isArray(existing.request_ids) ? existing.request_ids.map(String) : []
      );
      if (claimable.every((request) => claimedBefore.has(request.id))) {
        throw new Error("You've already claimed your documents today.");
      }
    }

    // ---- new number (also after SKIPPED or LEFT, or a new visit after DONE) ----
    const lastNumber = isToday ? Number(officeData.last_number || 0) : 0;
    const waiting: string[] =
      isToday && Array.isArray(officeData.waiting) ? officeData.waiting.map(String) : [];
    const sequence = lastNumber + 1;
    const queueNumber = formatQueueNumber(office, sequence);

    transaction.set(
      officeRef,
      {
        office,
        status,
        queue_date: today,
        last_number: sequence,
        now_serving: isToday ? officeData.now_serving ?? null : null,
        waiting: [...waiting, queueNumber],
        // First check-in of the day starts a fresh line.
        ...(isToday
          ? {}
          : { now_serving_ticket_id: null, priority: [], served_count: 0 }),
        updated_at: serverTimestamp(),
      },
      { merge: true }
    );

    transaction.set(ticketRef, {
      office,
      queue_date: today,
      queue_number: queueNumber,
      sequence,
      priority: false,
      status: "WAITING",
      student_id: studentId,
      student_name: studentName,
      request_ids: claimable.map((request) => request.id),
      claim_codes: claimable.map((request) => String(request.data.claim_code)),
      checked_in_at: serverTimestamp(),
      updated_at: serverTimestamp(),
      // Kept so the Registrar can see a student rejoined (a new visit isn't a rejoin).
      rejoin_count: existing && !servedEarlier ? Number(existing.rejoin_count || 0) + 1 : 0,
    });

    return { ticket_number: queueNumber, alreadyInLine: false };
  });
}

/** The student gives up their place. */
export async function leaveQueue(office: QueueOffice, studentId: string) {
  const officeRef = doc(db, "queue_offices", office);
  const ticketRef = doc(db, "queue_tickets", queueTicketId(office, studentId));

  await runTransaction(db, async (transaction) => {
    const officeSnapshot = await transaction.get(officeRef);
    const ticketSnapshot = await transaction.get(ticketRef);

    if (!ticketSnapshot.exists()) return;
    const ticket = ticketSnapshot.data();
    if (ticket.status !== "WAITING") {
      throw new Error("You can only leave the line while you're waiting.");
    }

    const waiting: string[] = Array.isArray(officeSnapshot.data()?.waiting)
      ? officeSnapshot.data()!.waiting.map(String)
      : [];

    transaction.set(
      officeRef,
      {
        waiting: waiting.filter((number) => number !== ticket.queue_number),
        priority: (Array.isArray(officeSnapshot.data()?.priority) ? officeSnapshot.data()!.priority : [])
          .filter((number: unknown) => number !== ticket.queue_number),
        updated_at: serverTimestamp(),
      },
      { merge: true }
    );

    transaction.update(ticketRef, {
      status: "LEFT",
      left_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  });
}
