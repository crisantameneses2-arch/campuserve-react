import type { VercelRequest, VercelResponse } from "@vercel/node";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore, type Firestore, type Query } from "firebase-admin/firestore";

const COLLECTIONS = [
  "document_requests",
  "document_request_details",
  "group_request_members",
  "queue_tickets",
  "claimStubs",
  "claimRequests",
  "document_request_daily_capacity",
] as const;

function getFirebaseAdmin() {
  if (getApps().length > 0) {
    return { auth: getAuth(), db: getFirestore() };
  }

  const privateKey = process.env.FIREBASE_PRIVATE_KEY;
  if (!privateKey) throw new Error("Missing FIREBASE_PRIVATE_KEY");

  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: privateKey.replace(/\\n/g, "\n"),
    }),
  });

  return { auth: getAuth(), db: getFirestore() };
}

async function deleteCollection(db: Firestore, name: string) {
  let deleted = 0;

  for (;;) {
    const snapshot = await db.collection(name).limit(400).get();
    if (snapshot.empty) break;

    const batch = db.batch();
    snapshot.docs.forEach((item) => batch.delete(item.ref));
    await batch.commit();
    deleted += snapshot.size;
  }

  return deleted;
}

async function deleteQuery(db: Firestore, query: Query) {
  let deleted = 0;
  for (;;) {
    const snapshot = await query.limit(400).get();
    if (snapshot.empty) break;
    const batch = db.batch();
    snapshot.docs.forEach((item) => batch.delete(item.ref));
    await batch.commit();
    deleted += snapshot.size;
  }
  return deleted;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  try {
    const authorization = req.headers.authorization || "";
    if (!authorization.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Missing Firebase authentication token." });
    }

    const { auth, db } = getFirebaseAdmin();
    let decoded;
    try {
      decoded = await auth.verifyIdToken(authorization.slice(7));
    } catch {
      return res.status(401).json({ error: "Your sign-in session is no longer valid." });
    }

    const email = (decoded.email || "").toLowerCase();
    const accountSnapshot = email ? await db.collection("accounts").doc(email).get() : null;
    const account = accountSnapshot?.exists ? accountSnapshot.data() : null;
    const isHead = account?.isRegistrarHead === true ||
      /\b(head|chief)\b/i.test(String(account?.position || ""));

    if (
      !account ||
      account.role !== "registrar" ||
      account.status !== "active" ||
      !isHead ||
      (account.firebaseUid && account.firebaseUid !== decoded.uid)
    ) {
      return res.status(403).json({ error: "Only an active Head Registrar can clear request records." });
    }

    if (req.body?.confirmation !== "DELETE ALL DOCUMENT REQUESTS") {
      return res.status(400).json({ error: "Type the required confirmation phrase." });
    }

    const deleted: Record<string, number> = {};
    for (const collectionName of COLLECTIONS) {
      deleted[collectionName] = await deleteCollection(db, collectionName);
    }

    deleted.notifications = await deleteQuery(
      db,
      db.collection("notifications").where("kind", "==", "DOCUMENT"),
    );
    deleted.activityLogs = await deleteQuery(
      db,
      db.collection("activityLogs").where("requestId", "!=", null),
    );

    return res.status(200).json({ ok: true, deleted });
  } catch (error) {
    console.error("Could not clear document request records:", error);
    return res.status(500).json({ error: "Could not clear document request records." });
  }
}
