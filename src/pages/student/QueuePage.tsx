import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";

import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import {
  NEAR_TURN_AHEAD,
  QUEUE_OFFICES,
  QUEUE_OFFICE_STATUS_LABELS,
  type QueueOffice,
} from "../../constants/queue";
import { useQueue } from "../../hooks/useQueue";
import QueueScanner from "../../components/queue/QueueScanner";
import {
  subscribeToDocumentRequestDetails,
  subscribeToStudentDocumentRequests,
} from "../../services/documentRequests";
import {
  checkInBlocker,
  checkInToQueue,
  leaveQueue,
} from "../../services/queue";

import "./QueuePage.css";

/*
 * Smart queue (student side).
 *
 * The student scans the printed QR code at the office, which opens
 * /student/queue?checkin=REGISTRAR. This page checks them in once, then
 * shows their number and the live line. Only numbers are shown for other
 * students, never names.
 */

type Props = {
  studentId: string;
  studentName: string;
  /** Set when the page was opened from the office QR code. */
  checkInOffice: QueueOffice | null;
  /** The `key` from that QR code. */
  checkInKey: string;
  /** Called once the check-in from the QR code has been handled. */
  onCheckInHandled: () => void;
  /** Optional: shows a "View my claim stub" link when given. */
  onOpenClaimStub?: () => void;
  /**
   * Compact: only the student's own number or the Scan QR code button, with
   * no live line. Used at the top of a document's claim stub.
   */
  compact?: boolean;
  /**
   * Track only: the student's number and the live line, nothing to change.
   * Getting a number (Scan QR code) and leaving the line happen on the
   * document's claim stub in Claim & Release.
   */
  trackOnly?: boolean;
  /** In compact mode, the document whose stub is open (for its schedule hint). */
  requestId?: string;
};

const OFFICE: QueueOffice = "REGISTRAR";
const LINE_PREVIEW = 15;

type Banner = { tone: "ok" | "info" | "error"; text: string } | null;

export default function QueuePage({
  studentId,
  studentName,
  checkInOffice,
  checkInKey,
  onCheckInHandled,
  onOpenClaimStub,
  compact = false,
  trackOnly = false,
  requestId,
}: Props) {
  const { t } = useStudentTranslation();
  const queue = useQueue(OFFICE, studentId);
  const { ticket, office, ahead, waitMinutes, inLine } = queue;

  const [requests, setRequests] = useState<Record<string, unknown>[]>([]);
  const [requestsLoaded, setRequestsLoaded] = useState(false);
  const [names, setNames] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<Banner>(null);
  const [checkingIn, setCheckingIn] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const checkInStarted = useRef(false);

  /* ---------- the student's documents ---------- */

  useEffect(() => {
    if (!studentId) {
      setRequests([]);
      setRequestsLoaded(true);
      return;
    }

    return subscribeToStudentDocumentRequests(studentId, (rows) => {
      setRequests(rows);
      setRequestsLoaded(true);
    });
  }, [studentId]);

  const ready = useMemo(
    () =>
      requests.filter(
        (row) =>
          String(row.status || "").toUpperCase() === "READY_FOR_PICKUP" &&
          row.claim_code &&
          row.request_id
      ),
    [requests]
  );

  const claimableToday = useMemo(
    () => ready.filter((row) => !checkInBlocker(row)),
    [ready]
  );

  // Document names, e.g. "Good Moral Certificate".
  const claimableIds = claimableToday.map((row) => String(row.request_id)).join("|");

  useEffect(() => {
    if (!claimableIds) return;

    const unsubscribers = claimableIds.split("|").map((requestId) =>
      subscribeToDocumentRequestDetails(requestId, (details) => {
        const label = details
          .map((detail) => {
            const type = String(detail.document_type || "");
            const custom = String(detail.custom_document_name || "");
            return type === "Others" ? custom || "Other document" : type;
          })
          .filter(Boolean)
          .join(", ");

        setNames((previous) => ({ ...previous, [requestId]: label }));
      })
    );

    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [claimableIds]);

  /* ---------- check in once, after scanning the QR code ---------- */

  // Used by the QR link (opened from the phone's camera app) and the in-app scanner.
  const startCheckIn = useCallback(
    async (office: string, qrKey: string) => {
      if (office !== OFFICE) {
        setBanner({ tone: "error", text: t("This QR code isn't for a CampuServe office queue.") });
        return;
      }

      if (ready.length === 0) {
        setBanner({
          tone: "error",
          text: t("You have no documents ready for claiming, so you can't get a queue number yet."),
        });
        return;
      }

      setCheckingIn(true);
      setBanner(null);

      try {
        const result = await checkInToQueue({
          office: OFFICE,
          studentId,
          studentName,
          requestIds: ready.map((row) => String(row.request_id)),
          qrKey,
        });

        setBanner(
          result.alreadyInLine
            ? { tone: "info", text: t("You're already in line as {number}.", { number: result.ticket_number }) }
            : { tone: "ok", text: t("You're checked in! Your number is {number}.", { number: result.ticket_number }) }
        );
      } catch (error) {
        setBanner({
          tone: "error",
          text: t(error instanceof Error ? error.message : "Check-in failed. Please scan the QR code again."),
        });
      } finally {
        setCheckingIn(false);
      }
    },
    [ready, studentId, studentName, t]
  );

  // Opened from the printed QR code: check in once the data has loaded.
  useEffect(() => {
    if (!checkInOffice || checkInStarted.current) return;
    if (queue.loading || !requestsLoaded) return;

    checkInStarted.current = true;
    void startCheckIn(checkInOffice, checkInKey).finally(onCheckInHandled);
  }, [checkInOffice, checkInKey, queue.loading, requestsLoaded, startCheckIn, onCheckInHandled]);

  function handleScanned(office: string, key: string) {
    setScanning(false);
    void startCheckIn(office, key);
  }

  /* ---------- buzz the phone when the turn is close ---------- */

  const alertKey =
    ticket?.status === "CALLED"
      ? `called-${ticket.queue_number}`
      : ticket?.status === "WAITING" && ahead !== null && ahead <= NEAR_TURN_AHEAD
        ? `near-${ticket.queue_number}-${ahead === 0 ? "next" : "close"}`
        : "";
  const lastAlert = useRef("");

  useEffect(() => {
    if (!alertKey || alertKey === lastAlert.current) return;
    lastAlert.current = alertKey;

    try {
      navigator.vibrate?.(alertKey.startsWith("called") ? [300, 150, 300, 150, 300] : [200, 100, 200]);
    } catch {
      // Vibration isn't available on every phone.
    }
  }, [alertKey]);

  // Show the turn in the browser tab title too.
  useEffect(() => {
    if (!alertKey) return;
    const original = document.title;
    document.title = alertKey.startsWith("called")
      ? `🔔 ${t("Your turn!")} · CampuServe`
      : `⏳ ${t("Almost your turn")} · CampuServe`;
    return () => {
      document.title = original;
    };
  }, [alertKey, t]);

  /* ---------- leave the line ---------- */

  async function handleLeave() {
    setLeaving(true);
    try {
      await leaveQueue(OFFICE, studentId);
      setBanner({ tone: "info", text: t("You left the line. Scan the QR code at the office to get a new number.") });
    } catch (error) {
      setBanner({
        tone: "error",
        text: t(error instanceof Error ? error.message : "We couldn't take you out of the line. Please try again."),
      });
    } finally {
      setLeaving(false);
      setConfirmLeave(false);
    }
  }

  /* ---------- what to tell the student ---------- */

  const officeName = t(QUEUE_OFFICES[OFFICE].name);
  const officeStatus = office?.status || "OPEN";
  const waitingLine = office?.waiting || [];

  function turnMessage(): { title: string; text: string; tone: "calm" | "near" | "now" } {
    if (!ticket) return { title: "", text: "", tone: "calm" };

    if (ticket.status === "CALLED") {
      return {
        title: t("It's your turn!"),
        text: t("Go to the Registrar's window now and show your claim code."),
        tone: "now",
      };
    }
    if (ticket.status === "SERVING") {
      return {
        title: t("You're at the window"),
        text: t("The Registrar is preparing your documents."),
        tone: "now",
      };
    }
    if (ahead === 0) {
      return {
        title: t("You're next!"),
        text: t("Stay right by the Registrar's window."),
        tone: "near",
      };
    }
    if (ahead !== null && ahead <= NEAR_TURN_AHEAD) {
      return {
        title: t("Almost your turn"),
        text: t("Head back to the Registrar's office now."),
        tone: "near",
      };
    }
    return {
      title: t("You're in line"),
      text: t("You can wait anywhere on campus. This page updates by itself."),
      tone: "calm",
    };
  }

  const turn = turnMessage();

  return (
    <section className={`squ${compact ? " squ--compact" : ""}`} aria-label={t("Queue")}>
      {banner && (
        <div className={`squ-banner squ-banner--${banner.tone}`} role="status">
          {banner.text}
        </div>
      )}

      {checkingIn && (
        <div className="squ-banner squ-banner--info" role="status">
          {t("Checking you in…")}
        </div>
      )}

      <div className={compact ? "squ-compact" : "squ-grid"}>
        {/* ===== Your number ===== */}

        <div className={compact ? "squ-mine" : "squ-card squ-mine"}>
          {queue.loading ? (
            <p className="squ-muted">{t("Loading the line…")}</p>
          ) : inLine && ticket ? (
            <>
              <div className={`squ-ticket squ-ticket--${turn.tone}`}>
                <span className="squ-label">{t("YOUR QUEUE NUMBER")}</span>
                <strong className="squ-number" aria-live="polite">
                  {ticket.queue_number}
                </strong>
                <span className="squ-turn">
                  <strong>{turn.title}</strong>
                  <span>{turn.text}</span>
                </span>
              </div>

              <dl className="squ-stats">
                <div>
                  <dt>{t("Now serving")}</dt>
                  <dd>{office?.now_serving || "—"}</dd>
                </div>
                <div>
                  <dt>{t("Ahead of you")}</dt>
                  <dd>{ticket.status === "WAITING" && ahead !== null ? ahead : "—"}</dd>
                </div>
                <div>
                  <dt>{t("Estimated wait")}</dt>
                  <dd>
                    {ticket.status !== "WAITING" || waitMinutes === null
                      ? "—"
                      : waitMinutes === 0
                        ? t("Any minute")
                        : t("~{minutes} min", { minutes: waitMinutes })}
                  </dd>
                </div>
              </dl>

              {!compact && (
              <div className="squ-codes">
                <span className="squ-label">
                  {t(ticket.claim_codes.length === 1 ? "CLAIM CODE" : "CLAIM CODES")}
                </span>
                <div className="squ-codes__list">
                  {ticket.claim_codes.map((code) => (
                    <span key={code} className="squ-code">{code}</span>
                  ))}
                </div>
                <p className="squ-muted">
                  {t("Show your claim code and your valid student ID at the window.")}
                </p>
              </div>
              )}

              {ticket.status === "WAITING" && !trackOnly && (
                <div className="squ-leave">
                  {confirmLeave ? (
                    <>
                      <span>{t("Leave the line? You'll lose your number.")}</span>
                      <div className="squ-leave__actions">
                        <button
                          type="button"
                          className="squ-btn squ-btn--danger"
                          disabled={leaving}
                          onClick={handleLeave}
                        >
                          {leaving ? t("Leaving…") : t("Yes, leave")}
                        </button>
                        <button
                          type="button"
                          className="squ-btn squ-btn--ghost"
                          disabled={leaving}
                          onClick={() => setConfirmLeave(false)}
                        >
                          {t("Stay in line")}
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="squ-btn squ-btn--ghost"
                      onClick={() => setConfirmLeave(true)}
                    >
                      {t("Leave the line")}
                    </button>
                  )}
                </div>
              )}
            </>
          ) : trackOnly ? (
            <NotTracking
              ticketStatus={ticket?.status ?? null}
              onOpenClaimStub={onOpenClaimStub}
            />
          ) : (
            scanning ? (
              <QueueScanner onScan={handleScanned} onClose={() => setScanning(false)} />
            ) : (
              <NotInLine
                onStartScan={() => {
                  setBanner(null);
                  setScanning(true);
                }}
                checkingIn={checkingIn}
                ticketStatus={ticket?.status ?? null}
                readyCount={ready.length}
                claimable={claimableToday.map((row) => ({
                  id: String(row.request_id),
                  name: names[String(row.request_id)] || t("Document request"),
                }))}
                firstBlocker={ready.length > 0 ? checkInBlocker(ready[0]) : null}
                onOpenClaimStub={onOpenClaimStub}
                compact={compact}
                selectedBlocker={(() => {
                  const row = requests.find((r) => String(r.request_id) === requestId);
                  return row ? checkInBlocker(row) : null;
                })()}
              />
            )
          )}
        </div>

        {/* ===== The live line ===== */}

        {!compact && (
        <div className="squ-card squ-line">
          <div className="squ-line__head">
            <div>
              <span className="squ-label">{t("LIVE LINE")}</span>
              <h2>{officeName}</h2>
            </div>
            <span className={`squ-chip squ-chip--${officeStatus.toLowerCase()}`}>
              <i aria-hidden="true" />
              {t(QUEUE_OFFICE_STATUS_LABELS[officeStatus])}
            </span>
          </div>

          <div className="squ-serving">
            <span className="squ-label">{t("NOW SERVING")}</span>
            <strong>{office?.now_serving || "—"}</strong>
          </div>

          <div className="squ-waiting">
            <span className="squ-label">
              {t("{count} WAITING", { count: waitingLine.length })}
            </span>

            {waitingLine.length === 0 ? (
              <p className="squ-muted">{t("No one is waiting right now.")}</p>
            ) : (
              <ol className="squ-chips">
                {waitingLine.slice(0, LINE_PREVIEW).map((number, index) => {
                  const isMine = number === ticket?.queue_number && ticket?.status === "WAITING";
                  return (
                    <li
                      key={number}
                      className={`squ-num${isMine ? " is-mine" : ""}${index === 0 ? " is-first" : ""}`}
                      aria-current={isMine ? "true" : undefined}
                    >
                      {number}
                      {isMine && <small>{t("You")}</small>}
                    </li>
                  );
                })}
                {waitingLine.length > LINE_PREVIEW && (
                  <li className="squ-num squ-num--more">
                    +{waitingLine.length - LINE_PREVIEW}
                  </li>
                )}
              </ol>
            )}
          </div>

          <p className="squ-foot">
            {t("Only queue numbers are shown here, never names. The line updates live.")}
          </p>
        </div>
        )}
      </div>
    </section>
  );
}

/* ---------- track-only page: the student has no place in line ---------- */

function NotTracking({
  ticketStatus,
  onOpenClaimStub,
}: {
  ticketStatus: string | null;
  onOpenClaimStub?: () => void;
}) {
  const { t } = useStudentTranslation();

  const notice =
    ticketStatus === "DONE"
      ? { title: t("All done for today"), text: t("You've claimed your documents. Thank you!") }
      : ticketStatus === "SKIPPED"
        ? { title: t("Your number was skipped"), text: t("You weren't at the window when called. Scan the QR code at the office again to get a new number.") }
        : ticketStatus === "LEFT"
          ? { title: t("You left the line"), text: t("Scan the QR code at the office again if you want a new number.") }
          : null;

  return (
    <div className="squ-empty">
      {notice && (
        <div className="squ-notice">
          <strong>{notice.title}</strong>
          <p>{notice.text}</p>
        </div>
      )}

      <span className="squ-label">{t("YOUR QUEUE NUMBER")}</span>
      <p className="squ-muted">
        {t("You're not in line. To get a number, open a ready document in Claim & Release and tap Scan QR code at the Registrar's Office.")}
      </p>

      {onOpenClaimStub && (
        <button type="button" className="squ-btn squ-btn--ghost" onClick={onOpenClaimStub}>
          {t("Go to Claim & Release")}
        </button>
      )}
    </div>
  );
}

/* ---------- shown when the student has no place in line ---------- */

function NotInLine({
  onStartScan,
  checkingIn,
  ticketStatus,
  readyCount,
  claimable,
  firstBlocker,
  onOpenClaimStub,
  compact,
  selectedBlocker,
}: {
  onStartScan: () => void;
  checkingIn: boolean;
  ticketStatus: string | null;
  readyCount: number;
  claimable: { id: string; name: string }[];
  firstBlocker: string | null;
  onOpenClaimStub?: () => void;
  compact: boolean;
  selectedBlocker: string | null;
}) {
  const { t } = useStudentTranslation();

  let notice: { title: string; text: string } | null = null;

  if (ticketStatus === "DONE") {
    // Documents that became ready after the earlier visit get a new number.
    if (claimable.length === 0) notice = {
      title: t("All done for today"),
      text: t("You've claimed your documents. Thank you!"),
    };
  } else if (ticketStatus === "SKIPPED") {
    notice = {
      title: t("Your number was skipped"),
      text: t("You weren't at the window when called. Scan the QR code at the office again to get a new number."),
    };
  } else if (ticketStatus === "LEFT") {
    notice = {
      title: t("You left the line"),
      text: t("Scan the QR code at the office again if you want a new number."),
    };
  }

  return (
    <div className="squ-empty">
      {notice && (
        <div className="squ-notice">
          <strong>{notice.title}</strong>
          <p>{notice.text}</p>
        </div>
      )}

      <button
        type="button"
        className="squ-btn squ-btn--primary squ-scan-btn"
        disabled={checkingIn}
        onClick={onStartScan}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16M4 12h16" />
        </svg>
        {checkingIn ? t("Checking you in…") : t("Scan QR code")}
      </button>

      {compact ? (
        <p className="squ-muted squ-compact__hint">
          {selectedBlocker
            ? t(selectedBlocker)
            : t("At the Registrar's Office, scan the QR code posted there to get a queue number.")}
        </p>
      ) : (
      <>

      <span className="squ-label">{t("HOW TO GET A NUMBER")}</span>
      <ol className="squ-steps">
        <li>{t("Go to the Registrar's Office on your claiming date and period.")}</li>
        <li>{t("Tap Scan QR code and point it at the QR code posted at the office.")}</li>
        <li>{t("Get your number here and wait anywhere. We'll tell you when it's almost your turn.")}</li>
      </ol>

      <div className="squ-today">
        <span className="squ-label">{t("YOUR DOCUMENTS TODAY")}</span>
        {claimable.length > 0 ? (
          <ul>
            {claimable.map((row) => (
              <li key={row.id}>
                <strong>{row.name}</strong>
                <small>{row.id}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="squ-muted">
            {readyCount === 0
              ? t("You have no documents ready for claiming yet.")
              : t(firstBlocker || "None of your ready documents are scheduled for now.")}
          </p>
        )}
      </div>

      {readyCount > 0 && onOpenClaimStub && (
        <button type="button" className="squ-btn squ-btn--ghost" onClick={onOpenClaimStub}>
          {t("View my claim stub")}
        </button>
      )}
      </>
      )}
    </div>
  );
}

/**
 * Route for the printed office QR code: /student/queue?checkin=REGISTRAR.
 * Opens the student dashboard on the Queue page and checks the student in.
 * Without `checkin` it just opens the Queue page.
 */
export function QueueCheckInRedirect() {
  const [params] = useSearchParams();
  const office = (params.get("checkin") || "").toUpperCase();
  const key = params.get("key") || "";

  return (
    <Navigate
      to="/student"
      replace
      state={office ? { queueCheckIn: office, queueKey: key } : { openQueue: true }}
    />
  );
}
