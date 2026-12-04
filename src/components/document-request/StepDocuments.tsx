import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import { DOCUMENTS } from "../../constants/documents";
import { formatPeso } from "./formatPeso";
import { useIconPaint } from "./iconPaint";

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
  onToggleDocument,
  onQuantityChange,
  onCustomNameChange,
}: StepDocumentsProps) {
  const { t } = useStudentTranslation();
  return (
    <section className="rwx-screen">
      <div className="rwx-screen-heading">
        <div>
          <span className="rwx-eyebrow">
            {t("STEP 02 · DOCUMENT SELECTION")}
          </span>

          <h2>{t("What documents do you need?")}</h2>

          <p>
            {t("Select one or more documents. Each document can have 1 to 5 copies.")}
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

          return (
            <div
              key={document.id}
              className={`rwx-doc ${selected ? "is-selected" : ""}`}
            >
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

                <span className="rwx-doc__check" aria-hidden="true">
                  ✓
                </span>
              </label>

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
                    <span className="rwx-qty-label">{t("Copies")}</span>

                    <div
                      className="rwx-qty"
                      role="group"
                      aria-label={t("Copies of {document}", { document: t(document.name) })}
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
                              5,
                              selected.quantity + 1
                            )
                          )
                        }
                        disabled={selected.quantity >= 5}
                        aria-label={t("More copies")}
                      >
                        +
                      </button>
                    </div>

                    <span className="rwx-qty-subtotal">
                      {selected.subtotal !== null
                        ? formatPeso(selected.subtotal)
                        : t("Price set by registrar")}
                    </span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/*
 * Document icons in the dashboard's layered style: a front shape, a lighter
 * shape behind it and white details, painted with blue gradients.
 */
function DocumentIcon({ id }: { id: string }) {
  const paint = useIconPaint();
  const common = {
    viewBox: "0 0 24 24",
    fill: paint.front,
    stroke: "none",
  };
  const soft = { fill: paint.back };
  const white = {
    fill: "none",
    stroke: "#fff",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  switch (id) {
    case "diploma":
      return (
        <svg {...common}>
          {paint.defs}
          <rect {...soft} x="2" y="4" width="20" height="13" rx="2.6" />
          <rect x="2" y="4" width="14" height="13" rx="2.6" />
          <path {...white} d="M5.5 8.5h7M5.5 12h4.5" />
          <circle cx="17.5" cy="15.5" r="3.6" />
          <path d="m15.6 18.4-.8 3.6 2.7-1.4 2.7 1.4-.8-3.6z" />
          <circle cx="17.5" cy="15.5" r="1.3" fill="#fff" />
        </svg>
      );

    case "transfer":
      return (
        <svg {...common}>
          {paint.defs}
          <rect {...soft} x="8" y="2" width="13" height="16.5" rx="2.6" />
          <rect x="3" y="5.5" width="13" height="16.5" rx="2.6" />
          <path {...white} d="M6.5 13.8h6m-2.2-2.4 2.4 2.4-2.4 2.4" />
        </svg>
      );

    case "cav":
    case "authentication":
      return (
        <svg {...common}>
          {paint.defs}
          <circle {...soft} cx="17" cy="7" r="5" />
          <path d="M11 2.6a1 1 0 0 1 .8 0l7 2.9a1 1 0 0 1 .6.9v5.2c0 5.2-3.4 8.6-7.8 10.7a1.1 1.1 0 0 1-1 0C6.2 20.2 2.8 16.8 2.8 11.6V6.4a1 1 0 0 1 .6-.9z" />
          <path {...white} strokeWidth={1.9} d="m7.6 12 2.4 2.4 4.6-4.8" />
        </svg>
      );

    case "certified_true_copy":
      return (
        <svg {...common}>
          {paint.defs}
          <rect {...soft} x="3" y="2" width="13" height="16.5" rx="2.6" />
          <rect x="8" y="5.5" width="13" height="16.5" rx="2.6" />
          <path {...white} strokeWidth={1.9} d="m11.3 14 2.2 2.2 4.2-4.4" />
        </svg>
      );

    case "report_rating":
      return (
        <svg {...common}>
          {paint.defs}
          <rect {...soft} x="2.5" y="2.5" width="19" height="19" rx="4.5" />
          <rect x="6" y="12" width="3" height="6.5" rx="1.5" />
          <rect x="10.5" y="7" width="3" height="11.5" rx="1.5" />
          <rect x="15" y="10" width="3" height="8.5" rx="1.5" />
        </svg>
      );

    case "others":
      return (
        <svg {...common}>
          {paint.defs}
          <rect {...soft} x="9" y="2" width="13" height="13" rx="3.4" />
          <circle cx="10" cy="14" r="8" />
          <path {...white} strokeWidth={2} d="M10 10.5v7M6.5 14h7" />
        </svg>
      );

    default:
      return (
        <svg {...common}>
          {paint.defs}
          <rect {...soft} x="8" y="2" width="13" height="16.5" rx="2.6" />
          <rect x="3" y="5.5" width="13" height="16.5" rx="2.6" />
          <path {...white} d="M6.5 11h6M6.5 14.5h6M6.5 18h3.5" />
        </svg>
      );
  }
}
