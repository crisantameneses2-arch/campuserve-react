import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { ACTIVE_QUEUE_STATUSES } from "../src/constants/queue.js";
import { documentPickupStudentId, isGroupDocumentRequest } from "../src/utils/documentPickup.js";

function getAdminApp() {
  const existing = getApps()[0];
  if (existing) return existing;

  return initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
    }),
  });
}

class PickupError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return res.status(401).json({ error: "Sign in to assign pickup." });

  const { requestId, studentId } = req.body ?? {};
  if (typeof requestId !== "string" || !requestId || requestId.includes("/") ||
      typeof studentId !== "string" || !studentId || studentId.includes("/")) {
    return res.status(400).json({ error: "Choose a student for this group request." });
  }

  try {
    const app = getAdminApp();
    const session = await getAuth(app).verifyIdToken(token, true).catch(() => null);
    if (!session?.email) return res.status(401).json({ error: "Sign in to assign pickup." });

    const db = getFirestore(app);
    const requestRef = db.collection("document_requests").doc(requestId);
    const accountRef = db.collection("accounts").doc(session.email.toLowerCase());
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Manila" }).format(new Date());

    await db.runTransaction(async (transaction) => {
      const [requestSnapshot, accountSnapshot] = await Promise.all([
        transaction.get(requestRef),
        transaction.get(accountRef),
      ]);
      const request = requestSnapshot.data();
      const account = accountSnapshot.data();
      if (!request) throw new PickupError(404, "This request no longer exists.");
      const hostId = String(request.student_id || "");

      if (!hostId || !account || hostId !== String(account.student_id || "") ||
          (account.firebaseUid && account.firebaseUid !== session.uid) ||
          String(account.status || "").toLowerCase() !== "active") {
        throw new PickupError(403, "Only the group host can assign pickup.");
      }
      if (!isGroupDocumentRequest(request) || request.status !== "READY_FOR_PICKUP" || !request.claim_code) {
        throw new PickupError(409, "This group request must be ready for pickup first.");
      }

      const currentCollector = documentPickupStudentId(request);
      if (studentId === currentCollector) return;

      if (studentId !== hostId) {
        const membership = await transaction.get(
          db.collection("group_request_members")
            .where("request_id", "==", requestId)
            .where("student_id", "==", studentId)
            .where("invitation_status", "==", "ACCEPTED")
            .limit(1),
        );
        if (membership.empty) {
          throw new PickupError(400, "Choose a group member who accepted the invitation.");
        }
      }

      const ticket = (await transaction.get(
        db.collection("queue_tickets").doc(`REGISTRAR_${today}_${currentCollector}`),
      )).data();
      if (ticket && ACTIVE_QUEUE_STATUSES.includes(ticket.status) && ticket.request_ids?.includes(requestId)) {
        throw new PickupError(409, "Pickup cannot change while the assigned student is in line for this request.");
      }

      transaction.update(requestRef, { pickup_student_id: studentId });
    });

    return res.status(200).json({ studentId });
  } catch (error) {
    if (error instanceof PickupError) return res.status(error.status).json({ error: error.message });
    console.error("Could not assign group pickup:", error);
    return res.status(500).json({ error: "Could not assign pickup. Please try again." });
  }
}
