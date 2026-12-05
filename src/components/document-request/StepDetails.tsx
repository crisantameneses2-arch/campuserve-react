import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import type { SelectedDocument } from "./StepDocuments";
import { formatPeso } from "./formatPeso";

interface StepDetailsProps {
  purpose: string;
  onPurposeChange: (purpose: string) => void;
  selectedDocuments: SelectedDocument[];
  groupMemberCount?: number;
  amountPerMember: number;
  totalAmount: number;
}

const PURPOSE_SUGGESTIONS = [
  "Scholarship application",
  "Employment requirement",
  "Transfer to another school",
];

export default function StepDetails({
  purpose,
  onPurposeChange,
  selectedDocuments,
  groupMemberCount,
  amountPerMember,
  totalAmount,
}: StepDetailsProps) {
  const { t } = useStudentTranslation();
  const hasUnpriced = selectedDocuments.some(
    (document) => document.unit_price === null
  );

  // With a single document, its subtotal is the total — don't repeat it.
  const showRowSubtotals = selectedDocuments.length > 1;

  return (
    <section className="rwx-screen">
      <div className="rwx-screen-heading">
        <div>
          <span className="rwx-eyebrow">
            {t("STEP 03 · REQUEST DETAILS")}
          </span>

          <h2>{t("What is the request for?")}</h2>

          <p>
            {t("Tell the Registrar why you need these documents, then review your request before submitting.")}
          </p>
        </div>
      </div>

      <div className="rwx-details-grid">
        <div className="rwx-field">
          <label htmlFor="rwx-purpose">{t("Purpose of request")}</label>

          <textarea
            id="rwx-purpose"
            className="rwx-input rwx-textarea"
            value={purpose}
            onChange={(event) =>
              onPurposeChange(event.target.value)
            }
            placeholder={t("Enter the purpose of your request")}
            rows={6}
          />

          <div className="rwx-purpose-suggestions" role="group" aria-label={t("Suggested purposes")}>
            {PURPOSE_SUGGESTIONS.map((suggestion) => {
              const label = t(suggestion);
              return (
                <button
                  key={suggestion}
                  type="button"
                  className="rwx-btn rwx-btn--secondary rwx-btn--small"
                  aria-pressed={purpose === label}
                  onClick={() => onPurposeChange(label)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <aside className="rwx-summary" aria-label={t("Request summary")}>
          <span className="rwx-eyebrow">{t("REQUEST SUMMARY")}</span>

          <div className="rwx-summary__list">
            {selectedDocuments.map((document) => (
              <div className="rwx-summary__row" key={document.id}>
                <div>
                  <strong>
                    {document.document_type === "Others"
                      ? document.custom_document_name || t("Others")
                      : t(document.document_type)}
                  </strong>

                  <small>
                    {groupMemberCount !== undefined
                      ? t(document.quantity === 1 ? "{count} copy for each group member" : "{count} copies for each group member", { count: document.quantity })
                      : `${document.quantity} ${t(document.quantity === 1 ? "copy" : "copies")}`}
                    {document.unit_price !== null && groupMemberCount === undefined && document.quantity > 1 &&
                      ` × ${formatPeso(document.unit_price)}`}
                  </small>
                </div>

                {document.unit_price === null ? (
                  <span>{t("No price yet")}</span>
                ) : (
                  showRowSubtotals && (
                    <span>{formatPeso((document.subtotal ?? 0) * (groupMemberCount ?? 1))}</span>
                  )
                )}
              </div>
            ))}
          </div>

          <div className="rwx-total">
            <div>
              <span>{t("Total amount")}</span>
              {groupMemberCount !== undefined && (
                <span>{formatPeso(amountPerMember)} × {groupMemberCount}</span>
              )}
              <strong className="rwx-total__amount">
                {formatPeso(totalAmount)}
              </strong>
            </div>
          </div>

          <p className="rwx-summary__note">
            {t("Payment is recorded for reference only. Payment is made at the counter.")}
            {hasUnpriced && <> {t("Documents without a price will be assessed by the Registrar.")}</>}
          </p>
        </aside>
      </div>
    </section>
  );
}
