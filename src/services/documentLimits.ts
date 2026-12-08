import {
  collection,
  doc,
  getDoc,
  getDocsFromServer,
  query,
  where,
  type DocumentData,
} from "firebase/firestore";

import { db } from "../../firebase";
import {
  DOCUMENTS,
  getDocumentEntry,
  getDocumentLimits,
} from "../constants/documents";

/*
 * Per-document request limits.
 *
 * Each document has a cap per request and caps over the last 7 and 30
 * days (see DOCUMENTS in constants/documents.ts). This stops a student
 * from requesting large quantities on consecutive days while still
 * allowing normal requests for school, work and other purposes.
 *
 * Requests that were declined, cancelled or never submitted (DRAFT) do
 * not count. In a group request every member gets their own copies, so
 * each member's share (quantity / members) counts against their limits.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const NOT_COUNTED = new Set(["DRAFT", "DECLINED", "CANCELLED"]);

export interface RequestedDocument {
  /** Catalog id or stored document_type. */
  document_type: string;
  /** Copies for one student (per member in a group request). */
  quantity: number;
}

function toMillis(value: unknown): number | null {
  if (!value) return null;
  if (typeof value === "object" && value !== null && "toMillis" in value) {
    return (value as { toMillis: () => number }).toMillis();
  }
  const parsed = new Date(value as string).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

function catalogKey(documentType: string): string {
  return getDocumentEntry(documentType)?.id ?? "others";
}

function unitLabel(unit: "copy" | "set", count: number) {
  if (unit === "set") return count === 1 ? "set" : "sets";
  return count === 1 ? "copy" : "copies";
}

/** Checks one request against the per-request caps only. */
export function assertPerRequestLimits(items: RequestedDocument[]) {
  const totals = new Map<string, number>();
  items.forEach((item) => {
    const key = catalogKey(item.document_type);
    // "Others" entries are separate documents, so check each on its own.
    if (key === "others") {
      const limits = getDocumentLimits(key);
      if (item.quantity > limits.perRequest) {
        throw new Error(
          `You can request at most ${limits.perRequest} copies of a document in one request.`
        );
      }
      return;
    }
    totals.set(key, (totals.get(key) ?? 0) + item.quantity);
  });

  totals.forEach((quantity, key) => {
    const entry = DOCUMENTS.find((document) => document.id === key)!;
    const { perRequest, unit } = entry.limits;
    if (quantity > perRequest) {
      throw new Error(
        `${entry.name}: you can request at most ${perRequest} ${unitLabel(unit, perRequest)} in one request.`
      );
    }
  });
}

interface CountedRequest {
  request_id: string;
  request_method: string;
  time: number;
}

function toCounted(id: string, data: DocumentData, since: number): CountedRequest | null {
  const status = String(data.status ?? "").toUpperCase();
  if (NOT_COUNTED.has(status)) return null;
  const time =
    toMillis(data.submitted_at) ??
    toMillis(data.finalized_at) ??
    toMillis(data.created_at);
  if (time === null || time < since) return null;
  return { request_id: id, request_method: String(data.request_method ?? "OWN"), time };
}

/** The student's requests (own and accepted group ones) from the last 30 days. */
async function loadRecentRequests(studentId: string, since: number) {
  const requests = new Map<string, CountedRequest>();

  // Own requests and group memberships load at the same time.
  const [own, memberships] = await Promise.all([
    getDocsFromServer(
      query(collection(db, "document_requests"), where("student_id", "==", studentId))
    ),
    getDocsFromServer(
      query(collection(db, "group_request_members"), where("student_id", "==", studentId))
    ),
  ]);

  own.docs.forEach((snapshot) => {
    const counted = toCounted(snapshot.id, snapshot.data(), since);
    if (counted) requests.set(snapshot.id, counted);
  });

  const sharedIds = memberships.docs
    .filter((snapshot) => snapshot.data().invitation_status === "ACCEPTED")
    .map((snapshot) => String(snapshot.data().request_id ?? ""))
    .filter((id) => id && !requests.has(id));

  const shared = await Promise.all(
    [...new Set(sharedIds)].map((id) => getDoc(doc(db, "document_requests", id)))
  );
  shared.forEach((snapshot) => {
    if (!snapshot.exists()) return;
    const counted = toCounted(snapshot.id, snapshot.data(), since);
    if (counted) requests.set(snapshot.id, counted);
  });

  return [...requests.values()];
}

/** Firestore "in" queries take at most 30 values. */
function chunks<T>(values: T[], size = 30): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

async function memberCountOf(requestId: string): Promise<number> {
  const members = await getDocsFromServer(
    query(collection(db, "group_request_members"), where("request_id", "==", requestId))
  );
  const accepted = members.docs.filter(
    (snapshot) => snapshot.data().invitation_status === "ACCEPTED"
  ).length;
  return accepted + 1;
}

/** One document the student requested: which, how many, and when. */
type HistoryEntry = { key: string; share: number; time: number };

/** Everything this student requested in the last 30 days. */
async function loadHistory(studentId: string): Promise<HistoryEntry[]> {
  const requests = await loadRecentRequests(studentId, Date.now() - 30 * DAY_MS);
  if (requests.length === 0) return [];

  const byId = new Map(requests.map((request) => [request.request_id, request]));
  const divisors = new Map<string, number>();

  // Group sizes and document details load at the same time.
  const [, detailSnapshots] = await Promise.all([
    Promise.all(
      requests
        .filter((request) => request.request_method === "WITH_OTHERS")
        .map(async (request) => {
          divisors.set(request.request_id, await memberCountOf(request.request_id));
        })
    ),
    Promise.all(
      chunks([...byId.keys()]).map((ids) =>
        getDocsFromServer(
          query(collection(db, "document_request_details"), where("request_id", "in", ids))
        )
      )
    ),
  ]);

  const entries: HistoryEntry[] = [];
  detailSnapshots.forEach((details) => {
    details.docs.forEach((snapshot) => {
      const data = snapshot.data();
      const request = byId.get(String(data.request_id));
      if (!request) return;
      const key = catalogKey(String(data.document_type ?? ""));
      if (key === "others") return;
      const quantity = Number(data.quantity) || 0;
      const share = Math.ceil(quantity / (divisors.get(request.request_id) ?? 1));
      entries.push({ key, share, time: request.time });
    });
  });
  return entries;
}

/*
 * History is cached for a minute so it can be loaded in the background
 * while the student fills in the form (prefetchDocumentHistory); the
 * check on submit then needs no trip to the database. Call
 * forgetDocumentHistory after a submit so the next check is fresh.
 */
const HISTORY_CACHE_MS = 60_000;
const historyCache = new Map<string, { at: number; promise: Promise<HistoryEntry[]> }>();

function getHistory(studentId: string): Promise<HistoryEntry[]> {
  const cached = historyCache.get(studentId);
  if (cached && Date.now() - cached.at < HISTORY_CACHE_MS) return cached.promise;

  const promise = loadHistory(studentId);
  historyCache.set(studentId, { at: Date.now(), promise });
  // A failed load must not stay cached.
  promise.catch(() => historyCache.delete(studentId));
  return promise;
}

/** Starts loading a student's request history in the background. */
export function prefetchDocumentHistory(studentId: string) {
  if (!studentId) return;
  getHistory(studentId).catch(() => {
    // Ignored here; the check on submit loads it again and reports errors.
  });
}

/** Drops cached history, e.g. after the student submits a request. */
export function forgetDocumentHistory(...studentIds: string[]) {
  studentIds.forEach((studentId) => historyCache.delete(studentId));
}

/** Copies of each document requested in the last 7 and 30 days. */
function totalsFrom(entries: HistoryEntry[], now: number) {
  const since30 = now - 30 * DAY_MS;
  const since7 = now - 7 * DAY_MS;
  const totals = new Map<string, { last7: number; last30: number }>();
  entries.forEach((entry) => {
    if (entry.time < since30) return;
    const current = totals.get(entry.key) ?? { last7: 0, last30: 0 };
    current.last30 += entry.share;
    if (entry.time >= since7) current.last7 += entry.share;
    totals.set(entry.key, current);
  });
  return totals;
}

function isPermissionDenied(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "permission-denied"
  );
}

/**
 * Rejects the request if, for any student in it, a document would go
 * over its per-request, 7-day or 30-day limit.
 *
 * @param studentIds  The requester first, then any group members.
 * @param items       Copies per student of each document.
 */
export async function assertDocumentLimits(
  studentIds: string[],
  items: RequestedDocument[]
) {
  assertPerRequestLimits(items);

  const requested = new Map<string, number>();
  items.forEach((item) => {
    const key = catalogKey(item.document_type);
    if (key === "others") return;
    requested.set(key, (requested.get(key) ?? 0) + item.quantity);
  });
  if (requested.size === 0) return;

  const now = Date.now();
  const [requesterId] = studentIds;

  const students = [...new Set(studentIds)];

  // Every member's history loads at the same time.
  const histories = await Promise.all(
    students.map((studentId) =>
      getHistory(studentId).catch((error: unknown) => {
        // A student may not be allowed to read another member's
        // history; the requester's own history is always checked.
        if (studentId !== requesterId && isPermissionDenied(error)) {
          console.warn(`Could not check request limits for ${studentId}.`, error);
          return null;
        }
        throw error;
      })
    )
  );

  for (const [index, studentId] of students.entries()) {
    const history = histories[index];
    if (!history) continue;
    const totals = totalsFrom(history, now);

    const who = studentId === requesterId ? "You have" : `Student ${studentId} has`;

    requested.forEach((quantity, key) => {
      const entry = DOCUMENTS.find((document) => document.id === key)!;
      const { per7Days, per30Days, unit } = entry.limits;
      const past = totals.get(key) ?? { last7: 0, last30: 0 };

      const windows: [number | null, number, string][] = [
        [per7Days, past.last7, "7 days"],
        [per30Days, past.last30, "30 days"],
      ];
      for (const [limit, used, label] of windows) {
        if (limit === null || used + quantity <= limit) continue;
        const left = Math.max(0, limit - used);
        throw new Error(
          `${entry.name}: the limit is ${limit} ${unitLabel(unit, limit)} every ${label}. ` +
            `${who} already requested ${used} in the last ${label}, so ` +
            (left === 0
              ? "no more can be requested right now."
              : `at most ${left} more can be requested right now.`)
        );
      }
    });
  }
}
