import {
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Transaction,
} from "firebase/firestore";

import { db } from "../../firebase";

export const DEFAULT_DAILY_DOCUMENT_REQUEST_LIMIT = 30;
export const MAX_DAILY_DOCUMENT_REQUEST_LIMIT = 500;

const capacitySettingsRef = () =>
  doc(db, "settings", "documentRequestCapacity");

export function manilaDateKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

const dailyCapacityRef = (dateKey: string) =>
  doc(db, "document_request_daily_capacity", dateKey);

function validLimit(value: unknown): number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_DAILY_DOCUMENT_REQUEST_LIMIT
    ? value
    : DEFAULT_DAILY_DOCUMENT_REQUEST_LIMIT;
}

export async function reserveDailyDocumentRequestSlot(
  transaction: Transaction,
  date = new Date(),
): Promise<{ limit: number; used: number }> {
  const dateKey = manilaDateKey(date);
  const settingsRef = capacitySettingsRef();
  const countRef = dailyCapacityRef(dateKey);
  const [settings, count] = await Promise.all([
    transaction.get(settingsRef),
    transaction.get(countRef),
  ]);
  const limit = validLimit(settings.data()?.dailyLimit);
  const used = Number(count.data()?.submittedCount || 0);

  if (used >= limit) {
    throw new Error(
      `Today's document request limit of ${limit} has been reached. Please submit your request on the next available day.`,
    );
  }

  transaction.set(
    countRef,
    {
      date: dateKey,
      submittedCount: used + 1,
      updated_at: serverTimestamp(),
    },
    { merge: true },
  );

  return { limit, used: used + 1 };
}

export type DailyRequestCapacity = {
  date: string;
  limit: number;
  used: number;
};

export function subscribeToDailyRequestCapacity(
  callback: (capacity: DailyRequestCapacity) => void,
  onError: (error: Error) => void,
): () => void {
  let dateKey = manilaDateKey();
  let limit = DEFAULT_DAILY_DOCUMENT_REQUEST_LIMIT;
  let used = 0;
  let settingsReady = false;
  let countReady = false;
  let unsubscribeCount = () => {};

  const emit = () => {
    if (settingsReady && countReady) {
      callback({ date: dateKey, limit, used });
    }
  };

  const unsubscribeSettings = onSnapshot(
    capacitySettingsRef(),
    (snapshot) => {
      limit = validLimit(snapshot.data()?.dailyLimit);
      settingsReady = true;
      emit();
    },
    onError,
  );

  const subscribeCount = () => {
    unsubscribeCount();
    countReady = false;
    used = 0;
    unsubscribeCount = onSnapshot(
      dailyCapacityRef(dateKey),
      (snapshot) => {
        used = Math.max(0, Number(snapshot.data()?.submittedCount || 0));
        countReady = true;
        emit();
      },
      onError,
    );
  };

  subscribeCount();
  const midnightCheck = window.setInterval(() => {
    const currentDate = manilaDateKey();
    if (currentDate !== dateKey) {
      dateKey = currentDate;
      subscribeCount();
    }
  }, 60_000);

  return () => {
    window.clearInterval(midnightCheck);
    unsubscribeSettings();
    unsubscribeCount();
  };
}

export async function updateDailyDocumentRequestLimit(
  dailyLimit: number,
  actor: { id: string; name: string; isRegistrarHead: boolean },
): Promise<void> {
  if (!actor.isRegistrarHead) {
    throw new Error("Only the Head Registrar can change the daily request limit.");
  }
  if (
    !Number.isInteger(dailyLimit) ||
    dailyLimit < 1 ||
    dailyLimit > MAX_DAILY_DOCUMENT_REQUEST_LIMIT
  ) {
    throw new Error(
      `Enter a whole number from 1 to ${MAX_DAILY_DOCUMENT_REQUEST_LIMIT}.`,
    );
  }

  await setDoc(
    capacitySettingsRef(),
    {
      dailyLimit,
      updated_at: serverTimestamp(),
      updated_by: actor.id,
      updated_by_name: actor.name,
    },
    { merge: true },
  );
}

