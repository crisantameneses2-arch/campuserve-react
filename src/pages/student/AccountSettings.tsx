import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";

import { useEffect, useId, useState, type CSSProperties } from "react";
import "./AccountSettings.css";
import { useDarkMode } from "../../theme/darkMode";
import { MAX_STUDENT_TEXT_SIZE, MIN_STUDENT_TEXT_SIZE } from "../../theme/studentTextSize";
import type { StudentLanguage } from "../../dashboards/StudentDashboard/studentLanguage";
import {
  saveNotificationPreferences,
  subscribeToNotificationPreferences,
} from "../../services/notificationPreferences";
import {
  changeOwnPassword,
  MIN_PASSWORD_LENGTH,
  validateNewPassword,
} from "../../services/passwordChange";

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
  textSize: number;
  onTextSizeChange: (size: number) => void;
}) {
  const { t } = useStudentTranslation();
  const languageId = useId();
  const textSizeId = useId();
  const textSizeProgress = (textSize - MIN_STUDENT_TEXT_SIZE)
    / (MAX_STUDENT_TEXT_SIZE - MIN_STUDENT_TEXT_SIZE);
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
  // Change-password form (Security section)
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordNotice, setPasswordNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  function closePasswordForm() {
    setShowPasswordForm(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  }

  async function handleChangePassword() {
    setPasswordNotice(null);

    if (!currentPassword) {
      setPasswordNotice({ type: "error", text: "Please enter your current password." });
      return;
    }

    const problem = validateNewPassword(newPassword, confirmPassword, currentPassword);

    if (problem) {
      setPasswordNotice({ type: "error", text: problem });
      return;
    }

    setPasswordBusy(true);

    try {
      await changeOwnPassword(currentPassword, newPassword);
      closePasswordForm();
      setPasswordNotice({ type: "success", text: "Your password has been changed." });
    } catch (error) {
      setPasswordNotice({
        type: "error",
        text: error instanceof Error ? error.message : "We couldn't change your password.",
      });
    } finally {
      setPasswordBusy(false);
    }
  }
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
        <div className="account-settings-option account-settings-text-size">
          <div>
            <strong><label htmlFor={textSizeId}>{t("Text size")}</label></strong>
            <p id={`${textSizeId}-description`}>{t("Make text easier to read across the student portal.")}</p>
          </div>
          <input
            type="range"
            className="account-settings-text-size-slider"
            id={textSizeId}
            aria-describedby={`${textSizeId}-description`}
            aria-valuetext={`${textSize}%`}
            min={MIN_STUDENT_TEXT_SIZE}
            max={MAX_STUDENT_TEXT_SIZE}
            step={1}
            value={textSize}
            style={{ "--text-size-progress": `${textSizeProgress * 100}%` } as CSSProperties}
            onChange={(event) => onTextSizeChange(event.currentTarget.valueAsNumber)}
          />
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
            <strong>{t("Password")}</strong>
            <p>{t("Change the password you use to sign in. You will need your current password.")}</p>
          </div>
          <button
            type="button"
            className="account-settings-action"
            onClick={() => {
              setPasswordNotice(null);
              if (showPasswordForm) closePasswordForm();
              else setShowPasswordForm(true);
            }}
          >
            {showPasswordForm ? t("Cancel") : t("Change password")}
          </button>
        </div>
        {showPasswordForm && (
          <div className="account-settings-password-info account-settings-password-form">
            <label>
              {t("Current password")}
              <input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                disabled={passwordBusy}
              />
            </label>
            <label>
              {t("New password")}
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={passwordBusy}
              />
              <small>{t("At least {count} characters", { count: MIN_PASSWORD_LENGTH })}</small>
            </label>
            <label>
              {t("Confirm new password")}
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={passwordBusy}
              />
            </label>
            <button
              type="button"
              className="account-settings-action"
              onClick={handleChangePassword}
              disabled={passwordBusy}
            >
              {passwordBusy ? t("Saving...") : t("Save password")}
            </button>
          </div>
        )}
        {passwordNotice && (
          <div
            role={passwordNotice.type === "error" ? "alert" : "status"}
            className={`account-settings-notice account-settings-notice--${passwordNotice.type}`}
          >
            {t(passwordNotice.text)}
          </div>
        )}
      </section>

      <div className="account-settings-note">
        <strong>{t("Note:")}</strong> {" "}{t("These notification preferences are currently interface-only. They will not change actual notification delivery until connected to your account settings in Firebase.")}
      </div>
    </div>
  );
}
