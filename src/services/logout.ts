import { signOut } from "firebase/auth";
import { auth } from "../../firebase";

/**
 * Signs out and returns to the login screen.
 *
 * App's onAuthStateChanged listener clears a Firebase-backed account on
 * sign-out, but the testing-only dashboard shortcuts have no Firebase session
 * to sign out of. Reloading at the root clears every kind of session and also
 * resets the URL (e.g. away from /admin), then shows the login page.
 */
export async function logout() {
  try {
    await signOut(auth);
  } catch (error) {
    // Even if Firebase sign-out fails (e.g. offline), still leave the dashboard.
    console.warn("Sign-out failed:", error);
  }

  window.location.replace("/");
}
