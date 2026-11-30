
import { useEffect, useState } from "react";
import "./AccountSettings.css";
import { useDarkMode } from "../../theme/darkMode";
import {
  saveNotificationPreferences,
  subscribeToNotificationPreferences,
} from "../../services/notificationPreferences";
import {
  changeOwnPassword,
  MIN_PASSWORD_LENGTH,
  validateNewPassword,
} from "../../services/passwordChange";

export default function AccountSettings({ studentId = "" }: { studentId?: string }) {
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
            <h3>Appearance</h3>
            <p>Choose how CampuServe looks on this device.</p>
          </div>
        </div>

        <div className="account-settings-option">
          <div>
            <strong>Dark Mode</strong>
            <p>Use dark colours, easier on the eyes at night.</p>
          </div>
          <label className="settings-switch">
            <input
              type="checkbox"
              checked={darkMode}
              onChange={(e) => setDarkMode(e.target.checked)}
              aria-label="Dark mode"
            />
            <span className="settings-slider" />
          </label>
        </div>
      </section>

      <section className="account-settings-section">
        <div className="account-settings-section-heading">
          <div>
            <h3>Notification Preferences</h3>
            <p>Choose which notifications you want to receive.</p>
          </div>
        </div>

        <div className="account-settings-option">
          <div>
            <strong>Email Notifications</strong>
            <p>
              Get your CampuServe notifications in your institutional email.
            </p>
            {emailSaveError && (
              <p role="alert" style={{ color: "#c0392b" }}>
                {emailSaveError}
              </p>
            )}
          </div>
          <label className="settings-switch">
            <input
              type="checkbox"
              checked={emailNotifications}
              onChange={(e) => changeEmailNotifications(e.target.checked)}
              aria-label="Email notifications"
            />
            <span className="settings-slider" />
          </label>
        </div>

        <div className="account-settings-option">
          <div>
            <strong>System Notifications</strong>
            <p>Receive notifications inside your CampuServe account.</p>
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
            <h3>Security</h3>
            <p>Manage your account password.</p>
          </div>
        </div>

        <div className="account-settings-option">
          <div>
            <strong>Password</strong>
            <p>Change the password you use to sign in. You will need your current password.</p>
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
            {showPasswordForm ? "Cancel" : "Change password"}
          </button>
        </div>
        {showPasswordForm && (
          <div className="account-settings-password-info account-settings-password-form">
            <label>
              Current password
              <input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                disabled={passwordBusy}
              />
            </label>
            <label>
              New password
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={passwordBusy}
              />
              <small>At least {MIN_PASSWORD_LENGTH} characters</small>
            </label>
            <label>
              Confirm new password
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
              {passwordBusy ? "Saving..." : "Save password"}
            </button>
          </div>
        )}
        {passwordNotice && (
          <div
            role={passwordNotice.type === "error" ? "alert" : "status"}
            className={`account-settings-notice account-settings-notice--${passwordNotice.type}`}
          >
            {passwordNotice.text}
          </div>
        )}
      </section>

      <div className="account-settings-note">
        <strong>Note:</strong> These notification preferences are currently
        interface-only. They will not change actual notification delivery
        until connected to your account settings in Firebase.
      </div>
    </div>
  );
}
