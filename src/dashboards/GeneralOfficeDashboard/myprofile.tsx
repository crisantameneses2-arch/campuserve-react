import { useState } from "react";
import { logout } from "../../services/logout";
import "./myprofile.css";

type MyProfileProps = {
  account: {
    name?: string;
    email?: string;
    employeeID?: string;
    campus?: string;
    department?: string;
    mobileNumber?: string;
    position?: string;
    role?: string;
    status?: string;
  };
};

function getInitials(name: string) {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => /[a-z]/i.test(part));

  if (parts.length === 0) return "GO";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();

  return (
    parts[0][0] + parts[parts.length - 1][0]
  ).toUpperCase();
}

function toTitle(value: string) {
  if (value !== value.toUpperCase()) return value;

  return value
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .replace(/\b(Of|And|In|The)\b/g, (word) => word.toLowerCase());
}

function Row({
  label,
  value,
}: {
  label: string;
  value?: string;
}) {
  const shown = value?.trim();

  return (
    <div className="mpx-row">
      <dt>{label}</dt>
      <dd className={shown ? "" : "is-empty"}>
        {shown || "Not set"}
      </dd>
    </div>
  );
}

export default function MyProfile({ account }: MyProfileProps) {
  const name = account.name?.trim() || "General Office";
  const [loggingOut, setLoggingOut] = useState(false);

  const isActive =
    !account.status ||
    account.status.toLowerCase() === "active";

  return (
    <div className="mpx">

      {/* Header */}
      <section className="mpx-hero">
        <div className="mpx-hero__art" aria-hidden="true" />

        <div className="mpx-avatar" aria-hidden="true">
          {getInitials(name)}
        </div>

        <div className="mpx-hero__copy">
          <span className="mpx-eyebrow">
            GENERAL OFFICE PROFILE
          </span>

          <h2>{name}</h2>

          <p>
            {account.email || "No email on file"}
          </p>

          <div className="mpx-chips">
            {account.employeeID && (
              <span className="mpx-chip mpx-chip--id">
                ID {account.employeeID}
              </span>
            )}

            <span
              className={`mpx-chip ${
                isActive ? "mpx-chip--ok" : ""
              }`}
            >
              <i aria-hidden="true" />
              {isActive
                ? "Active"
                : toTitle(String(account.status))}
            </span>

            {account.campus && (
              <span className="mpx-chip">
                {account.campus}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Account Information */}
      <div className="mpx-grid">

        {/* Office Information */}
        <section className="mpx-card">
          <header>
            <h3>Office Information</h3>
          </header>

          <dl>
            <Row
              label="Employee ID"
              value={account.employeeID}
            />

            <Row
              label="Position"
              value={account.position}
            />

            <Row
              label="Department"
              value={account.department}
            />

            <Row
              label="Campus"
              value={account.campus}
            />

            <Row
              label="Role"
              value={account.role === "general_office"
                ? "General Office"
                : account.role}
            />

            <Row
              label="Status"
              value={
                account.status
                  ? toTitle(account.status)
                  : undefined
              }
            />
          </dl>
        </section>

        {/* Contact Details */}
        <div className="mpx-side">

          <section className="mpx-card">
            <header>
              <h3>Contact Details</h3>
            </header>

            <dl>
              <Row
                label="Full Name"
                value={account.name}
              />

              <Row
                label="Email Address"
                value={account.email}
              />

              <Row
                label="Mobile Number"
                value={account.mobileNumber}
              />
            </dl>
          </section>

          {/* Logout */}
          <section className="mpx-card mpx-actions">
            <button
              type="button"
              className="mpx-logout"
              disabled={loggingOut}
              onClick={async () => {
                setLoggingOut(true);

                try {
                  await logout();
                } finally {
                  setLoggingOut(false);
                }
              }}
            >
              {loggingOut ? "Logging out…" : "Log out"}
            </button>
          </section>

        </div>
      </div>
    </div>
  );
}