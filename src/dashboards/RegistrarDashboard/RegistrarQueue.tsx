import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import {
  NO_SHOW_MINUTES,
  QUEUE_OFFICE_STATUS_LABELS,
  type QueueOffice,
  type QueueOfficeStatus,
} from "../../constants/queue";
import {
  QUEUE_PUBLIC_URL,
  queueCheckInUrl,
  subscribeToQueueOffice,
  type QueueOfficeState,
  type QueueTicket,
} from "../../services/queue";
import {
  callNextTicket,
  recallTicket,
  releaseTicket,
  renewQueueQr,
  returnTicketToLine,
  setQueueOfficeStatus,
  setTicketPriority,
  skipTicket,
  startServingTicket,
  subscribeToTodayTickets,
} from "../../services/queueStaff";
import { logRegistrarActivity } from "../../services/registrarWorkflow";

import "./RegistrarQueue.css";

/*
 * Registrar side of the smart queue.
 *
 * Call the next number, check the claim code the student shows plus their
 * school ID, then release. The Head of the Registrar can also print the QR
 * poster students scan to join the line, and renew it.
 *
 * The queue keeps its own state and subscriptions. It hands its pieces to
 * `children` so the dashboard can place them in its layout (the Overview
 * shows only the window; Pickup & Release shows everything).
 */

export type QueueParts = {
  /** Success or error message from the last queue action, or null. */
  feedback: ReactNode;
  /** Open / Busy / Break / Lunch / Closed switch. */
  officeStatus: ReactNode;
  numbers: {
    waiting: number;
    served: number;
    avgMinutes: number | null;
    /** Queue number at the window, or "—". */
    atWindow: string;
  };
  /** At the window: call the next number, check, release. */
  window: ReactNode;
  /** Next in line (priority lane), skipped and released numbers. */
  line: ReactNode;
  /** QR poster block, for the Head of the Registrar only. */
  poster: ReactNode | null;
  /** The poster dialog; place it outside cards that move on hover. */
  dialog: ReactNode;
};

type QueueRequest = {
  id: string;
  request_id: string;
  status?: string;
  claim_code?: string | null;
};

type Props = {
  registrarId: string;
  registrarName: string;
  /** Head of the Registrar: can print and renew the QR poster. */
  isHead: boolean;
  /** Every document request (the line serves the whole office). */
  requests: QueueRequest[];
  /** e.g. "Transcript of Records, Good Moral Certificate" */
  documentLabel: (requestId: string) => string;
  /** Called after documents are released, with the Release button's box. */
  onReleased?: (anchor: DOMRect) => void;
  children: (parts: QueueParts) => ReactNode;
};

const OFFICE: QueueOffice = "REGISTRAR";
const STATUS_OPTIONS: QueueOfficeStatus[] = ["OPEN", "BUSY", "BREAK", "LUNCH", "CLOSED"];

type Feedback = { tone: "success" | "error"; text: string } | null;

function millisOf(value: unknown): number | null {
  if (value && typeof (value as { toMillis?: () => number }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return null;
}

function timeOf(value: unknown) {
  const ms = millisOf(value);
  return ms
    ? new Date(ms).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })
    : "—";
}

function elapsed(fromMs: number | null, now: number) {
  if (!fromMs) return "";
  const seconds = Math.max(0, Math.floor((now - fromMs) / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

export default function RegistrarQueue({
  registrarId,
  registrarName,
  isHead,
  requests,
  documentLabel,
  onReleased,
  children,
}: Props) {
  const actor = useMemo(
    () => ({ id: registrarId, name: registrarName }),
    [registrarId, registrarName]
  );

  const [office, setOffice] = useState<QueueOfficeState | null>(null);
  const [tickets, setTickets] = useState<QueueTicket[]>([]);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [busy, setBusy] = useState("");
  const [now, setNow] = useState(() => Date.now());

  // At the window
  const [codeInput, setCodeInput] = useState("");
  const [codeChecked, setCodeChecked] = useState<string | null>(null);
  const [idChecked, setIdChecked] = useState(false);

  const [posterOpen, setPosterOpen] = useState(false);

  useEffect(() => {
    if (!feedback) return undefined;
    const timer = window.setTimeout(() => setFeedback(null), feedback.tone === "error" ? 6500 : 4500);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  useEffect(
    () =>
      subscribeToQueueOffice(OFFICE, setOffice, (error) =>
        setFeedback({ tone: "error", text: `Could not load the line: ${error.message}` })
      ),
    []
  );

  useEffect(
    () =>
      subscribeToTodayTickets(OFFICE, setTickets, (error) =>
        setFeedback({ tone: "error", text: `Could not load queue tickets: ${error.message}` })
      ),
    []
  );

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const byNumber = useMemo(
    () => new Map(tickets.map((ticket) => [ticket.queue_number, ticket])),
    [tickets]
  );

  const waiting = useMemo(
    () =>
      (office?.waiting || [])
        .map((number) => byNumber.get(number))
        .filter((ticket): ticket is QueueTicket => Boolean(ticket && ticket.status === "WAITING")),
    [office, byNumber]
  );

  const current =
    tickets.find((ticket) => ticket.id === office?.now_serving_ticket_id) ||
    tickets.find((ticket) => ticket.status === "CALLED" || ticket.status === "SERVING") ||
    null;
  const currentActive = current && (current.status === "CALLED" || current.status === "SERVING");

  const skipped = tickets.filter((ticket) => ticket.status === "SKIPPED");
  const done = tickets.filter((ticket) => ticket.status === "DONE");

  // Reset the window checks when a different student is called.
  const currentId = currentActive ? current?.id : null;
  useEffect(() => {
    setCodeInput("");
    setCodeChecked(null);
    setIdChecked(false);
  }, [currentId]);

  /* A ticket only exists after the student scanned the office QR code while
     signed in, and it already holds their claim codes. So the scan itself
     confirms the claim code: the window only has to check the school ID. */
  const qrConfirmedCodes = (current?.claim_codes || []).map(String).filter(Boolean);
  const claimCodeConfirmed = Boolean(codeChecked) || qrConfirmedCodes.length > 0;

  const requestsById = useMemo(
    () => new Map(requests.map((request) => [request.request_id, request])),
    [requests]
  );

  const status = office?.status || "OPEN";

  async function run(label: string, action: () => Promise<void>) {
    setBusy(label);
    setFeedback(null);
    try {
      await action();
    } catch (error) {
      setFeedback({
        tone: "error",
        text: error instanceof Error ? error.message : "Something went wrong. Please try again.",
      });
    } finally {
      setBusy("");
    }
  }

  const log = (action: string, description: string, requestId?: string) =>
    logRegistrarActivity(actor, action, description, requestId).catch((error) =>
      console.warn("Could not record queue activity:", error)
    );

  /* ---------- actions ---------- */

  const handleStatus = (next: QueueOfficeStatus) =>
    run("status", async () => {
      await setQueueOfficeStatus(OFFICE, next, actor);
      void log("QUEUE_STATUS", `Set the Registrar queue to ${QUEUE_OFFICE_STATUS_LABELS[next]}.`);
    });

  const handleCallNext = () =>
    run("call", async () => {
      const called = await callNextTicket(OFFICE, tickets, actor);
      setFeedback({ tone: "success", text: `Called ${called.queue_number} (${called.student_name}).` });
      void log("QUEUE_CALL", `Called queue number ${called.queue_number}.`, called.request_ids?.[0]);
    });

  const handleRecall = (ticket: QueueTicket) =>
    run("recall", async () => {
      await recallTicket(ticket, actor);
      setFeedback({ tone: "success", text: `Called ${ticket.queue_number} again.` });
    });

  const handleSkip = (ticket: QueueTicket) =>
    run("skip", async () => {
      await skipTicket(OFFICE, ticket, actor);
      setFeedback({ tone: "success", text: `${ticket.queue_number} was marked as a no-show.` });
      void log("QUEUE_SKIP", `Skipped queue number ${ticket.queue_number} (no-show).`, ticket.request_ids?.[0]);
    });

  const handleReturn = (ticket: QueueTicket) =>
    run(`return-${ticket.id}`, async () => {
      await returnTicketToLine(OFFICE, ticket);
      setFeedback({ tone: "success", text: `${ticket.queue_number} is back at the end of the line.` });
    });

  const handlePriority = (ticket: QueueTicket) =>
    run(`priority-${ticket.id}`, async () => {
      await setTicketPriority(OFFICE, ticket, !ticket.priority);
      setFeedback({
        tone: "success",
        text: ticket.priority
          ? `${ticket.queue_number} is no longer in the priority lane.`
          : `${ticket.queue_number} moved to the priority lane.`,
      });
    });

  const handleVerify = (ticket: QueueTicket) => {
    const code = codeInput.trim().toUpperCase();
    if (!code) return;
    const match = (ticket.claim_codes || []).find(
      (item) => String(item).trim().toUpperCase() === code
    );

    if (!match) {
      setCodeChecked(null);
      setFeedback({
        tone: "error",
        text: `That code doesn't match ${ticket.queue_number}'s claim code. Ask the student to show their claim stub.`,
      });
      return;
    }

    setCodeChecked(match);
    setFeedback(null);
    if (ticket.status === "CALLED") void startServingTicket(ticket, actor);
  };

  const handleRelease = (ticket: QueueTicket, anchor?: DOMRect) =>
    run("release", async () => {
      const released = await releaseTicket(OFFICE, ticket, actor);
      setFeedback({
        tone: "success",
        text: `Released ${released.join(", ")} to ${ticket.student_name}. ${ticket.queue_number} is done.`,
      });
      if (anchor) onReleased?.(anchor);
      released.forEach((requestId) =>
        void log(
          "DOCUMENT_RELEASED",
          `Released ${requestId} at the window (queue number ${ticket.queue_number}).`,
          requestId
        )
      );
    });

  /* ---------- render ---------- */

  const calledMs = current ? millisOf(current.called_at) : null;
  const noShowSuggested =
    current?.status === "CALLED" && calledMs !== null && now - calledMs > NO_SHOW_MINUTES * 60000;

  const docStatusText = (status: string) => {
    if (status === "READY_FOR_PICKUP") return "Ready";
    if (status === "PROCESSING") return "Not ready yet";
    if (status === "COMPLETED") return "Picked up";
    if (status === "EXPIRED") return "Lapsed";
    return status ? status.replace(/_/g, " ").toLowerCase() : "Unknown";
  };

  const feedbackNode = feedback ? (
    <div
      className={`rgx-alert rgx-alert--${feedback.tone}`}
      role={feedback.tone === "error" ? "alert" : "status"}
      aria-live={feedback.tone === "error" ? "assertive" : "polite"}
    >
      <span>{feedback.text}</span>
      <button type="button" className="rgx-alert__close" onClick={() => setFeedback(null)} aria-label="Dismiss">×</button>
    </div>
  ) : null;

  const officeStatus = (
    <div className="rq-status" role="group" aria-label="Office status">
      {STATUS_OPTIONS.map((option) => (
        <button
          key={option}
          type="button"
          className={`rq-status__btn rq-status__btn--${option.toLowerCase()}${status === option ? " is-active" : ""}`}
          aria-pressed={status === option}
          disabled={busy === "status"}
          onClick={() => status !== option && handleStatus(option)}
        >
          {QUEUE_OFFICE_STATUS_LABELS[option]}
        </button>
      ))}
    </div>
  );

  const windowNode = (
    <div className="rq-window">
      <div className="rq-window__head">
        <h2 className="rgx-card__title">At the window</h2>
        <span className="rgx-live">LIVE</span>
      </div>

      {!currentActive || !current ? (
        <div className="rq-idle">
          <span className="rq-label">Next in line</span>
          <strong className="rq-big rq-big--muted">{waiting[0]?.queue_number || "—"}</strong>
          {waiting[0] && (
            <span className="rgx-muted">
              {waiting[0].student_name}
              {waiting[0].priority ? " · Priority" : ""}
            </span>
          )}
          <button
            type="button"
            className="rgx-btn rgx-btn--primary rgx-btn--block"
            disabled={!waiting.length || busy === "call"}
            onClick={handleCallNext}
          >
            {busy === "call" ? "Calling…" : waiting.length ? `Call ${waiting[0].queue_number}` : "No one is waiting"}
          </button>
          {status !== "OPEN" && status !== "BUSY" && (
            <p className="rgx-muted-sm">
              The office is set to {QUEUE_OFFICE_STATUS_LABELS[status]}. Students can still see the line.
            </p>
          )}
        </div>
      ) : (
        <div className="rq-current">
          <div className={`rq-ticket rq-ticket--${current.status.toLowerCase()}`}>
            <span className="rq-label">{current.status === "CALLED" ? "Called" : "Being served"}</span>
            <strong className="rq-big">{current.queue_number}</strong>
            <span>
              {current.status === "CALLED"
                ? `Waiting for the student · ${elapsed(calledMs, now)}`
                : "At the window"}
              {current.call_count && current.call_count > 1 ? ` · called ${current.call_count}×` : ""}
            </span>
          </div>

          <div className="rq-student">
            <strong>{current.student_name || "Student"}</strong>
            <span>Student ID {current.student_id}</span>
            {current.priority && <span className="rq-tag">Priority lane</span>}
          </div>

          <ul className="rq-docs">
            {(current.request_ids || []).map((requestId) => {
              const request = requestsById.get(requestId);
              const requestStatus = String(request?.status || "").toUpperCase();
              const ready = requestStatus === "READY_FOR_PICKUP";
              return (
                <li key={requestId}>
                  <div>
                    <strong>{documentLabel(requestId) || "Document request"}</strong>
                    <small>{requestId}</small>
                  </div>
                  <span className={`rq-doc-status${ready ? " is-ready" : ""}`}>
                    <span aria-hidden="true">{ready ? "✓" : "○"}</span>
                    {docStatusText(requestStatus)}
                  </span>
                </li>
              );
            })}
          </ul>

          {/* Step 1: claim code */}
          <div className="rq-check">
            <label htmlFor="rq-claim-code" className="rq-label">
              {qrConfirmedCodes.length > 0 ? "1 · Claim code" : "1 · Claim code the student shows"}
            </label>
            {codeChecked ? (
              <p className="rq-ok">✓ {codeChecked} matches</p>
            ) : qrConfirmedCodes.length > 0 ? (
              <p className="rq-ok">
                ✓ Confirmed by QR check-in ({qrConfirmedCodes.join(", ")}). No need to type the claim code.
              </p>
            ) : (
              <div className="rq-code-row">
                <input
                  id="rq-claim-code"
                  className="rgx-input"
                  type="text"
                  value={codeInput}
                  placeholder="Type the claim code"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  onChange={(event) => setCodeInput(event.target.value.replace(/\s/g, "").toUpperCase())}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      handleVerify(current);
                    }
                  }}
                />
                <button
                  type="button"
                  className="rgx-btn"
                  disabled={!codeInput.trim()}
                  onClick={() => handleVerify(current)}
                >
                  Check
                </button>
              </div>
            )}
          </div>

          {/* Step 2: school ID */}
          <label className="rq-check rq-id">
            <input
              type="checkbox"
              checked={idChecked}
              onChange={(event) => {
                setIdChecked(event.target.checked);
                // The student is at the window: mark the number as being served.
                if (event.target.checked && current.status === "CALLED") {
                  void startServingTicket(current, actor);
                }
              }}
            />
            <span>
              <span className="rq-label">2 · School ID</span>
              I checked the student's ID and it matches {current.student_name || "the student"}.
            </span>
          </label>

          <button
            type="button"
            className="rgx-btn rgx-btn--primary rgx-btn--block"
            disabled={!claimCodeConfirmed || !idChecked || busy === "release"}
            onClick={(event) => handleRelease(current, event.currentTarget.getBoundingClientRect())}
          >
            {busy === "release" ? "Releasing…" : "Release documents"}
          </button>

          <div className="rq-secondary">
            {current.status === "CALLED" && (
              <button
                type="button"
                className="rgx-btn rgx-btn--sm"
                disabled={busy === "recall"}
                onClick={() => handleRecall(current)}
              >
                Call again
              </button>
            )}
            <button
              type="button"
              className={`rgx-btn rgx-btn--sm rq-skip${noShowSuggested ? " is-suggested" : ""}`}
              disabled={busy === "skip"}
              onClick={() => handleSkip(current)}
            >
              Skip (no-show)
            </button>
          </div>
          {noShowSuggested && (
            <p className="rgx-muted-sm">
              It's been over {NO_SHOW_MINUTES} minutes. If the student isn't here, skip them and call the next number.
            </p>
          )}
        </div>
      )}
    </div>
  );

  const lineNode = (
    <div className="rq-line">
      <div className="rgx-card__head">
        <h2 className="rgx-card__title">Next in line <span className="rgx-count">{waiting.length}</span></h2>
        <span className="rgx-muted-sm">Priority lane: PWD, senior citizen or pregnant</span>
      </div>
      {waiting.length === 0 ? (
        <p className="rgx-empty-line">No one is waiting.</p>
      ) : (
        <div className="rgx-table-wrap">
          <table className="rgx-table rq-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Number</th>
                <th>Student</th>
                <th>Docs</th>
                <th>Checked in</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {waiting.map((ticket, index) => (
                <tr key={ticket.id}>
                  <td>{index + 1}</td>
                  <td>
                    <strong className="rq-mono">{ticket.queue_number}</strong>
                    {ticket.priority && <span className="rq-tag">Priority</span>}
                  </td>
                  <td>
                    {ticket.student_name}
                    <small className="rq-sub">{ticket.student_id}</small>
                  </td>
                  <td>{ticket.request_ids?.length || 0}</td>
                  <td>{timeOf(ticket.checked_in_at)}</td>
                  <td>
                    <button
                      type="button"
                      className="rgx-btn rgx-btn--sm"
                      disabled={busy === `priority-${ticket.id}`}
                      onClick={() => handlePriority(ticket)}
                      title="PWD, senior citizen or pregnant"
                    >
                      {ticket.priority ? "Remove priority" : "Priority"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="rq-sublists">
        <div>
          <h3 className="rgx-section-label">Skipped today ({skipped.length})</h3>
          {skipped.length === 0 ? (
            <p className="rgx-empty-line">No skipped numbers.</p>
          ) : (
            <ul className="rq-list">
              {skipped.map((ticket) => (
                <li key={ticket.id}>
                  <span>
                    <strong className="rq-mono">{ticket.queue_number}</strong> {ticket.student_name}
                  </span>
                  <button
                    type="button"
                    className="rgx-btn rgx-btn--sm"
                    disabled={busy === `return-${ticket.id}`}
                    onClick={() => handleReturn(ticket)}
                  >
                    Back in line
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3 className="rgx-section-label">Released today ({done.length})</h3>
          {done.length === 0 ? (
            <p className="rgx-empty-line">Nothing released from the queue yet.</p>
          ) : (
            <ul className="rq-list">
              {done.slice(-8).reverse().map((ticket) => (
                <li key={ticket.id}>
                  <span>
                    <strong className="rq-mono">{ticket.queue_number}</strong> {ticket.student_name}
                  </span>
                  <small className="rgx-muted-sm">{(ticket.request_ids || []).join(", ")}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );

  const posterNode = isHead ? (
    <div className="rq-poster-block">
      <svg className="rq-poster-block__icon" viewBox="0 0 64 64" aria-hidden="true">
        <rect x="6" y="6" width="20" height="20" rx="4" />
        <rect x="38" y="6" width="20" height="20" rx="4" />
        <rect x="6" y="38" width="20" height="20" rx="4" />
        <path d="M38 38h8v8h-8zM50 38h8M38 50v8M46 54h12v-4" />
      </svg>
      <div>
        <h2 className="rgx-card__title">Queue QR poster</h2>
        <p className="rgx-muted">
          Students scan the posted QR code with their phone camera to get a queue number. They log in with their CampuServe account if asked.
        </p>
        <button type="button" className="rgx-btn" onClick={() => setPosterOpen(true)}>
          Print queue QR
        </button>
      </div>
    </div>
  ) : null;

  const dialogNode = posterOpen && isHead ? (
    <QueuePosterDialog
      office={office}
      actor={actor}
      onClose={() => setPosterOpen(false)}
      onRenewed={() => {
        void log("QUEUE_QR_RENEWED", "Generated a new Registrar queue QR poster.");
      }}
    />
  ) : null;

  return (
    <>
      {children({
        feedback: feedbackNode,
        officeStatus,
        numbers: {
          waiting: waiting.length,
          served: office?.served_count ?? done.length,
          avgMinutes: office?.avg_service_minutes || null,
          atWindow: currentActive && current ? current.queue_number : "—",
        },
        window: windowNode,
        line: lineNode,
        poster: posterNode,
        dialog: dialogNode,
      })}
    </>
  );
}

/* =========================================
   QR POSTER (Head of the Registrar)
========================================= */

function QueuePosterDialog({
  office,
  actor,
  onClose,
  onRenewed,
}: {
  office: QueueOfficeState | null;
  actor: { id: string; name: string };
  onClose: () => void;
  onRenewed: () => void;
}) {
  const token = office?.qr_token || "";
  const link = token ? queueCheckInUrl(OFFICE, token, QUEUE_PUBLIC_URL) : "";

  const [image, setImage] = useState("");
  const [qrError, setQrError] = useState("");
  const [confirmRenew, setConfirmRenew] = useState(false);
  const [renewing, setRenewing] = useState(false);
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    if (!link) {
      setImage("");
      return;
    }

    let cancelled = false;
    import("qrcode")
      .then((QRCode) =>
        QRCode.toDataURL(link, {
          width: 900,
          margin: 1,
          errorCorrectionLevel: "M",
          color: { dark: "#0f2f57", light: "#ffffff" },
        })
      )
      .then((url) => {
        if (!cancelled) setImage(url);
      })
      .catch((error) => {
        console.warn("Could not draw the QR code:", error);
        if (!cancelled) setQrError("Could not draw the QR code. Run npm install, then reload.");
      });

    return () => {
      cancelled = true;
    };
  }, [link]);

  // Print only the poster.
  useEffect(() => {
    if (!printing) return;
    document.body.classList.add("rq-printing");
    const done = () => {
      document.body.classList.remove("rq-printing");
      setPrinting(false);
    };
    window.addEventListener("afterprint", done, { once: true });
    const timer = window.setTimeout(() => window.print(), 150);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", done);
      document.body.classList.remove("rq-printing");
    };
  }, [printing]);

  async function handleRenew() {
    setRenewing(true);
    try {
      await renewQueueQr(OFFICE, actor);
      onRenewed();
      setConfirmRenew(false);
    } catch (error) {
      setQrError(error instanceof Error ? error.message : "Could not generate a new QR code.");
    } finally {
      setRenewing(false);
    }
  }

  const generatedMs = millisOf(office?.qr_generated_at);
  const generatedText = generatedMs
    ? new Date(generatedMs).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" })
    : "";

  const poster = (
    <div className="rq-poster">
      <p className="rq-poster__brand">CAMPUSERVE · PANGASINAN STATE UNIVERSITY</p>
      <h2>Registrar's Office</h2>
      <p className="rq-poster__lead">Scan to get your queue number</p>
      {image ? <img src={image} alt="Queue check-in QR code" /> : <div className="rq-poster__blank" />}
      <ol>
        <li>Scan with your phone camera, or tap <b>Scan QR code</b> in CampuServe → Queue.</li>
        <li>Log in with your CampuServe account if asked.</li>
        <li>Wait anywhere. Your phone shows your place in line and tells you when it's your turn.</li>
      </ol>
      <p className="rq-poster__note">
        Only on your claiming date and period. Bring your claim code and school ID.
      </p>
    </div>
  );

  return (
    <div className="rq-dialog-backdrop" role="presentation" onClick={onClose}>
      <div
        className="rq-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Queue QR poster"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="rq-dialog__head">
          <h3>Queue QR poster</h3>
          <button type="button" className="rq-close" onClick={onClose} aria-label="Close">×</button>
        </div>

        {!token ? (
          <div className="rq-dialog__empty">
            <p>
              There's no poster yet. Until you generate one, students can check in with any queue QR link.
              Once generated, only this poster's QR code works.
            </p>
            <button type="button" className="rgx-btn rgx-btn--primary" disabled={renewing} onClick={handleRenew}>
              {renewing ? "Generating…" : "Generate QR poster"}
            </button>
          </div>
        ) : (
          <>
            <div className="rq-dialog__preview">{poster}</div>

            <p className="rgx-muted-sm rq-dialog__meta">
              {generatedText && <>Generated {generatedText}{office?.qr_generated_by_name ? ` by ${office.qr_generated_by_name}` : ""}. </>}
              Links to {QUEUE_PUBLIC_URL.replace(/^https?:\/\//, "")}.
            </p>

            {qrError && <div className="rgx-alert rgx-alert--error"><span>{qrError}</span></div>}

            {confirmRenew ? (
              <div className="rq-renew">
                <p>
                  <strong>Generate a new QR code?</strong> Posters already printed, and photos of them, will stop
                  working right away. Print and post the new one.
                </p>
                <div className="rq-dialog__actions">
                  <button type="button" className="rgx-btn rgx-btn--danger" disabled={renewing} onClick={handleRenew}>
                    {renewing ? "Generating…" : "Yes, generate new QR"}
                  </button>
                  <button type="button" className="rgx-btn" disabled={renewing} onClick={() => setConfirmRenew(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="rq-dialog__actions">
                <button type="button" className="rgx-btn rgx-btn--primary" disabled={!image} onClick={() => setPrinting(true)}>
                  Print poster
                </button>
                {image && (
                  <a className="rgx-btn rq-download" href={image} download="campuserve-registrar-queue-qr.png">
                    Download QR image
                  </a>
                )}
                <button type="button" className="rgx-btn" onClick={() => setConfirmRenew(true)}>
                  Generate new QR
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {printing && createPortal(<div className="rq-print-root">{poster}</div>, document.body)}
    </div>
  );
}
