import { useEffect, useMemo, useState } from "react";
import { collection, getDocs, query, where } from "firebase/firestore";

import { db } from "../../firebase";

/*
 * Student account lookups for staff screens.
 *
 * Staff lists only need the accounts of the students they show, so
 * instead of downloading (and live-syncing) the whole accounts
 * collection, each screen asks for just those student IDs. Results are
 * cached for the session and shared by every screen, so a student is
 * looked up at most once.
 */

export type AccountData = Record<string, unknown>;

/** Cache keyed by upper-case student ID; null = no account found. */
const cache = new Map<string, AccountData | null>();
const inFlight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

export const studentKey = (value: unknown) =>
  String(value ?? "").trim().toUpperCase();

function notify() {
  listeners.forEach((listener) => listener());
}

/** Loads the accounts for these student IDs that aren't cached yet. */
export function loadStudentAccounts(ids: unknown[]): Promise<void> {
  const missing = [
    ...new Set(
      ids
        .map((id) => String(id ?? "").trim())
        .filter((id) => id && !cache.has(studentKey(id)) && !inFlight.has(studentKey(id)))
    ),
  ];
  const waiting = ids
    .map((id) => inFlight.get(studentKey(id)))
    .filter((promise): promise is Promise<void> => Boolean(promise));

  if (missing.length === 0) return Promise.all(waiting).then(() => undefined);

  // Stored IDs may differ in letter case, so ask for both spellings.
  const lookups = [...new Set(missing.flatMap((id) => [id, id.toUpperCase()]))];
  const batches: string[][] = [];
  for (let index = 0; index < lookups.length; index += 30) {
    batches.push(lookups.slice(index, index + 30));
  }

  const load = Promise.all(
    batches.map((batch) =>
      getDocs(query(collection(db, "accounts"), where("student_id", "in", batch)))
    )
  )
    .then((snapshots) => {
      snapshots.forEach((snapshot) =>
        snapshot.docs.forEach((accountDoc) => {
          const data = accountDoc.data();
          const key = studentKey(data.student_id);
          if (key) cache.set(key, data);
        })
      );
      // Remember IDs with no account so they aren't asked for again.
      missing.forEach((id) => {
        if (!cache.has(studentKey(id))) cache.set(studentKey(id), null);
      });
    })
    .catch((error) => {
      console.warn("Could not load student accounts:", error);
      throw error;
    })
    .finally(() => {
      missing.forEach((id) => inFlight.delete(studentKey(id)));
      notify();
    });

  missing.forEach((id) => inFlight.set(studentKey(id), load));
  return Promise.all([load, ...waiting]).then(() => undefined);
}

/** A student's display name from their account ("First Last"). */
export function accountDisplayName(data: AccountData | null | undefined): string {
  if (!data) return "";
  const full = [data.firstName, data.lastName]
    .filter((part) => typeof part === "string" && part)
    .join(" ")
    .trim();
  return full || String(data.name || "").trim();
}

/**
 * The accounts of the given students, keyed by upper-case student ID.
 * Loads missing ones in the background and re-renders when they arrive.
 * `error` is true if the last lookup failed; `ready` is true once every
 * given student has been looked up (found or not).
 */
export function useStudentAccounts(ids: unknown[]) {
  const [version, setVersion] = useState(0);
  const [error, setError] = useState(false);

  useEffect(() => {
    const listener = () => setVersion((value) => value + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  // A stable key so the effect only runs when the set of IDs changes.
  const idsKey = [...new Set(ids.map(studentKey).filter(Boolean))].sort().join("|");

  useEffect(() => {
    if (!idsKey) return;
    loadStudentAccounts(idsKey.split("|"))
      .then(() => setError(false))
      .catch(() => setError(true));
  }, [idsKey]);

  const { accounts, ready } = useMemo(() => {
    const result = new Map<string, AccountData>();
    const keys = idsKey ? idsKey.split("|") : [];
    keys.forEach((key) => {
      const data = cache.get(key);
      if (data) result.set(key, data);
    });
    return { accounts: result, ready: keys.every((key) => cache.has(key)) };
    // version changes whenever the cache fills in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey, version]);

  return { accounts, error, ready };
}

/** An already-loaded account, or undefined if it isn't loaded (yet). */
export function getCachedAccount(id: unknown): AccountData | undefined {
  return cache.get(studentKey(id)) ?? undefined;
}
