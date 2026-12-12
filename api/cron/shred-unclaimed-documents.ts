import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";

/*
 * Daily job (see "crons" in vercel.json): documents that were ready for
 * pickup but not claimed within 14 days are shredded by the Registrar's
 * office and can no longer be claimed.
 *
 * For each such request it:
 *   - marks the request CANCELLED, with a reason, shredded_at and
 *     auto_shredded: true (claiming only works while a request is
 *     READY_FOR_PICKUP, so the claim code stops working);
 *   - writes an activity log entry;
 *   - notifies the requester and, for a group request, every member who
 *     accepted (in the app, plus email when they allow it).
 *
 * The 14 days count from ready_for_pickup_at, which "Mark ready for
 * pickup" saves. Requests marked ready before that existed have no
 * ready_for_pickup_at: their clock starts the first time this job sees them.
 *
 * Only Vercel's scheduler may run it (Authorization: Bearer CRON_SECRET).
 * Add ?dryRun=1 to list what would be shredded without changing anything.
 */

const CLAIM_DAYS = 14;
const CLAIM_MS = CLAIM_DAYS * 24 * 60 * 60 * 1000;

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

function toMillis(value: unknown): number {
  if (!value) return 0;
  const timestamp = value as { toMillis?: () => number };
  if (typeof timestamp.toMillis === "function") return timestamp.toMillis();
  const date = new Date(value as string);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  const secret = process.env.CRON_SECRET;

  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const dryRun = req.query.dryRun === "1";

  try {
    const db = getDb();
    const now = Date.now();

    const ready = await db
      .collection("document_requests")
      .where("status", "==", "READY_FOR_PICKUP")
      .get();

    const clockStarted: string[] = [];
    const shredded: string[] = [];
    const waiting: { id: string; daysLeft: number }[] = [];

    const baseUrl = (
      process.env.APP_BASE_URL ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "")
    ).replace(/\/$/, "");

    for (const snapshot of ready.docs) {
      const data = snapshot.data();
      const readyAt = toMillis(data.ready_for_pickup_at);
      const requestId = String(data.request_id || snapshot.id);

      // Marked ready before ready_for_pickup_at was recorded: start now.
      if (!readyAt) {
        clockStarted.push(requestId);
        if (!dryRun) {
          await snapshot.ref.update({
            ready_for_pickup_at: FieldValue.serverTimestamp(),
          });
        }
        continue;
      }

      if (now - readyAt < CLAIM_MS) {
        waiting.push({
          id: requestId,
          daysLeft: Math.ceil((CLAIM_MS - (now - readyAt)) / 86_400_000),
        });
        continue;
      }

      shredded.push(requestId);
      if (dryRun) continue;

      const reason = `Not claimed within ${CLAIM_DAYS} days of being ready for pickup. The document was shredded and can no longer be claimed.`;

      // Only shred if it is still waiting for pickup (not claimed meanwhile).
      const didShred = await db.runTransaction(async (transaction) => {
        const fresh = await transaction.get(snapshot.ref);
        if (fresh.data()?.status !== "READY_FOR_PICKUP") return false;

        transaction.update(snapshot.ref, {
          status: "CANCELLED",
          cancellation_reason: reason,
          cancelled_at: FieldValue.serverTimestamp(),
          shredded_at: FieldValue.serverTimestamp(),
          auto_shredded: true,
          updated_at: FieldValue.serverTimestamp(),
        });

        transaction.set(db.collection("activityLogs").doc(), {
          actor_id: null,
          actor_name: "System",
          actor_role: "system",
          action: "DOCUMENT_SHREDDED",
          description: `Request ${requestId} was not claimed within ${CLAIM_DAYS} days; the document was shredded.`,
          request_id: requestId,
          timestamp: FieldValue.serverTimestamp(),
          details: {
            previous_status: "READY_FOR_PICKUP",
            new_status: "CANCELLED",
          },
        });

        return true;
      });

      if (!didShred) {
        shredded.pop();
        continue;
      }

      // Everyone the document was for: the requester and, for a group
      // request, each member who accepted.
      const studentIds = new Set<string>();
      if (data.student_id) studentIds.add(String(data.student_id));

      if (data.request_method === "WITH_OTHERS") {
        const members = await db
          .collection("group_request_members")
          .where("request_id", "==", requestId)
          .get();
        members.docs.forEach((member) => {
          const memberData = member.data();
          if (memberData.invitation_status === "ACCEPTED" && memberData.student_id) {
            studentIds.add(String(memberData.student_id));
          }
        });
      }

      for (const studentId of studentIds) {
        const notification = await db.collection("notifications").add({
          audience: `student:${studentId}`,
          type: "CANCELLED",
          title: "Document Shredded",
          message: `Your document request ${requestId} wasn't claimed within ${CLAIM_DAYS} days of being ready for pickup. The document has been shredded and can no longer be claimed. Please submit a new request if you still need it.`,
          kind: "DOCUMENT",
          relatedId: requestId,
          readBy: [],
          createdAt: Timestamp.now(),
        });

        if (baseUrl) {
          await fetch(`${baseUrl}/api/send-notification-email`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ notificationId: notification.id }),
          }).catch((error) => console.warn("Email request failed:", error));
        }
      }
    }

    console.log(
      `${dryRun ? "[dry run] " : ""}shred-unclaimed-documents: ` +
        `${shredded.length} shredded, ${clockStarted.length} clocks started, ` +
        `${waiting.length} still within ${CLAIM_DAYS} days`
    );

    return res.status(200).json({ dryRun, shredded, clockStarted, waiting });
  } catch (error) {
    console.error("shred-unclaimed-documents error:", error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : "Failed.",
    });
  }
}
