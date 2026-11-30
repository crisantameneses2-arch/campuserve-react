import type { VercelRequest, VercelResponse } from "@vercel/node";
import crypto from "crypto";
import {
  cert,
  getApps,
  initializeApp,
} from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

/*
 * POST /api/admin-user-security
 *
 * Account security actions that only the server can do. The caller must send
 * a Firebase ID token (Authorization: Bearer ...) belonging to an ACTIVE admin
 * account; anyone else gets 401/403.
 *
 *   { action: "reset-password", email }
 *       Gives the account a new random temporary password, signs it out
 *       everywhere, and marks it mustChangePassword so the person must choose
 *       their own at next sign-in. The temporary password is returned ONCE in
 *       the response and is never stored or logged. If the account has a
 *       record but no sign-in yet, the sign-in is created.
 *
 *   { action: "sync-status", email }
 *       Makes the sign-in match accounts/{email}.status: anything other than
 *       "active" disables it and revokes open sessions; "active" re-enables it.
 *       This is what makes deactivating someone take effect immediately,
 *       instead of only blocking their next login screen.
 */

function getFirebaseAdmin() {
  if (getApps().length > 0) {
    return {
      db: getFirestore(),
      auth: getAuth(),
    };
  }

  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (!privateKey) {
    throw new Error("Missing FIREBASE_PRIVATE_KEY");
  }

  initializeApp({
    credential: cert({
      projectId: process.env.FIREBASE_PROJECT_ID,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: privateKey.replace(/\\n/g, "\n"),
    }),
  });

  return {
    db: getFirestore(),
    auth: getAuth(),
  };
}

/* Random, easy to read aloud: no 0/O or 1/l/I. */
const PASSWORD_CHARS =
  "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

function randomTempPassword(length = 10): string {
  for (;;) {
    let value = "";

    for (let i = 0; i < length; i += 1) {
      value += PASSWORD_CHARS[crypto.randomInt(PASSWORD_CHARS.length)];
    }

    if (/[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value)) {
      return value;
    }
  }
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse
) {
  // A response can contain a temporary password, so it must never be cached.
  res.setHeader("Cache-Control", "no-store");

  // The local dev app (localhost) calls the deployed copy of this endpoint, so
  // the browser needs CORS headers and an answer to its preflight request. The
  // caller is identified by the Bearer token, not by cookies.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    /*
     * 1. WHO IS CALLING? Must be a signed-in, active admin.
     */
    const authorization = req.headers.authorization || "";

    if (!authorization.startsWith("Bearer ")) {
      return res
        .status(401)
        .json({ error: "Missing Firebase authentication token." });
    }

    const { db, auth } = getFirebaseAdmin();

    let decoded;
    try {
      decoded = await auth.verifyIdToken(authorization.substring(7));
    } catch {
      return res
        .status(401)
        .json({ error: "Your sign-in session is no longer valid. Please sign in again." });
    }

    const callerEmail = (decoded.email || "").toLowerCase();

    const callerSnapshot = callerEmail
      ? await db.collection("accounts").doc(callerEmail).get()
      : null;

    const caller = callerSnapshot?.exists ? callerSnapshot.data() : null;

    if (
      !caller ||
      caller.role !== "admin" ||
      caller.status !== "active" ||
      (caller.firebaseUid && caller.firebaseUid !== decoded.uid)
    ) {
      return res
        .status(403)
        .json({ error: "Only an active administrator can do this." });
    }

    /*
     * 2. WHAT IS BEING ASKED?
     */
    const { action, email } = req.body || {};

    if (typeof email !== "string" || !email.trim()) {
      return res.status(400).json({ error: "email is required." });
    }

    if (action !== "reset-password" && action !== "sync-status") {
      return res.status(400).json({ error: "Unknown action." });
    }

    const targetEmail = email.trim().toLowerCase();
    const targetRef = db.collection("accounts").doc(targetEmail);
    const targetSnapshot = await targetRef.get();

    if (!targetSnapshot.exists) {
      return res.status(404).json({ error: "That account was not found." });
    }

    const target = targetSnapshot.data() || {};
    const isSelf = targetEmail === callerEmail;

    /* Find the sign-in for the target, by saved uid first, then by email. */
    async function findAuthUser() {
      if (typeof target.firebaseUid === "string" && target.firebaseUid) {
        try {
          return await auth.getUser(target.firebaseUid);
        } catch (error: any) {
          if (error?.code !== "auth/user-not-found") throw error;
        }
      }

      try {
        return await auth.getUserByEmail(targetEmail);
      } catch (error: any) {
        if (error?.code === "auth/user-not-found") return null;
        throw error;
      }
    }

    /*
     * 3a. RESET PASSWORD
     */
    if (action === "reset-password") {
      if (isSelf) {
        return res.status(400).json({
          error:
            "You can't reset your own password here. Use Forgot password on the login page or change it in your settings.",
        });
      }

      const tempPassword = randomTempPassword();
      const existing = await findAuthUser();

      let uid: string;

      if (existing) {
        uid = existing.uid;
        await auth.updateUser(uid, { password: tempPassword });
        // Anyone already signed in with the old password is signed out.
        await auth.revokeRefreshTokens(uid);
      } else {
        const created = await auth.createUser({
          email: targetEmail,
          password: tempPassword,
          displayName:
            typeof target.name === "string" ? target.name : undefined,
        });
        uid = created.uid;
      }

      await targetRef.update({
        firebaseUid: uid,
        mustChangePassword: true,
        passwordChangedAt: null,
        passwordResetAt: FieldValue.serverTimestamp(),
      });

      return res.status(200).json({ ok: true, email: targetEmail, tempPassword });
    }

    /*
     * 3b. SYNC STATUS -> sign-in enabled / disabled
     */
    const shouldDisable = target.status !== "active";

    if (shouldDisable && isSelf) {
      return res
        .status(400)
        .json({ error: "You can't deactivate your own account." });
    }

    const authUser = await findAuthUser();

    if (!authUser) {
      // Nothing to disable yet (a record that has never had a sign-in).
      return res.status(200).json({ ok: true, disabled: shouldDisable, hasSignIn: false });
    }

    await auth.updateUser(authUser.uid, { disabled: shouldDisable });

    if (shouldDisable) {
      await auth.revokeRefreshTokens(authUser.uid);
    }

    return res.status(200).json({ ok: true, disabled: shouldDisable, hasSignIn: true });
  } catch (error) {
    // Log the failure for the developer, never the request body or passwords.
    console.error(
      "admin-user-security error:",
      error instanceof Error ? error.message : error
    );

    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
}
