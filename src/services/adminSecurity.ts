import { auth } from "../../firebase";
import { API_BASE } from "./notifications";

/* =========================================================
   Admin-only account security actions.

   A browser can never set another person's password or disable their
   sign-in, so these call api/admin-user-security.ts, which checks that the
   caller is a signed-in, active admin and then uses the Firebase Admin SDK.
========================================================= */

async function callSecurityApi(
  action: "reset-password" | "sync-status",
  email: string
): Promise<Record<string, unknown>> {
  const token = await auth.currentUser?.getIdToken();

  if (!token) {
    throw new Error(
      "Your sign-in session could not be verified. Please sign out and sign in again."
    );
  }

  const response = await fetch(`${API_BASE}/api/admin-user-security`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ action, email }),
  });

  let body: Record<string, unknown> = {};
  try {
    body = await response.json();
  } catch {
    // Non-JSON error page; fall through to the generic message.
  }

  if (!response.ok) {
    throw new Error(
      typeof body.error === "string" && body.error
        ? body.error
        : `The request failed (HTTP ${response.status}).`
    );
  }

  return body;
}

/**
 * Gives the account a new random temporary password and signs it out
 * everywhere. Returns the password so the admin can pass it on. It is shown
 * once and never stored; the person must choose their own at next sign-in.
 */
export async function resetUserPassword(email: string): Promise<string> {
  const result = await callSecurityApi("reset-password", email);

  if (typeof result.tempPassword !== "string") {
    throw new Error("The server did not return a temporary password.");
  }

  return result.tempPassword;
}

/**
 * Makes the sign-in match the account's status: anything other than "active"
 * disables the login and ends open sessions; "active" turns it back on.
 */
export async function syncUserAccess(email: string): Promise<void> {
  await callSecurityApi("sync-status", email);
}
