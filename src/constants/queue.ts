/*
 * Smart queuing settings (student side).
 *
 * A printed QR code at the office opens:
 *   https://campuserve-react.vercel.app/student/queue?checkin=REGISTRAR
 * The student signs in if needed, and CampuServe gives them a queue number.
 */

export type QueueOffice = "REGISTRAR";

export const QUEUE_OFFICES: Record<
  QueueOffice,
  { name: string; prefix: string }
> = {
  REGISTRAR: { name: "Registrar's Office", prefix: "R" },
};

/** Office status the staff side will set. Until then the office counts as OPEN. */
export type QueueOfficeStatus = "OPEN" | "BREAK" | "LUNCH" | "BUSY" | "CLOSED";

export const QUEUE_OFFICE_STATUS_LABELS: Record<QueueOfficeStatus, string> = {
  OPEN: "Open now",
  BREAK: "On break",
  LUNCH: "Lunch break",
  BUSY: "Busy",
  CLOSED: "Closed",
};

/** A ticket's place in the line. The Registrar side will set CALLED, SERVING, SKIPPED and DONE. */
export type QueueTicketStatus =
  | "WAITING"
  | "CALLED"
  | "SERVING"
  | "SKIPPED"
  | "DONE"
  | "LEFT";

export const ACTIVE_QUEUE_STATUSES: QueueTicketStatus[] = [
  "WAITING",
  "CALLED",
  "SERVING",
];

/*
 * TESTING: when true, students can only check in on their claim date and
 * during their AM/PM period. Set to false to test check-in on any day.
 */
export const ENFORCE_QUEUE_SCHEDULE = true;

/** Used for the "about N minutes" estimate until the Registrar side records real times. */
export const DEFAULT_SERVICE_MINUTES = 5;

/** "Almost your turn" shows when this many people or fewer are ahead. */
export const NEAR_TURN_AHEAD = 2;

/**
 * Site the printed QR poster points to. On the local dev server the poster
 * still points to the live site (same Firebase project), so a poster printed
 * while testing keeps working. VITE_PUBLIC_APP_URL can override it.
 */
export const QUEUE_PUBLIC_URL: string =
  import.meta.env.VITE_PUBLIC_APP_URL ??
  (import.meta.env.DEV ? "https://campuserve-react.vercel.app" : window.location.origin);

/** After this many minutes without the student, the window suggests skipping. */
export const NO_SHOW_MINUTES = 5;
