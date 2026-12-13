/* eslint-disable @typescript-eslint/no-explicit-any -- demo stand-in for loosely typed Firestore data */
/*
 * DEMO MODE ONLY — a stand-in for "firebase/firestore" that keeps every
 * collection in the browser's localStorage instead of Firestore.
 *
 * `npm run demo` points the "firebase/firestore" import at this file
 * (see vite.config.ts), so the rest of the app runs unchanged. Normal
 * `npm run dev` / `npm run build` never load it.
 *
 * Tabs of the same browser share the data: a write in one tab shows up
 * live in the others. Only the parts of the Firestore API this app uses
 * are implemented.
 */

import { DEMO_SEED } from "./seed";

type Data = Record<string, any>;
type Store = Record<string, Record<string, Data>>;

// Bump when the sample data in seed.ts changes: browsers holding an older
// copy then start over with the new sample data automatically.
const STORAGE_KEY = "campuserve-demo-db-v4"; // v4: one shared inventory stock pool

/* ---------------- Timestamp + special values ---------------- */

export class Timestamp {
  constructor(public seconds: number, public nanoseconds: number) {}
  static fromMillis(ms: number) {
    return new Timestamp(Math.floor(ms / 1000), Math.round((ms % 1000) * 1e6));
  }
  static fromDate(date: Date) {
    return Timestamp.fromMillis(date.getTime());
  }
  static now() {
    return Timestamp.fromMillis(Date.now());
  }
  toMillis() {
    return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6);
  }
  toDate() {
    return new Date(this.toMillis());
  }
  isEqual(other: Timestamp) {
    return other instanceof Timestamp && other.toMillis() === this.toMillis();
  }
  valueOf() {
    return String(this.toMillis()).padStart(15, "0");
  }
  toJSON() {
    return { __ts: this.toMillis() };
  }
}

class Sentinel {
  constructor(public kind: string, public value?: any) {}
}
export const serverTimestamp = () => new Sentinel("serverTimestamp");
export const deleteField = () => new Sentinel("delete");
export const increment = (n: number) => new Sentinel("increment", n);
export const arrayUnion = (...items: any[]) => new Sentinel("arrayUnion", items);
export const arrayRemove = (...items: any[]) => new Sentinel("arrayRemove", items);

/* ---------------- storage ---------------- */

function revive(value: any): any {
  if (Array.isArray(value)) return value.map(revive);
  if (value && typeof value === "object") {
    if (typeof value.__ts === "number" && Object.keys(value).length === 1) {
      return Timestamp.fromMillis(value.__ts);
    }
    const out: Data = {};
    for (const [key, item] of Object.entries(value)) out[key] = revive(item);
    return out;
  }
  return value;
}

function load(): Store {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return revive(JSON.parse(raw));
  } catch (error) {
    console.warn("[demo] Could not read saved demo data; starting fresh.", error);
  }
  const seeded = revive(JSON.parse(JSON.stringify(DEMO_SEED())));
  localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
  return seeded;
}

// Opening the app with ?resetDemo in the address starts over with the sample data.
if (new URLSearchParams(location.search).has("resetDemo")) {
  localStorage.removeItem(STORAGE_KEY);
  const url = new URL(location.href);
  url.searchParams.delete("resetDemo");
  history.replaceState(null, "", url.toString());
}

let store: Store = load();

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

/* Another tab may have saved since this tab last read: start every write
   (and transaction) from the latest saved data, so nothing is lost. */
function refresh() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) store = revive(JSON.parse(raw));
  } catch {
    /* keep the in-memory copy */
  }
}

/** Clears all demo data and reloads the sample data. */
export function resetDemoData() {
  localStorage.removeItem(STORAGE_KEY);
  store = load();
  notifyAll();
}
(window as any).resetCampuServeDemo = () => {
  resetDemoData();
  location.reload();
};

// Another tab wrote: pick up its data and refresh the live listeners.
window.addEventListener("storage", (event) => {
  if (event.key !== STORAGE_KEY) return;
  store = load();
  notifyAll();
});

const clone = <T,>(value: T): T => revive(JSON.parse(JSON.stringify(value)));

/* ---------------- references ---------------- */

export function getFirestore() {
  return { __demo: true };
}
export const initializeFirestore = getFirestore;

const AUTO_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const autoId = () =>
  Array.from({ length: 20 }, () => AUTO_CHARS[Math.floor(Math.random() * AUTO_CHARS.length)]).join("");

class CollectionReference {
  type = "collection";
  constructor(public path: string) {}
  get id() {
    return this.path.split("/").pop()!;
  }
}

class DocumentReference {
  type = "document";
  constructor(public collectionPath: string, public id: string) {}
  get path() {
    return `${this.collectionPath}/${this.id}`;
  }
  get parent() {
    return new CollectionReference(this.collectionPath);
  }
}

const joinPath = (parts: string[]) => parts.join("/").replace(/^\/+|\/+$/g, "");

export function collection(parent: any, ...segments: string[]): CollectionReference {
  const base = parent instanceof DocumentReference ? parent.path : "";
  return new CollectionReference(joinPath([base, ...segments].filter(Boolean)));
}

export function doc(parent: any, ...segments: string[]): DocumentReference {
  if (parent instanceof CollectionReference) {
    return new DocumentReference(parent.path, segments[0] ?? autoId());
  }
  const base = parent instanceof DocumentReference ? parent.path : "";
  const path = joinPath([base, ...segments].filter(Boolean)).split("/");
  const id = path.pop()!;
  return new DocumentReference(path.join("/"), id);
}

/* ---------------- snapshots ---------------- */

class DocumentSnapshot {
  metadata = { hasPendingWrites: false, fromCache: false };
  constructor(public ref: DocumentReference, private _data: Data | undefined) {}
  get id() {
    return this.ref.id;
  }
  exists() {
    return this._data !== undefined;
  }
  data() {
    return this._data === undefined ? undefined : clone(this._data);
  }
  get(field: string) {
    return getField(this._data, field);
  }
}

class QuerySnapshot {
  metadata = { hasPendingWrites: false, fromCache: false };
  constructor(
    public docs: DocumentSnapshot[],
    private changes: { type: string; doc: DocumentSnapshot; oldIndex: number; newIndex: number }[] = []
  ) {}
  get size() {
    return this.docs.length;
  }
  get empty() {
    return this.docs.length === 0;
  }
  forEach(callback: (doc: DocumentSnapshot) => void) {
    this.docs.forEach(callback);
  }
  docChanges() {
    return this.changes;
  }
}

/* ---------------- queries ---------------- */

type Filter = { kind: "where"; field: string; op: string; value: any } | { kind: "or" | "and"; filters: Filter[] };
type Constraint = Filter | { kind: "orderBy"; field: string; dir: "asc" | "desc" } | { kind: "limit"; n: number };

class Query {
  type = "query";
  constructor(public collectionPath: string, public constraints: Constraint[]) {}
}

export const where = (field: string, op: string, value: any): Filter => ({ kind: "where", field, op, value });
export const or = (...filters: Filter[]): Filter => ({ kind: "or", filters });
export const and = (...filters: Filter[]): Filter => ({ kind: "and", filters });
export const orderBy = (field: string, dir: "asc" | "desc" = "asc"): Constraint => ({ kind: "orderBy", field, dir });
export const limit = (n: number): Constraint => ({ kind: "limit", n });
export const documentId = () => "__name__";

export function query(base: CollectionReference | Query, ...constraints: Constraint[]) {
  if (base instanceof Query) return new Query(base.collectionPath, [...base.constraints, ...constraints]);
  return new Query(base.path, constraints);
}

function getField(data: Data | undefined, field: string) {
  if (!data) return undefined;
  return field.split(".").reduce((value: any, key) => (value == null ? undefined : value[key]), data);
}

function comparable(value: any) {
  if (value instanceof Timestamp) return value.toMillis();
  if (value instanceof Date) return value.getTime();
  return value;
}

function same(a: any, b: any) {
  return JSON.stringify(comparable(a)) === JSON.stringify(comparable(b));
}

function matches(id: string, data: Data, filter: Filter): boolean {
  if (filter.kind !== "where") {
    return filter.kind === "or"
      ? filter.filters.some((item) => matches(id, data, item))
      : filter.filters.every((item) => matches(id, data, item));
  }
  const actual = filter.field === "__name__" ? id : getField(data, filter.field);
  const a = comparable(actual);
  const b = comparable(filter.value);
  switch (filter.op) {
    case "==":
      return same(actual, filter.value);
    case "!=":
      return actual !== undefined && !same(actual, filter.value);
    case "in":
      return (filter.value as any[]).some((item) => same(actual, item));
    case "not-in":
      return actual !== undefined && !(filter.value as any[]).some((item) => same(actual, item));
    case "array-contains":
      return Array.isArray(actual) && actual.some((item) => same(item, filter.value));
    case "array-contains-any":
      return Array.isArray(actual) && actual.some((item) => (filter.value as any[]).some((v) => same(item, v)));
    case "<":
      return a != null && a < b;
    case "<=":
      return a != null && a <= b;
    case ">":
      return a != null && a > b;
    case ">=":
      return a != null && a >= b;
    default:
      return false;
  }
}

function runQuery(target: CollectionReference | Query): DocumentSnapshot[] {
  const path = target instanceof Query ? target.collectionPath : target.path;
  const constraints = target instanceof Query ? target.constraints : [];
  let rows = Object.entries(store[path] ?? {});
  for (const constraint of constraints) {
    if (constraint.kind === "where" || constraint.kind === "or" || constraint.kind === "and") {
      rows = rows.filter(([id, data]) => matches(id, data, constraint));
    }
  }
  const orders = constraints.filter((c): c is Extract<Constraint, { kind: "orderBy" }> => c.kind === "orderBy");
  if (orders.length) {
    rows = rows
      .filter(([, data]) => orders.every((order) => getField(data, order.field) !== undefined))
      .sort(([, x], [, y]) => {
        for (const order of orders) {
          const a = comparable(getField(x, order.field));
          const b = comparable(getField(y, order.field));
          if (a < b) return order.dir === "desc" ? 1 : -1;
          if (a > b) return order.dir === "desc" ? -1 : 1;
        }
        return 0;
      });
  }
  const limitConstraint = constraints.find((c): c is Extract<Constraint, { kind: "limit" }> => c.kind === "limit");
  if (limitConstraint) rows = rows.slice(0, limitConstraint.n);
  return rows.map(([id, data]) => new DocumentSnapshot(new DocumentReference(path, id), data));
}

/* ---------------- writes ---------------- */

function applyValue(previous: any, value: any): any {
  if (value instanceof Sentinel) {
    switch (value.kind) {
      case "serverTimestamp":
        return Timestamp.now();
      case "increment":
        return (Number(previous) || 0) + value.value;
      case "arrayUnion": {
        const list = Array.isArray(previous) ? [...previous] : [];
        value.value.forEach((item: any) => {
          if (!list.some((existing) => same(existing, item))) list.push(item);
        });
        return list;
      }
      case "arrayRemove":
        return (Array.isArray(previous) ? previous : []).filter(
          (existing: any) => !value.value.some((item: any) => same(existing, item))
        );
    }
  }
  if (value instanceof Timestamp || value instanceof Date) {
    return value instanceof Date ? Timestamp.fromDate(value) : value;
  }
  if (Array.isArray(value)) return value.map((item) => applyValue(undefined, item));
  if (value && typeof value === "object") {
    const out: Data = {};
    for (const [key, item] of Object.entries(value)) {
      if (item instanceof Sentinel && item.kind === "delete") continue;
      if (item === undefined) continue;
      out[key] = applyValue(previous?.[key], item);
    }
    return out;
  }
  return value;
}

function writeDoc(ref: DocumentReference, data: Data, mode: "set" | "merge" | "update") {
  const bucket = (store[ref.collectionPath] ??= {});
  const existing = bucket[ref.id];
  if (mode === "update" && !existing) {
    const error: any = new Error(`No document to update: ${ref.path}`);
    error.code = "not-found";
    throw error;
  }
  if (mode === "set") {
    bucket[ref.id] = applyValue(undefined, data);
    return;
  }
  const next: Data = { ...(existing ?? {}) };
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    if (key.includes(".") && mode === "update") {
      // "a.b": value updates a nested field.
      const parts = key.split(".");
      let cursor: Data = next;
      parts.slice(0, -1).forEach((part) => {
        cursor[part] = { ...(cursor[part] ?? {}) };
        cursor = cursor[part];
      });
      const last = parts[parts.length - 1];
      if (value instanceof Sentinel && value.kind === "delete") delete cursor[last];
      else cursor[last] = applyValue(cursor[last], value);
      continue;
    }
    if (value instanceof Sentinel && value.kind === "delete") {
      delete next[key];
      continue;
    }
    const isPlainObject =
      mode === "merge" && value && typeof value === "object" && !Array.isArray(value) &&
      !(value instanceof Sentinel) && !(value instanceof Timestamp) && !(value instanceof Date);
    next[key] = isPlainObject
      ? { ...(next[key] ?? {}), ...applyValue(next[key], value) }
      : applyValue(next[key], value);
  }
  bucket[ref.id] = next;
}

function deleteDocNow(ref: DocumentReference) {
  delete store[ref.collectionPath]?.[ref.id];
}

function commit() {
  save();
  notifyAll();
}

const later = <T,>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 30));

export async function setDoc(ref: DocumentReference, data: Data, options?: { merge?: boolean }) {
  refresh();
  writeDoc(ref, data, options?.merge ? "merge" : "set");
  commit();
  await later(undefined);
}
export async function updateDoc(ref: DocumentReference, data: Data) {
  refresh();
  writeDoc(ref, data, "update");
  commit();
  await later(undefined);
}
export async function addDoc(ref: CollectionReference, data: Data) {
  const newRef = doc(ref);
  refresh();
  writeDoc(newRef, data, "set");
  commit();
  await later(undefined);
  return newRef;
}
export async function deleteDoc(ref: DocumentReference) {
  refresh();
  deleteDocNow(ref);
  commit();
  await later(undefined);
}

/* ---------------- reads ---------------- */

export async function getDoc(ref: DocumentReference) {
  return later(new DocumentSnapshot(ref, store[ref.collectionPath]?.[ref.id]));
}
export const getDocFromServer = getDoc;
export const getDocFromCache = getDoc;

export async function getDocs(target: CollectionReference | Query) {
  return later(new QuerySnapshot(runQuery(target)));
}
export const getDocsFromServer = getDocs;
export const getDocsFromCache = getDocs;

export async function getCountFromServer(target: CollectionReference | Query) {
  const count = runQuery(target).length;
  return later({ data: () => ({ count }) });
}

/* ---------------- transactions + batches ---------------- */

export async function runTransaction<T>(_db: unknown, update: (transaction: any) => Promise<T>): Promise<T> {
  // Writes are held until the function finishes, so a thrown error
  // leaves the data untouched, as in Firestore.
  refresh();
  const pending: (() => void)[] = [];
  const transaction = {
    get: async (ref: DocumentReference) => new DocumentSnapshot(ref, store[ref.collectionPath]?.[ref.id]),
    set(ref: DocumentReference, data: Data, options?: { merge?: boolean }) {
      pending.push(() => writeDoc(ref, data, options?.merge ? "merge" : "set"));
      return transaction;
    },
    update(ref: DocumentReference, data: Data) {
      pending.push(() => writeDoc(ref, data, "update"));
      return transaction;
    },
    delete(ref: DocumentReference) {
      pending.push(() => deleteDocNow(ref));
      return transaction;
    },
  };
  const result = await update(transaction);
  refresh();
  const backup = JSON.stringify(store);
  try {
    pending.forEach((write) => write());
  } catch (error) {
    store = revive(JSON.parse(backup));
    throw error;
  }
  commit();
  await later(undefined);
  return result;
}

export function writeBatch() {
  const pending: (() => void)[] = [];
  const batch = {
    set(ref: DocumentReference, data: Data, options?: { merge?: boolean }) {
      pending.push(() => writeDoc(ref, data, options?.merge ? "merge" : "set"));
      return batch;
    },
    update(ref: DocumentReference, data: Data) {
      pending.push(() => writeDoc(ref, data, "update"));
      return batch;
    },
    delete(ref: DocumentReference) {
      pending.push(() => deleteDocNow(ref));
      return batch;
    },
    async commit() {
      refresh();
      const backup = JSON.stringify(store);
      try {
        pending.forEach((write) => write());
      } catch (error) {
        store = revive(JSON.parse(backup));
        throw error;
      }
      commit();
      await later(undefined);
    },
  };
  return batch;
}

/* ---------------- live listeners ---------------- */

type Listener = { run: () => void };
const listeners = new Set<Listener>();

function notifyAll() {
  // Like Firestore, listeners hear about writes asynchronously.
  setTimeout(() => listeners.forEach((listener) => listener.run()), 0);
}

export function onSnapshot(target: any, ...args: any[]) {
  const callbacks = args.filter((arg) => typeof arg === "function");
  const observer = args.find((arg) => arg && typeof arg === "object" && typeof arg.next === "function");
  const next = observer ? observer.next.bind(observer) : callbacks[0];

  let last = "";
  let previous = new Map<string, string>();
  let active = true;

  const listener: Listener = {
    run() {
      if (!active) return;
      try {
        if (target instanceof DocumentReference) {
          const data = store[target.collectionPath]?.[target.id];
          const key = JSON.stringify(data ?? null);
          if (key === last) return;
          last = key;
          next(new DocumentSnapshot(target, data));
          return;
        }
        const docs = runQuery(target);
        const current = new Map(docs.map((item) => [item.id, JSON.stringify(item.data())]));
        const key = JSON.stringify([...current]);
        if (key === last) return;
        const changes: { type: string; doc: DocumentSnapshot; oldIndex: number; newIndex: number }[] = [];
        docs.forEach((item, index) => {
          const before = previous.get(item.id);
          if (before === undefined) changes.push({ type: "added", doc: item, oldIndex: -1, newIndex: index });
          else if (before !== current.get(item.id)) changes.push({ type: "modified", doc: item, oldIndex: index, newIndex: index });
        });
        previous.forEach((_value, id) => {
          if (!current.has(id)) {
            const path = target instanceof Query ? target.collectionPath : target.path;
            changes.push({ type: "removed", doc: new DocumentSnapshot(new DocumentReference(path, id), undefined), oldIndex: 0, newIndex: -1 });
          }
        });
        last = key;
        previous = current;
        next(new QuerySnapshot(docs, changes));
      } catch (error) {
        console.error("[demo] Listener failed:", error);
      }
    },
  };

  listeners.add(listener);
  setTimeout(() => listener.run(), 0);
  return () => {
    active = false;
    listeners.delete(listener);
  };
}

/* ---------------- server functions (/api/*) ---------------- */

// There is no server in demo mode: answer the app's /api calls here.
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/api/")) return realFetch(input, init);
  let body: any = {};
  try {
    body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
  } catch {
    body = {};
  }
  if (url.includes("/api/group-pickup") && body.requestId && body.studentId) {
    refresh();
    writeDoc(new DocumentReference("document_requests", body.requestId), { pickup_student_id: body.studentId }, "update");
    commit();
  }
  console.info("[demo] Answered", url, "without a server.");
  return new Response(JSON.stringify({ ok: true, demo: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};

console.info(
  "%c[CampuServe demo mode]%c Data is kept in this browser only. Run resetCampuServeDemo() to start over.",
  "color:#fff;background:#1e3a8a;padding:2px 6px;border-radius:4px",
  ""
);

/* ---------------- unused-at-runtime names (types in real Firestore) ---------------- */

export const FieldValue = Sentinel;
export const FieldPath = class {};
export const Transaction = class {};
export const WriteBatch = class {};
export const DocumentData = undefined;
export const QueryDocumentSnapshot = DocumentSnapshot;
export { DocumentSnapshot, QuerySnapshot, DocumentReference, CollectionReference, Query };
export const enableIndexedDbPersistence = async () => undefined;
export const persistentLocalCache = () => ({});
export const persistentMultipleTabManager = () => ({});
export const connectFirestoreEmulator = () => undefined;
export const terminate = async () => undefined;
