import { auth } from "../../firebase";
import { API_BASE } from "./notifications";

export async function clearAllDocumentRequests(): Promise<void> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error("Your sign-in session could not be verified. Please sign out and sign in again.");
  }

  const response = await fetch(`${API_BASE}/api/registrar-request-cleanup`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ confirmation: "DELETE ALL DOCUMENT REQUESTS" }),
  });

  let body: Record<string, unknown> = {};
  try {
    body = await response.json();
  } catch {
    // A generic error below is more useful than exposing an HTML response.
  }

  if (!response.ok) {
    throw new Error(
      typeof body.error === "string" && body.error
        ? body.error
        : `Cleanup failed (HTTP ${response.status}).`,
    );
  }
}
