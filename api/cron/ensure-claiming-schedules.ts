import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const DAILY_CAPACITY = 100;

function manilaDateAtMidnight() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return new Date(Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day)));
}

function getDb() {
  if (getApps().length > 0) return getFirestore();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;
  if (!privateKey) throw new Error("Missing FIREBASE_PRIVATE_KEY");
  const app = initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: privateKey.replace(/\\n/g, "\n"),
    }),
  });
  return getFirestore(app);
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const db = getDb();
    const snapshot = await db.collection("claimingSchedules").get();
    const today = manilaDateAtMidnight();
    const retentionCutoff = new Date(today);
    retentionCutoff.setUTCDate(retentionCutoff.getUTCDate() - 30);
    const retentionCutoffKey = `${retentionCutoff.getUTCFullYear()}-${String(retentionCutoff.getUTCMonth() + 1).padStart(2, "0")}-${String(retentionCutoff.getUTCDate()).padStart(2, "0")}`;
    const byDatePeriod = new Map<string, (typeof snapshot.docs)[number]>();
    const expiredSchedules = snapshot.docs.filter((schedule) => {
      const claimDate = String(schedule.data().claimDate || "");
      return /^\d{4}-\d{2}-\d{2}$/.test(claimDate) && claimDate < retentionCutoffKey;
    });
    let deleted = 0;
    let deleteBatch = db.batch();
    let deleteWrites = 0;
    for (const schedule of expiredSchedules) {
      deleteBatch.delete(schedule.ref);
      deleteWrites += 1;
      deleted += 1;
      if (deleteWrites === 450) {
        await deleteBatch.commit();
        deleteBatch = db.batch();
        deleteWrites = 0;
      }
    }
    if (deleteWrites > 0) await deleteBatch.commit();
    snapshot.docs.forEach((schedule) => {
      const data = schedule.data();
      const date = String(data.claimDate || "");
      const period = String(data.period || data.timeSlot || "").toUpperCase();
      if (!date || !["AM", "PM"].includes(period)) return;
      const key = `${date}_${period}`;
      const current = byDatePeriod.get(key);
      if (!current || (!current.data().isHeadDefault && data.isHeadDefault)) byDatePeriod.set(key, schedule);
    });

    let batch = db.batch();
    let writes = 0;
    let created = 0;
    let normalized = 0;
    const flush = async () => {
      if (!writes) return;
      const pending = batch;
      batch = db.batch();
      writes = 0;
      await pending.commit();
    };

    const windowEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 7));
    const horizonDays = Math.round((windowEnd.getTime() - today.getTime()) / 86400000);
    for (let offset = 0; offset <= horizonDays; offset += 1) {
      const date = new Date(today);
      date.setUTCDate(today.getUTCDate() + offset);
      if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
      const claimDate = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;

      for (const period of ["AM", "PM"] as const) {
        const key = `${claimDate}_${period}`;
        const existing = byDatePeriod.get(key);
        if (existing) {
          const data = existing.data();
          if (data.isHeadDefault) continue;
          const baseCapacity = DAILY_CAPACITY / 2;
          const oldCapacity = Number(data.slotCapacity || 0);
          const oldAvailable = Number(data.availableSlots ?? data.availableSlot ?? oldCapacity);
          const addedCapacity = Math.max(0, oldCapacity - baseCapacity);
          const additions = { ...(data.accountAdditions || {}) } as Record<string, number>;
          if (addedCapacity && !Object.values(additions).some((value) => Number(value) === addedCapacity)) {
            additions[`legacy:${existing.id}`] = addedCapacity;
          }
          const capacity = baseCapacity + Object.values(additions).reduce((sum, value) => sum + Number(value || 0), 0);
          const available = Math.max(0, oldCapacity ? oldAvailable + capacity - oldCapacity : baseCapacity);
          batch.set(existing.ref, {
            isHeadDefault: true,
            isAutoDefault: true,
            baseCapacity,
            accountAdditions: additions,
            slotCapacity: capacity,
            availableSlot: available,
            availableSlots: available,
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          normalized += 1;
        } else {
          const scheduleRef = db.collection("claimingSchedules").doc(key);
          const periodCapacity = DAILY_CAPACITY / 2;
          batch.set(scheduleRef, {
            scheduleId: scheduleRef.id,
            claimDate,
            timeSlot: period,
            period,
            isHeadDefault: true,
            isAutoDefault: true,
            baseCapacity: periodCapacity,
            accountAdditions: {},
            slotCapacity: periodCapacity,
            availableSlot: periodCapacity,
            availableSlots: periodCapacity,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
            createdBy: "system:daily-default",
            createdByName: "System daily default",
          });
          created += 1;
        }
        writes += 1;
        if (writes >= 450) await flush();
      }
    }
    await flush();
    return res.status(200).json({ created, normalized, deleted, dailyCapacity: DAILY_CAPACITY, horizonDays });
  } catch (error) {
    console.error("ensure-claiming-schedules error:", error);
    return res.status(500).json({ error: error instanceof Error ? error.message : "Failed." });
  }
}
