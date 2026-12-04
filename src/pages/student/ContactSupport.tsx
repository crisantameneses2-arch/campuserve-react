import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";

import { useState } from "react";
import OwlHelper from "../../components/owl/OwlHelper";
import "./ContactSupport.css";

export default function ContactSupport() {
  const { t } = useStudentTranslation();
  const [category, setCategory] = useState("General Inquiry");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [submitted, setSubmitted] = useState(false);
  /* bumps on every sent message, so the support owl "takes the call" */
  const [ring, setRing] = useState(0);

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    if (!subject.trim() || !message.trim()) return;

    // UI confirmation only. No message is saved or sent yet.
    setSubmitted(true);
    setRing((n) => n + 1);
    setSubject("");
    setMessage("");
    setCategory("General Inquiry");
  }

  return (
    <div className="contact-support-page">
      {/* "We're here to help" band, with the support owl standing in
          it on the right and his head rising above its top edge */}
      <section className="contact-support-hero">
        <div className="contact-support-info">
          <h3>{t("We're here to help.")}</h3>
          <p>
            {t("Use the form to describe your concern about document requests, item reservations, or your account.")}
          </p>

          <div className="contact-support-steps">
            <div className="contact-support-info-item">
              <span>01</span>
              <div>
                <strong>{t("Describe your concern")}</strong>
                <p>{t("Choose a category and provide a clear subject.")}</p>
              </div>
            </div>

            <div className="contact-support-info-item">
              <span>02</span>
              <div>
                <strong>{t("Provide details")}</strong>
                <p>{t("Explain the issue so the support team can understand it.")}</p>
              </div>
            </div>

            <div className="contact-support-info-item">
              <span>03</span>
              <div>
                <strong>{t("Submit your message")}</strong>
                <p>{t("Send your concern through the support form.")}</p>
              </div>
            </div>
          </div>
        </div>

        <div className="contact-support-owl">
          <OwlHelper pose="headset" nudge={ring} />
        </div>
      </section>

      {/* "Send us a message" heading, then the form underneath */}
      <section className="contact-support-form-section">
        <header className="contact-support-form-head">
          <h3>{t("Send us a message")}</h3>
          <p className="contact-support-form-description">
            {t("Fill out the fields below.")}
          </p>
        </header>

        <div className="contact-support-form-card">
          {submitted && (
            <div className="contact-support-success">
              {t("Message submitted in this demo. Actual sending and saving have not been connected yet.")}
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="contact-support-field">
              <label htmlFor="support-category">
                {t("Concern Category")}
              </label>
              <select
                id="support-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option>{t("General Inquiry")}</option>
                <option>{t("Document Request")}</option>
                <option>{t("Item Reservation")}</option>
                <option>{t("Account Concern")}</option>
                <option>{t("Technical Issue")}</option>
                <option>{t("Other")}</option>
              </select>
            </div>

            <div className="contact-support-field">
              <label htmlFor="support-subject">{t("Subject")}</label>
              <input
                id="support-subject"
                type="text"
                placeholder={t("Enter the subject of your concern")}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                required
              />
            </div>

            <div className="contact-support-field">
              <label htmlFor="support-message">{t("Message")}</label>
              <textarea
                id="support-message"
                placeholder={t("Describe your concern or question...")}
                rows={6}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required
              />
            </div>

            <button
              type="submit"
              className="contact-support-submit"
            >
              {t("Submit Message")}{" "} <span>→</span>
            </button>
          </form>
        </div>
      </section>
    </div>
  );
}
