import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import { DOCUMENTS } from "../../constants/documents";
import { formatPeso } from "./formatPeso";
import { useIconPaint } from "./iconPaint";
import { useState } from "react";
import CheckMark from "../CheckMark";

export interface SelectedDocument {
  id: string;
  document_type: string;
  custom_document_name: string | null;
  quantity: number;
  unit_price: number | null;
  subtotal: number | null;
}

interface StepDocumentsProps {
  selectedDocuments: SelectedDocument[];
  copiesPerMember: boolean;
  onToggleDocument: (documentId: string) => void;
  onQuantityChange: (
    documentId: string,
    quantity: number
  ) => void;
  onCustomNameChange: (
    documentId: string,
    customName: string
  ) => void;
}

export default function StepDocuments({
  selectedDocuments,
  copiesPerMember,
  onToggleDocument,
  onQuantityChange,
  onCustomNameChange,
}: StepDocumentsProps) {
  const { t } = useStudentTranslation();
  const [openInfo, setOpenInfo] = useState<string | null>(null);
  return (
    <section className="rwx-screen">
      <div className="rwx-screen-heading">
        <div>
          <span className="rwx-eyebrow">
            {t("STEP 02 · DOCUMENT SELECTION")}
          </span>

          <h2>{t("What documents do you need?")}</h2>

          <p>
            {t(copiesPerMember
              ? "Select one or more documents. Copies are per group member, and each document has its own limit."
              : "Select one or more documents. Each document has its own limit on copies.")}
          </p>
        </div>

        {selectedDocuments.length > 0 && (
          <span className="rwx-chip">
            {selectedDocuments.length} {" "}{t("SELECTED")}
          </span>
        )}
      </div>

      <div className="rwx-doc-grid">
        {DOCUMENTS.map((document) => {
          const selected = selectedDocuments.find(
            (item) => item.id === document.id
          );

          const inputId = `rwx-doc-${document.id}`;
          const infoId = `${inputId}-info`;
          const infoOpen = openInfo === document.id;
          const { limits } = document;

          return (
            <div
              key={document.id}
              className={`rwx-doc ${selected ? "is-selected" : ""}`}
            >
              <div className="rwx-doc__head">
              <label className="rwx-doc__main" htmlFor={inputId}>
                <input
                  id={inputId}
                  className="rwx-visually-hidden"
                  type="checkbox"
                  checked={Boolean(selected)}
                  onChange={() =>
                    onToggleDocument(document.id)
                  }
                />

                <span className="rwx-doc__check" aria-hidden="true">
                  <CheckMark size="14px" />
                </span>

                <span className="rwx-doc__symbol" aria-hidden="true">
                  <DocumentIcon id={document.id} />
                </span>

                <span className="rwx-doc__copy">
                  <strong>{t(document.name)}</strong>

                  <small>
                    {document.price !== null
                      ? `${formatPeso(document.price)} per copy`
                      : t("Specify a document not listed here")}
                  </small>
                </span>
              </label>

              <button
                type="button"
                className="rwx-doc__info"
                aria-expanded={infoOpen}
                aria-controls={infoId}
                aria-label={t("About {document}", { document: t(document.name) })}
                title={t("About this document")}
                onClick={() => setOpenInfo(infoOpen ? null : document.id)}
              >
                <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
                  <circle cx="10" cy="10" r="8.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
                  <circle cx="10" cy="6.4" r="1.1" fill="currentColor" />
                  <path d="M10 9.2v5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                </svg>
              </button>
              </div>

              {infoOpen && (
                <div id={infoId} className="rwx-doc__about">
                  <p>{t(DOCUMENT_INFO[document.id])}</p>
                  <p className="rwx-doc__about-limits">
                    <strong>{t("Limits")}:</strong>{" "}
                    {limits.per7Days === null
                      ? t("Up to {max} per request", { max: limits.perRequest })
                      : t("Up to {max} per request · {week} in 7 days · {month} in 30 days", {
                          max: limits.perRequest,
                          week: limits.per7Days,
                          month: limits.per30Days ?? "",
                        })}
                  </p>
                </div>
              )}

              {selected && (
                <div className="rwx-doc__extra">
                  {document.id === "others" && (
                    <div className="rwx-field rwx-field--compact">
                      <label htmlFor={`${inputId}-name`}>
                        {t("Document name")}
                      </label>

                      <input
                        id={`${inputId}-name`}
                        className="rwx-input"
                        type="text"
                        value={
                          selected.custom_document_name ??
                          ""
                        }
                        onChange={(event) =>
                          onCustomNameChange(
                            document.id,
                            event.target.value
                          )
                        }
                        placeholder={t("Example: Certificate of Enrollment")}
                      />
                    </div>
                  )}

                  <div className="rwx-qty-row">
                    <span className="rwx-qty-label">{t(copiesPerMember ? "Copies per member" : "Copies")}</span>

                    <div
                      className="rwx-qty"
                      role="group"
                      aria-label={t(copiesPerMember ? "Copies of {document} per member" : "Copies of {document}", { document: t(document.name) })}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          onQuantityChange(
                            document.id,
                            Math.max(
                              1,
                              selected.quantity - 1
                            )
                          )
                        }
                        disabled={selected.quantity <= 1}
                        aria-label={t("Fewer copies")}
                      >
                        −
                      </button>

                      <span aria-live="polite">
                        {selected.quantity}
                      </span>

                      <button
                        type="button"
                        onClick={() =>
                          onQuantityChange(
                            document.id,
                            Math.min(
                              document.limits.perRequest,
                              selected.quantity + 1
                            )
                          )
                        }
                        disabled={selected.quantity >= document.limits.perRequest}
                        aria-label={t("More copies")}
                      >
                        +
                      </button>
                    </div>

                    <span className="rwx-qty-subtotal">
                      {selected.subtotal !== null
                        ? copiesPerMember
                          ? t("{amount} per member", { amount: formatPeso(selected.subtotal) })
                          : formatPeso(selected.subtotal)
                        : t("Price set by registrar")}
                    </span>
                  </div>

                  <p className="rwx-qty-limit">
                    {document.limits.per7Days === null
                      ? t("Up to {max} per request", { max: document.limits.perRequest })
                      : t("Up to {max} per request · {week} in 7 days · {month} in 30 days", {
                          max: document.limits.perRequest,
                          week: document.limits.per7Days,
                          month: document.limits.per30Days ?? "",
                        })}
                  </p>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Short explanation shown by each document's info button. */
const DOCUMENT_INFO: Record<(typeof DOCUMENTS)[number]["id"], string> = {
  tor: "Your official record of every subject taken, with grades and units earned. Often needed for transferring, board exams, further studies and employment.",
  diploma: "A replacement for a diploma that was lost or damaged. Only one copy can be issued.",
  transfer: "Releases your school records to the school you are transferring to (Honorable Dismissal).",
  cav: "Certifies that your school records are authentic. Usually needed for work or study abroad.",
  authentication: "The Registrar stamps and signs photocopies of your school documents to confirm they match the originals. Priced per set.",
  certified_true_copy: "A photocopy of one of your school records, stamped and signed by the Registrar as a true copy of the original.",
  report_rating: "Shows your grades for a specific term or school year. Often needed for scholarships, applications and employment.",
  others: "Request a school document that is not on this list. The Registrar will set the price.",
};

/*
 * Document icons: flat shapes in the dashboard's style, each filled with a
 * soft diagonal gradient in blue and yellow only. Every document gets
 * its own symbol (scroll, stamp, magnifier, ribbon...) rather than a
 * shared badge.
 */
function DocumentIcon({ id }: { id: string }) {
  const p = useIconPaint();
  const white = {
    fill: "none",
    stroke: "#fff",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  const art = (() => {
    switch (id) {
      /* Transcript: a page of lines with a bookmark ribbon */
      case "tor":
        return (
          <>
            <rect x="7.5" y="2" width="13" height="17" rx="2.4" fill={p.yellowSoft} />
            <rect x="3.5" y="5" width="13" height="17" rx="2.4" fill={p.blue} />
            <path {...white} d="M6.8 11.5h6.4M6.8 15h6.4M6.8 18.5h3.8" />
            <path d="M11.5 5h3.4v5.2l-1.7-1.3-1.7 1.3z" fill={p.yellow} />
          </>
        );

      /* Diploma, 2nd copy: a graduation cap over two stacked certificates */
      case "diploma":
        return (
          <>
            <rect x="6" y="6" width="16" height="11.5" rx="2.2" fill={p.blueSoft} />
            <rect x="2" y="9.5" width="16" height="11.5" rx="2.2" fill={p.blue} />
            <path {...white} d="M5.5 15h9M5.5 18h5.5" />
            <path d="M12 2.2 21 6l-9 3.8L3 6z" fill={p.yellow} />
            <path d="M7 8v2.2c0 1.1 2.2 2 5 2s5-.9 5-2V8l-5 2.1z" fill={p.yellow} />
            <path d="M19.5 6.6v4" stroke="#3a7fc2" strokeWidth={1.2} strokeLinecap="round" />
            <circle cx="19.5" cy="11.4" r="1.3" fill={p.blue} />
          </>
        );

      /* Transfer of credential: the record folded into a paper plane,
         flying off to the new school along a dotted trail */
      case "transfer":
        return (
          <>
            <path
              d="M2.6 21.4c1-3.4 3.2-5.2 6.4-5.6"
              stroke="#e6a43c"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeDasharray="0.1 3"
              fill="none"
            />
            <path d="M22 2.5 2.5 10.2l8.3 2.9z" fill={p.blue} />
            <path d="M22 2.5 10.8 13.1l3 8.4z" fill={p.blueSoft} />
            <path d="m10.8 13.1-.1 6 3.1-3.5z" fill={p.yellow} />
            <path {...white} strokeWidth={1.3} d="m8 10.3 6.6-3.1M10.6 11l3.2-1.5" />
          </>
        );

      /* CAV: a page under a magnifying glass */
      case "cav":
        return (
          <>
            <rect x="3" y="2.5" width="12.5" height="16" rx="2.4" fill={p.blue} />
            <path {...white} d="M6.3 7h6M6.3 10.5h3.6" />
            <path d="m17.6 17.6 3.4 3.4" stroke="#e6a43c" strokeWidth={2.6} strokeLinecap="round" />
            <circle cx="14.5" cy="14.5" r="4.6" fill={p.yellow} />
            <circle cx="14.5" cy="14.5" r="2.8" fill={p.yellowSoft} />
          </>
        );

      /* Authentication: an official rubber stamp */
      case "authentication":
        return (
          <>
            <circle cx="12" cy="5.5" r="3.5" fill={p.yellow} />
            <path d="M10.3 8h3.4l.8 5h-5z" fill={p.yellow} />
            <rect x="4" y="12.5" width="16" height="4.5" rx="1.6" fill={p.blue} />
            <rect x="3.5" y="19" width="17" height="2.5" rx="1.25" fill={p.yellow} />
          </>
        );

      /* Certified true copy: two copies, one carrying a ribbon seal */
      case "certified_true_copy":
        return (
          <>
            <rect x="3" y="2" width="12" height="15.5" rx="2.4" fill={p.blueSoft} />
            <rect x="7.5" y="5.5" width="12" height="15.5" rx="2.4" fill={p.blue} />
            <path {...white} d="M10.5 10h6M10.5 13.5h3.5" />
            <path d="m14.3 18.6-.8 3.9 2.5-1.3 2.5 1.3-.8-3.9z" fill={p.yellow} />
            <circle cx="16" cy="17.3" r="3" fill={p.yellow} />
          </>
        );

      /* Report of rating: a small bar chart */
      case "report_rating":
        return (
          <>
            <rect x="2.5" y="2.5" width="19" height="19" rx="4.5" fill={p.blueSoft} />
            <rect x="6" y="12" width="3" height="6.5" rx="1.5" fill={p.yellow} />
            <rect x="10.5" y="7" width="3" height="11.5" rx="1.5" fill={p.blue} />
            <rect x="15" y="10" width="3" height="8.5" rx="1.5" fill={p.yellow} />
          </>
        );

      /* Others: a blank page being filled in with a pencil */
      case "others":
        return (
          <>
            <rect x="3" y="2.5" width="13" height="17" rx="2.4" fill={p.blue} />
            <path {...white} d="M6.3 7h6.4M6.3 10.5h4.5" />
            <path d="M6.3 14h3" stroke="#fff" strokeOpacity={0.55} strokeWidth={1.7} strokeLinecap="round" strokeDasharray="0.1 2.4" />
            <g transform="rotate(45 16 15)">
              <rect x="14.4" y="7" width="3.2" height="11" rx="0.6" fill={p.yellow} />
              <rect x="14.4" y="5.4" width="3.2" height="2.6" rx="1" fill={p.blueSoft} />
              <path d="M14.4 18h3.2L16 21.4z" fill={p.yellowSoft} />
            </g>
          </>
        );

      default:
        return (
          <>
            <rect x="7.5" y="2" width="13" height="17" rx="2.4" fill={p.yellowSoft} />
            <rect x="3.5" y="5" width="13" height="17" rx="2.4" fill={p.blue} />
            <path {...white} d="M6.8 11h6.4M6.8 14.5h6.4M6.8 18h3.8" />
          </>
        );
    }
  })();

  return (
    <svg viewBox="0 0 24 24" fill="none">
      {p.defs}
      {art}
    </svg>
  );
}
