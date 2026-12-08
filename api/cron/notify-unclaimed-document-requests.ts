import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const FOLLOW_UP_AFTER_DAYS = 14;
const CHUNK_SIZE = 400;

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

function requestReadyDate(data: Record<string, unknown>): Date | null {
  const value = data.ready_for_pickup_at || data.updated_at || data.requested_date;
  if (!value) return null;
  if (typeof value === "object" && value !== null && "toDate" in value && typeof value.toDate === "function") {
    const date = value.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const raw = String(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T00:00:00+08:00`)
    : new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function requestApprovedDate(data: Record<string, unknown>): Date | null {
  const value = data.approved_at || data.updated_at;
  if (!value) return null;
  if (typeof value === "object" && value !== null && "toDate" in value && typeof value.toDate === "function") {
    const date = value.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(date: Date) {
  return date.toLocaleDateString("en-US", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const db = getDb();
    const cutoff = new Date(Date.now() - FOLLOW_UP_AFTER_DAYS * 24 * 60 * 60 * 1000);
    const approvedSnapshot = await db.collection("document_requests").where("status", "==", "APPROVED").get();
    let expiredUnpaid = 0;
    for (const request of approvedSnapshot.docs) {
      const current = request.data();
      if (String(current.payment_status || "UNPAID").toUpperCase() === "PAID") continue;
      const approvedDate = requestApprovedDate(current);
      if (!approvedDate || approvedDate > cutoff) continue;
      const didCancel = await db.runTransaction(async (transaction) => {
        const latest = await transaction.get(request.ref);
        if (!latest.exists) return false;
        const data = latest.data() || {};
        const currentApprovedDate = requestApprovedDate(data);
        if (String(data.status || "").toUpperCase() !== "APPROVED"
          || String(data.payment_status || "UNPAID").toUpperCase() === "PAID"
          || !currentApprovedDate || currentApprovedDate > cutoff) return false;
        transaction.update(request.ref, {
          status: "CANCELLED",
          previous_status: "APPROVED",
          cancelled_by: "SYSTEM",
          cancellation_reason: `Automatically cancelled because payment was not recorded within ${FOLLOW_UP_AFTER_DAYS} days of approval.`,
          cancelled_at: FieldValue.serverTimestamp(),
          auto_cancelled: true,
          updated_at: FieldValue.serverTimestamp(),
        });
        return true;
      });
      if (!didCancel) continue;
      expiredUnpaid += 1;
      await db.collection("activityLogs").doc(`auto-cancel-unpaid-${request.id}`).create({
        actor_id: "system:cron",
        actor_name: "CampuServe automatic follow-up",
        actor_role: "system",
        action: "REQUEST_AUTO_CANCELLED_UNPAID",
        description: `Automatically cancelled request ${String(current.request_id || request.id)} after ${FOLLOW_UP_AFTER_DAYS} days without payment.`,
        request_id: String(current.request_id || request.id),
        timestamp: FieldValue.serverTimestamp(),
        details: { previous_status: "APPROVED", new_status: "CANCELLED", payment_status: current.payment_status || "UNPAID" },
      }).catch((logError) => console.warn("Could not log unpaid request auto-cancellation:", logError));
      const studentId = String(current.student_id || "").trim();
      if (studentId) {
        const notificationId = `unpaid-request-cancelled-${request.id}`;
        const notificationRef = db.collection("notifications").doc(notificationId);
        const existing = await notificationRef.get();
        if (!existing.exists) {
          await notificationRef.create({
            audience: `student:${studentId}`,
            type: "CANCELLED",
            title: "Unpaid request cancelled",
            message: `Request ${String(current.request_id || request.id)} was automatically cancelled because payment was not recorded within ${FOLLOW_UP_AFTER_DAYS} days of approval. Contact the Registrar if you still need the document.`,
            kind: "DOCUMENT",
            relatedId: request.id,
            readBy: [],
            createdAt: FieldValue.serverTimestamp(),
          });
        }
      }
    }
    const settingsSnapshot = await db.collection("settings").doc("system").get();
    const settings = settingsSnapshot.data();
    if (settings?.notificationsEnabled === false || settings?.notifyStaff === false) {
      return res.status(200).json({ created: 0, expiredUnpaid, skipped: "Staff notifications are disabled." });
    }

    const snapshot = await db.collection("document_requests")
      .where("status", "==", "READY_FOR_PICKUP")
      .get();
    const currentReminderIds = new Set(snapshot.docs.flatMap((request) => {
      const readyDate = requestReadyDate(request.data());
      return readyDate ? [`unclaimed-document-request-${request.id}-${readyDate.getTime()}`] : [];
    }));
    const oldReminders = await db.collection("notifications")
      .where("title", "==", "Document still unclaimed")
      .get();
    let removed = 0;
    for (let offset = 0; offset < oldReminders.docs.length; offset += 450) {
      const batch = db.batch();
      const stale = oldReminders.docs.slice(offset, offset + 450).filter((reminder) =>
        reminder.data().audience === "role:registrar" && !currentReminderIds.has(reminder.id),
      );
      stale.forEach((reminder) => batch.delete(reminder.ref));
      if (stale.length > 0) {
        await batch.commit();
        removed += stale.length;
      }
    }
    const eligible = snapshot.docs.flatMap((request) => {
      const data = request.data();
      const readyDate = requestReadyDate(data);
      if (!readyDate || readyDate > cutoff) return [];
      return [{ request, data, readyDate }];
    });

    let created = 0;
    for (let offset = 0; offset < eligible.length; offset += CHUNK_SIZE) {
      const chunk = eligible.slice(offset, offset + CHUNK_SIZE);
      const refs = chunk.map(({ request, readyDate }) => db.collection("notifications").doc(`unclaimed-document-request-${request.id}-${readyDate.getTime()}`));
      const existing = await db.getAll(...refs);
      const batch = db.batch();
      let writes = 0;
      chunk.forEach(({ request, data, readyDate }, index) => {
        if (existing[index].exists) return;
        const requestLabel = String(data.request_id || request.id);
        const period = String(data.requested_time || "").trim();
        const requestedDate = String(data.requested_date || "");
        const parsedPickupDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? new Date(`${requestedDate}T00:00:00+08:00`) : new Date(requestedDate);
        const pickupDate = requestedDate && !Number.isNaN(parsedPickupDate.getTime()) ? ` Scheduled pickup: ${formatDate(parsedPickupDate)}${period ? ` (${period})` : ""}.` : "";
        batch.create(refs[index], {
          audience: "role:registrar",
          type: "REMINDER",
          title: "Document still unclaimed",
          message: `${requestLabel} has been ready for pickup since ${formatDate(readyDate)} and remains unclaimed for at least 14 days.${pickupDate} Review it to reschedule pickup or cancel the request.`,
          kind: "DOCUMENT",
          relatedId: request.id,
          readBy: [],
          createdAt: FieldValue.serverTimestamp(),
        });
        writes += 1;
      });
      if (writes > 0) {
        await batch.commit();
        created += writes;
      }
    }

    return res.status(200).json({ created, removed, expiredUnpaid, eligible: eligible.length, checked: snapshot.size });
  } catch (error) {
    console.error("notify-unclaimed-document-requests error:", error);
    return res.status(500).json({ error: error instanceof Error ? error.message : "Failed." });
  }
}
