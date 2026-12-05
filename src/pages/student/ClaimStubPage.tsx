import { studentLocale, useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import { useEffect, useId, useMemo, useState, type FormEvent, type ReactNode } from "react";

import {
  subscribeToDocumentRequestDetails,
  subscribeToStudentDocumentRequests,
} from "../../services/documentRequests";
import { assignGroupPickup, subscribeToGroupMembers, type GroupRequestMember } from "../../services/groupRequests";
import { canPickUpDocument, documentPickupStudentId, isGroupDocumentRequest } from "../../utils/documentPickup";
import {
  formatClaimDate,
  formatClaimTime,
  formatDateTime,
  millis,
} from "../../utils/format";

import ItemImage from "../../components/items/ItemImage";

import "./ClaimStubPage.css";

/*
 * Claim & Release (student side).
 *
 * When the Registrar marks a request Ready for Claiming, the system saves a
 * claim code on the request (`claim_code`, status READY_FOR_PICKUP). The
 * pickup date and period come from the claiming schedule the Registrar
 * assigned (`requested_date`, `requested_time`).
 *
 * The student only shows the code at the Registrar's window; the Registrar
 * checks the code and student ID and releases the document. The group host
 * can choose an accepted member to pick up the documents instead.
 *
 * Item reservations the General Office has approved (passed in by the
 * dashboard as `readyItems`) are listed too. Every ready entry is drawn as
 * a ticket stub: a small stub on the left (document icon or item photo),
 * a perforated line, and the details on the right.
 *
 * A document's stub opens with the Registrar's queue (Scan QR code, or the
 * student's number once in line). Items are claimed at the General Office,
 * which has no queue, so their stub shows only the details.
 */

type ReadyRequest = {
  key: string;
  kind: "DOCUMENT" | "ITEM";
  requestId: string;
  claimCode: string;
  pickupDate: string;
  pickupPeriod: string;
  updatedAt: unknown;
  isGroup: boolean;
  /* items only */
  itemTitle?: string;
  itemLines?: { name: string; quantity: number; size: string; imageUrl: string }[];
};

/** An item reservation as the student dashboard already loads it. */
export type ReadyItemReservation = {
  key: string;
  id: string;
  title: string;
  status: string;
  date: string;
  time: string;
  claimCode: string;
  createdAt: unknown;
  details: Record<string, unknown>;
};

type Props = {
  studentId: string;
  onBack?: () => void;
  readyItems?: ReadyItemReservation[];
  /** The Registrar queue, compact, for the document whose stub is open. */
  renderQueue?: (requestId: string | undefined) => ReactNode;
  /** In line or checking in: open a document's stub so the number shows. */
  queueActive?: boolean;
};

export default function ClaimStubPage({
  studentId,
  readyItems = [],
  renderQueue,
  queueActive = false,
}: Props) {
  const { language, t } = useStudentTranslation();
  const locale = studentLocale(language);
  const [requests, setRequests] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(Boolean(studentId));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [looseQueue, setLooseQueue] = useState(false);

  useEffect(() => {
    if (!studentId) {
      setRequests([]);
      setLoading(false);
      return;
    }

    setLoading(true);

    return subscribeToStudentDocumentRequests(studentId, (rows, loaded) => {
      setRequests(rows);
      setLoading(!loaded);
    });
  }, [studentId]);

  const readyDocs: ReadyRequest[] = useMemo(
    () =>
      requests
        .filter(
          (row) =>
            String(row.status || "").toUpperCase() === "READY_FOR_PICKUP" &&
            canPickUpDocument(row, studentId) &&
            row.claim_code
        )
        .map((row): ReadyRequest => ({
          key: `DOC-${String(row.request_id || "")}`,
          kind: "DOCUMENT",
          requestId: String(row.request_id || ""),
          claimCode: String(row.claim_code),
          pickupDate: String(row.requested_date || ""),
          pickupPeriod: String(row.requested_time || ""),
          updatedAt: row.ready_for_pickup_at ?? row.updated_at,
          isGroup: isGroupDocumentRequest(row),
        }))
        .filter((row) => row.requestId)
        .sort((a, b) => millis(b.updatedAt) - millis(a.updatedAt)),
    [requests, studentId]
  );

  const hostedGroups = requests.filter((row) =>
    row.student_id === studentId && row.request_id && isGroupDocumentRequest(row) &&
    String(row.status || "").toUpperCase() === "READY_FOR_PICKUP"
  );

  const readyItemRows: ReadyRequest[] = useMemo(
    () =>
      readyItems.map((item) => {
        const details = item.details || {};
        const lines = Array.isArray(details.items)
          ? (details.items as Record<string, unknown>[]).map((line) => ({
              name: String(line.itemName || "Item"),
              quantity: Number(line.quantity || 1),
              size: String(line.size || ""),
              imageUrl: String(line.imageUrl || ""),
            }))
          : [];

        return {
          key: item.key,
          kind: "ITEM",
          requestId: item.id,
          claimCode: item.claimCode,
          pickupDate: item.date,
          pickupPeriod: item.time,
          updatedAt: details.approvedAt ?? details.updatedAt ?? item.createdAt,
          isGroup: false,
          itemTitle: item.title,
          itemLines: lines,
        };
      }),
    [readyItems]
  );

  const ready: ReadyRequest[] = useMemo(
    () =>
      [...readyDocs, ...readyItemRows].sort(
        (a, b) => millis(b.updatedAt) - millis(a.updatedAt)
      ),
    [readyDocs, readyItemRows]
  );

  const docCount = readyDocs.length;
  const itemCount = readyItemRows.length;

  // Document names for each ready request ("Good Moral Certificate", …).
  const readyIds = [...new Set([
    ...readyDocs.map((row) => row.requestId),
    ...hostedGroups.map((row) => String(row.request_id)),
  ])].join("|");

  useEffect(() => {
    if (!readyIds) return;

    const unsubscribers = readyIds.split("|").map((requestId) =>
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
  }, [readyIds]);

  // In line, or just scanned the office QR code: open the first document's
  // stub so the queue shows. With no ready document, show the queue on its
  // own so the check-in message is still seen. Both stay once opened.
  if (queueActive && renderQueue && selectedId === null && !loading) {
    if (readyDocs.length > 0) setSelectedId(readyDocs[0].key);
    else if (!looseQueue) setLooseQueue(true);
  }

  // Keep the selection valid when a document is released.
  const selected = ready.find((row) => row.key === selectedId) ?? null;

  const titleFor = (row: ReadyRequest) =>
    row.kind === "ITEM"
      ? row.itemTitle || t("Item reservation")
      : names[row.requestId] || t("Document request");

  const countLabel = () => {
    const parts: string[] = [];
    if (docCount > 0 || itemCount === 0) {
      parts.push(t(docCount === 1 ? "{count} document" : "{count} documents", { count: docCount }));
    }
    if (itemCount > 0) {
      parts.push(t(itemCount === 1 ? "{count} item" : "{count} items", { count: itemCount }));
    }
    return parts.join(" · ");
  };

  return (
    <section className="cst" aria-label={t("Claim and release")}>
      {hostedGroups.length > 0 && (
        <section className="cst-card cst-pickup" aria-labelledby="group-pickup-title">
          <h2 id="group-pickup-title">{t("Group pickup")}</h2>
          <p className="cst-muted">{t("Choose who will pick up your group's documents. The claim ticket appears in that student's Claim & Release page.")}</p>
          {hostedGroups.map((row) => {
            const requestId = String(row.request_id);
            return (
              <GroupPickupAssignment
                key={requestId}
                requestId={requestId}
                title={names[requestId] || t("Group document request")}
                hostId={studentId}
                collectorId={documentPickupStudentId(row)}
              />
            );
          })}
        </section>
      )}

      {looseQueue && renderQueue && readyDocs.length === 0 && (
        <div className="cst-card cst-queue cst-queue--loose">{renderQueue(undefined)}</div>
      )}

      <div className="cst-grid">
        {/* ===== Ready list ===== */}

        <div className="cst-card cst-list">
          <div className="cst-list__head">
            <h2>{t("Ready to claim")}</h2>
            {!loading && (
              <span className="cst-chip">{countLabel()}</span>
            )}
          </div>

          {loading ? (
            <p className="cst-muted">{t("Loading your documents…")}</p>
          ) : ready.length === 0 ? (
            <div className="cst-empty">
              <strong>{t("Nothing to claim yet")}</strong>
              <p>
                {t("Claim tickets for documents you're picking up and approved item reservations appear here.")}
              </p>
            </div>
          ) : (
            <div className="cst-items" role="list">
              {ready.map((row) => {
                const isActive = selected?.key === row.key;
                const firstLine = row.itemLines?.[0];
                const extraLines = (row.itemLines?.length ?? 0) - 1;

                return (
                  <button
                    key={row.key}
                    type="button"
                    role="listitem"
                    className={`cst-ticket cst-ticket--${row.kind === "ITEM" ? "item" : "doc"}${isActive ? " is-active" : ""}`}
                    aria-pressed={isActive}
                    onClick={() => setSelectedId(row.key)}
                  >
                    <span className="cst-ticket__paper">
                      {/* the tear-off stub */}
                      <span className="cst-ticket__stub" aria-hidden="true">
                        {row.kind === "ITEM" && firstLine ? (
                          <ItemImage
                            itemName={firstLine.name}
                            imageUrl={firstLine.imageUrl || undefined}
                            className="cst-ticket__photo"
                          />
                        ) : (
                          <svg viewBox="0 0 24 24" width="26" height="26" className="cst-ticket__icon">
                            <path
                              d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M14 3v5h5 M9 13h6 M9 17h4"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.7"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        )}
                        {extraLines > 0 && (
                          <span className="cst-ticket__more">+{extraLines}</span>
                        )}
                      </span>

                      {/* the ticket itself */}
                      <span className="cst-ticket__main">
                        <span className="cst-ticket__kind">
                          {row.kind === "ITEM" ? t("Item reservation") : t("Document")}
                        </span>
                        <strong className="cst-ticket__title">{titleFor(row)}</strong>
                        <small className="cst-ticket__meta">
                          {row.requestId}
                          {row.updatedAt ? ` · ${t("Ready {date}", { date: formatDateTime(row.updatedAt, locale) })}` : ""}
                        </small>
                        <span className="cst-ticket__foot">
                          <span className="cst-ticket__code">
                            {row.claimCode || t("Code at pickup")}
                          </span>
                          <span className="cst-chip cst-chip--ready">{t("Ready")}</span>
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <p className="cst-foot">
            {t("Documents still being reviewed, paid for or processed are not listed here. Released documents move to your Transaction History.")}{" "}
            {t("Items move there too once you have claimed them.")}
          </p>
        </div>

        {/* ===== Claim stub ===== */}

        <div className="cst-card cst-detail">
          {!selected ? (
            <div className="cst-placeholder">
              <span className="cst-placeholder__mark" aria-hidden="true">
                CS
              </span>
              <strong>{t(itemCount > 0 ? "Choose a ready ticket" : "Choose a ready document")}</strong>
              <p>
                {t("Your claim stub will appear here with your claim code and pickup schedule.")}
              </p>
            </div>
          ) : (
            <>
            {selected.kind === "DOCUMENT" && renderQueue && (
              <div className="cst-queue">{renderQueue(selected.requestId)}</div>
            )}
            <article className="cst-stub" aria-label={t("Claim stub")}>
              <header className="cst-stub__top">
                <span>{t("YOUR CLAIM STUB")}</span>
                <h2>{titleFor(selected)}</h2>
                <small>
                  {selected.kind === "ITEM" ? `${t("Item reservation")} · ` : ""}
                  {selected.requestId}
                </small>
              </header>

              <div className="cst-stub__body">
                <span className="cst-label">{t("CLAIM CODE")}</span>
                <div
                  className="cst-code"
                  aria-label={t("Claim code {code}", { code: selected.claimCode || selected.requestId })}
                >
                  {selected.claimCode || selected.requestId}
                </div>
                <p className="cst-code-hint">
                  {selected.kind === "ITEM"
                    ? t("Show this code to the General Office when you claim your items.")
                    : t("Show this code to the Registrar when you claim your document.")}
                </p>

                <dl className="cst-rows">
                  <div>
                    <dt>{t("Status")}</dt>
                    <dd>{t("Ready for Claiming")}</dd>
                  </div>
                  <div>
                    <dt>{t("Pickup date")}</dt>
                    <dd>
                      {selected.pickupDate
                        ? formatClaimDate(selected.pickupDate, locale)
                        : selected.kind === "ITEM"
                          ? t("To be set by the General Office")
                          : t("To be set by the Registrar")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Pickup time")}</dt>
                    <dd>
                      {selected.pickupPeriod
                        ? formatClaimTime(selected.pickupPeriod)
                        : selected.kind === "ITEM"
                          ? t("To be set by the General Office")
                          : t("To be set by the Registrar")}
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Pickup office")}</dt>
                    <dd>{selected.kind === "ITEM" ? t("General Office") : t("Registrar's Office")}</dd>
                  </div>
                  {selected.kind === "ITEM" && (selected.itemLines?.length ?? 0) > 0 && (
                    <div>
                      <dt>{t("Items")}</dt>
                      <dd>
                        {selected.itemLines!
                          .map((line) =>
                            `${line.name}${line.size ? ` (${line.size})` : ""} × ${line.quantity}`
                          )
                          .join(", ")}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>{t("Bring")}</dt>
                    <dd>{t("Valid student ID")}</dd>
                  </div>
                  {selected.isGroup && (
                    <div>
                      <dt>{t("Request type")}</dt>
                      <dd>{t("Group request")}</dd>
                    </div>
                  )}
                </dl>

                <p className="cst-note">
                  {selected.kind === "ITEM"
                    ? t("If you can't come on your pickup date, message the General Office from Messages.")
                    : t("The pickup schedule is assigned by the Registrar. If you can't come on that date, message the Registrar Office from Messages.")}
                </p>
              </div>
            </article>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function GroupPickupAssignment({ requestId, title, hostId, collectorId }: {
  requestId: string;
  title: string;
  hostId: string;
  collectorId: string;
}) {
  const { t } = useStudentTranslation();
  const selectId = useId();
  const [members, setMembers] = useState<GroupRequestMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [choice, setChoice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => subscribeToGroupMembers(requestId, (rows) => {
    setMembers(rows.filter((member) => member.status === "ACCEPTED" && member.studentId !== hostId));
    setLoading(false);
  }, () => {
    setLoadError(true);
    setLoading(false);
  }), [requestId, hostId]);

  const selectedId = choice ?? collectorId;
  const acceptedChoice = selectedId === hostId || members.some((member) => member.studentId === selectedId);
  const collector = collectorId === hostId
    ? t("Me (group host)")
    : members.find((member) => member.studentId === collectorId)?.name || collectorId;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!acceptedChoice || selectedId === collectorId || saving) return;

    setSaving(true);
    setSaveError("");
    try {
      await assignGroupPickup(requestId, selectedId);
      setChoice(null);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Could not assign pickup. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="cst-pickup__row" onSubmit={save}>
      <div>
        <strong>{title}</strong>
        <p className="cst-muted">{requestId} · {t("Assigned to {name}", { name: collector })}</p>
      </div>
      <div className="cst-pickup__controls">
        <label htmlFor={selectId}>{t("Who will pick up?")}</label>
        <div className="cst-pickup__fields">
          <select id={selectId} value={selectedId} disabled={loading || saving || loadError} onChange={(event) => {
            setSaveError("");
            setChoice(event.target.value);
          }}>
            <option value={hostId}>{t("Me (group host)")}</option>
            {collectorId !== hostId && !members.some((member) => member.studentId === collectorId) && (
              <option value={collectorId} disabled>{collectorId}</option>
            )}
            {members.map((member) => (
              <option key={member.studentId} value={member.studentId}>{member.name} ({member.studentId})</option>
            ))}
          </select>
          <button type="submit" disabled={loading || saving || loadError || !acceptedChoice || selectedId === collectorId}>
            {t(saving ? "Saving…" : "Save pickup assignment")}
          </button>
        </div>
        {loading && <p className="cst-muted" role="status">{t("Loading group members…")}</p>}
        {loadError && <p role="alert">{t("Could not load group members.")}</p>}
        {saveError && <p role="alert">{t(saveError)}</p>}
      </div>
    </form>
  );
}
