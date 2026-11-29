import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";

import { useEffect, useId, useState } from "react";
import "./AccountSettings.css";
import { useDarkMode } from "../../theme/darkMode";
import { STUDENT_TEXT_SIZES, type StudentTextSize } from "../../theme/studentTextSize";
import type { StudentLanguage } from "../../dashboards/StudentDashboard/studentLanguage";
import {
  saveNotificationPreferences,
  subscribeToNotificationPreferences,
} from "../../services/notificationPreferences";

const textSizeLabels: Record<StudentTextSize, string> = {
  standard: "Standard (100%)",
  large: "Large (125%)",
  "extra-large": "Extra large (150%)",
};

export default function AccountSettings({
  studentId = "",
  studentLanguage,
  onStudentLanguageChange,
  textSize,
  onTextSizeChange,
}: {
  studentId?: string;
  studentLanguage: StudentLanguage;
  onStudentLanguageChange: (language: StudentLanguage) => void;
  textSize: StudentTextSize;
  onTextSizeChange: (size: StudentTextSize) => void;
}) {
  const { t } = useStudentTranslation();
  const languageId = useId();
  const textSizeId = useId();
  // Saved per student; the email sender checks it before every email.
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [emailSaveError, setEmailSaveError] = useState("");

  useEffect(() => {
    if (!studentId) return;

    return subscribeToNotificationPreferences(studentId, (preferences) =>
      setEmailNotifications(preferences.email)
    );
  }, [studentId]);

  function changeEmailNotifications(enabled: boolean) {
    setEmailNotifications(enabled);
    setEmailSaveError("");

    if (!studentId) return;

    saveNotificationPreferences(studentId, { email: enabled }).catch((error) => {
      console.warn("Could not save email preference:", error);
      setEmailNotifications(!enabled);
      setEmailSaveError("Could not save this setting. Please try again.");
    });
  }
  const [systemNotifications, setSystemNotifications] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [darkMode, setDarkMode] = useDarkMode();

  return (
    <div className="account-settings-page">
      <section className="account-settings-section">
        <div className="account-settings-section-heading">
          <div>
            <h3>{t("Appearance")}</h3>
            <p>{t("Choose your display and language preferences on this device.")}</p>
          </div>
        </div>

        <div className="account-settings-option">
          <div>
            <strong>{t("Dark Mode")}</strong>
            <p>{t("Use dark colours, easier on the eyes at night.")}</p>
          </div>
          <label className="settings-switch">
            <input
              type="checkbox"
              checked={darkMode}
              onChange={(e) => setDarkMode(e.target.checked)}
              aria-label={t("Dark mode")}
            />
            <span className="settings-slider" />
          </label>
        </div>

        <div className="account-settings-option">
          <div>
            <strong><label htmlFor={languageId}>{t("Language")}</label></strong>
            <p id={`${languageId}-description`}>{t("Choose the language for the student portal.")}</p>
          </div>
          <select
            className="account-settings-select"
            id={languageId}
            aria-describedby={`${languageId}-description`}
            value={studentLanguage}
            onChange={(event) => onStudentLanguageChange(event.target.value === "fil" ? "fil" : "en")}
          >
            <option value="en" lang="en">English</option>
            <option value="fil" lang="fil">Filipino</option>
          </select>
        </div>
        <div className="account-settings-option">
          <div>
            <strong><label htmlFor={textSizeId}>{t("Text size")}</label></strong>
            <p id={`${textSizeId}-description`}>{t("Make text easier to read across the student portal.")}</p>
          </div>
          <select
            className="account-settings-select"
            id={textSizeId}
            aria-describedby={`${textSizeId}-description`}
            value={textSize}
            onChange={(event) => {
              const size = STUDENT_TEXT_SIZES.find((option) => option === event.target.value);
              if (size) onTextSizeChange(size);
            }}
          >
            {STUDENT_TEXT_SIZES.map((size) => (
              <option key={size} value={size}>{t(textSizeLabels[size])}</option>
            ))}
          </select>
        </div>
      </section>

      <section className="account-settings-section">
        <div className="account-settings-section-heading">
          <div>
            <h3>{t("Notification Preferences")}</h3>
            <p>{t("Choose which notifications you want to receive.")}</p>
          </div>
        </div>

        <div className="account-settings-option">
          <div>
            <strong>{t("Email Notifications")}</strong>
            <p>
              {t("Get your CampuServe notifications in your institutional email.")}
            </p>
            {emailSaveError && (
              <p role="alert" style={{ color: "#c0392b" }}>
                {t(emailSaveError)}
              </p>
            )}
          </div>
          <label className="settings-switch">
            <input
              type="checkbox"
              checked={emailNotifications}
              onChange={(e) => changeEmailNotifications(e.target.checked)}
              aria-label={t("Email notifications")}
            />
            <span className="settings-slider" />
          </label>
        </div>

        <div className="account-settings-option">
          <div>
            <strong>{t("System Notifications")}</strong>
            <p>{t("Receive notifications inside your CampuServe account.")}</p>
          </div>
          <label className="settings-switch">
            <input
              type="checkbox"
              checked={systemNotifications}
              onChange={(e) => setSystemNotifications(e.target.checked)}
            />
            <span className="settings-slider" />
          </label>
        </div>
      </section>

      <section className="account-settings-section">
        <div className="account-settings-section-heading">
          <div>
            <h3>{t("Security")}</h3>
            <p>{t("Manage your account password.")}</p>
          </div>
        </div>

        <div className="account-settings-option">
          <div>
            <strong>Password</strong>
            <p>{t("For your security, update your password through the password reset process.")}</p>
          </div>
          <button
            type="button"
            className="account-settings-action"
            onClick={() => setShowPassword(!showPassword)}
          >
            {showPassword ? t("Hide instructions") : t("View instructions")}
          </button>
        </div>

        {showPassword && (
          <div className="account-settings-password-info">
            {t("To change your password, log out and select")}{" "} <strong>{t("Forgot Password")}</strong>
            {t("on the CampuServe login page. Follow the instructions sent to your registered email address.")}
          </div>
        )}
      </section>

      <div className="account-settings-note">
        <strong>{t("Note:")}</strong> {" "}{t("These notification preferences are currently interface-only. They will not change actual notification delivery until connected to your account settings in Firebase.")}
      </div>
    </div>
  );
}
