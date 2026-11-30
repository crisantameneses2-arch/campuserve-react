import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from "firebase/auth";
import { doc, serverTimestamp, updateDoc } from "firebase/firestore";

import { auth, db } from "../../firebase";

/* =========================================================
   Changing your OWN password.

   Used in two places:
     - the forced "choose your own password" screen shown after someone signs
       in with a temporary password an admin issued (App.tsx), and
     - Settings > Security for a signed-in student.

   Nobody, including admins, can read a password: Firebase keeps only a hash.
   Changing it also clears the account's mustChangePassword flag.
========================================================= */

/** Firebase's own minimum is 6; we ask for a little more. */
export const MIN_PASSWORD_LENGTH = 8;

/**
 * Returns a message describing the first problem with the new password, or
 * null when it is fine. Pass the current password to also reject re-using it.
 */
export function validateNewPassword(
  newPassword: string,
  confirmPassword: string,
  currentPassword?: string
): string | null {
  if (!newPassword) return "Please enter a new password.";

  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return `Your new password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }

  if (newPassword !== confirmPassword) return "The two passwords do not match.";

  if (currentPassword && newPassword === currentPassword) {
    return "Your new password must be different from your current password.";
  }

  return null;
}

/** Reads the `code` of a Firebase error without resorting to `any`. */
export function getErrorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }

  return undefined;
}

function friendlyError(code: string | undefined): string {
  switch (code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
      return "Your current password is incorrect.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a few minutes and try again.";
    case "auth/weak-password":
      return `Choose a stronger password (at least ${MIN_PASSWORD_LENGTH} characters).`;
    case "auth/requires-recent-login":
      return "For your security, please sign out, sign in again, and then retry.";
    case "auth/network-request-failed":
      return "Network problem. Check your connection and try again.";
    default:
      return "We couldn't change your password. Please try again.";
  }
}

/**
 * Verifies the current password again, sets the new one, and clears the
 * account's mustChangePassword flag. Throws an Error whose message is safe to
 * show to the person.
 */
export async function changeOwnPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const user = auth.currentUser;

  if (!user || !user.email) {
    throw new Error("Your sign-in session has ended. Please sign in again.");
  }

  try {
    await reauthenticateWithCredential(
      user,
      EmailAuthProvider.credential(user.email, currentPassword)
    );

    await updatePassword(user, newPassword);
  } catch (error) {
    throw new Error(friendlyError(getErrorCode(error)));
  }

  // The password is already changed at this point. If only the flag fails to
  // save, the person is simply asked once more at their next sign-in.
  try {
    await updateDoc(doc(db, "accounts", user.email.toLowerCase()), {
      mustChangePassword: false,
      passwordChangedAt: serverTimestamp(),
    });
  } catch (error) {
    console.warn("Password changed, but the account record was not updated:", error);
  }
}
