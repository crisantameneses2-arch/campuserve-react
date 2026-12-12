import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import { useState } from "react";
import { logout } from "../../services/logout";
import { getCollegeTone, type CollegeTone } from "../../components/document-request/collegeTone";
import casLogo from "../../assets/colleges/casl.jpg";
import cbpaLogo from "../../assets/colleges/cbpa.jpg";
import ccsLogo from "../../assets/colleges/ccs.jpg";
import citLogo from "../../assets/colleges/cit.jpg";
import cteLogo from "../../assets/colleges/cte.jpg";
import cthmLogo from "../../assets/colleges/cthm.png";
import "./MyProfile.css";

/*
 * My Profile (student)
 * A read-only summary of the student's account: who they are, their
 * academic details, contact details, a quick count of their activity,
 * and shortcuts. Details are managed by the Registrar, so changes are
 * requested through Messages.
 */

type MyProfileProps = {
  account: {
    name?: string;
    firstName?: string;
    lastName?: string;
    email?: string;
    student_id?: string;
    campus?: string;
    college?: string;
    program?: string;
    yearLevel?: string;
    section?: string;
    semester?: string;
    contactNumber?: string;
    status?: string;
    province?: string;
    municipality?: string;
    barangay?: string;
  };
  stats?: {
    documents: number;
    items: number;
    readyToClaim: number;
  };
  onNavigate?: (page: "transactions" | "messages" | "settings" | "claimStub") => void;
};

/* Each college's logo, shown faintly at the right of the profile banner. */
const COLLEGE_LOGOS: Record<Exclude<CollegeTone, "">, { src: string; round: boolean }> = {
  cte: { src: cteLogo, round: true },
  ccs: { src: ccsLogo, round: true },
  cthm: { src: cthmLogo, round: false }, // a shield on a transparent background
  casl: { src: casLogo, round: true },
  cit: { src: citLogo, round: true },
  cbpa: { src: cbpaLogo, round: true },
};

function getInitials(name: string) {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => /[a-z]/i.test(part));

  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function toTitle(value: string) {
  // "COLLEGE OF COMPUTING SCIENCES" → "College of Computing Sciences"
  if (value !== value.toUpperCase()) return value;
  return value
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .replace(/\b(Of|And|In|The)\b/g, (word) => word.toLowerCase());
}

function Row({ label, value }: { label: string; value?: string }) {
  const { t } = useStudentTranslation();
  const shown = value?.trim();

  return (
    <div className="mpx-row">
      <dt>{label}</dt>
      <dd className={shown ? "" : "is-empty"}>{shown || t("Not set")}</dd>
    </div>
  );
}

export default function MyProfile({ account, stats, onNavigate }: MyProfileProps) {
  const { t } = useStudentTranslation();
  const name = account.name?.trim() || t("Student");
  const [loggingOut, setLoggingOut] = useState(false);
  const isActive = !account.status || account.status === "active";
  const tone = getCollegeTone(account.college);
  const collegeLogo = tone ? COLLEGE_LOGOS[tone] : null;

  return (
    <div className="mpx">
      {/* ---------- Header ---------- */}
      <section className="mpx-hero">
        <div className="mpx-hero__art" aria-hidden="true" />

        {collegeLogo && (
          <img
            className={`mpx-hero__logo${collegeLogo.round ? " is-round" : ""}`}
            src={collegeLogo.src}
            alt=""
            aria-hidden="true"
          />
        )}

        <div className={`mpx-avatar ${tone ? `mpx-avatar--${tone}` : ""}`} aria-hidden="true">
          {getInitials(name)}
        </div>

        <div className="mpx-hero__copy">
          <span className="mpx-eyebrow">{t("STUDENT PROFILE")}</span>
          <h2>{name}</h2>
          <p>{account.email || t("No email on file")}</p>

          <div className="mpx-chips">
            {account.student_id && (
              <span className="mpx-chip mpx-chip--id">ID {account.student_id}</span>
            )}
            <span className={`mpx-chip ${isActive ? "mpx-chip--ok" : ""}`}>
              <i aria-hidden="true" />
              {isActive ? t("Active student") : toTitle(String(account.status))}
            </span>
            {account.campus && <span className="mpx-chip">{account.campus}</span>}
          </div>
        </div>
      </section>

      {/* ---------- Activity ---------- */}
      {stats && (
        <section className="mpx-stats" aria-label={t("Your activity")}>
          <button
            type="button"
            className="mpx-stat"
            onClick={() => onNavigate?.("transactions")}
          >
            <strong>{stats.documents}</strong>
            <span>{t("Document requests")}</span>
          </button>

          <button
            type="button"
            className="mpx-stat"
            onClick={() => onNavigate?.("transactions")}
          >
            <strong>{stats.items}</strong>
            <span>{t("Item reservations")}</span>
          </button>

          <button
            type="button"
            className={`mpx-stat ${stats.readyToClaim > 0 ? "is-hot" : ""}`}
            onClick={() => onNavigate?.("claimStub")}
          >
            <strong>{stats.readyToClaim}</strong>
            <span>{t("Ready to claim")}</span>
          </button>
        </section>
      )}

      <div className="mpx-grid">
        {/* ---------- Academic ---------- */}
        <section className="mpx-card">
          <header>
            <h3>{t("Academic information")}</h3>
          </header>

          <dl>
            <Row label={t("Student ID")} value={account.student_id} />
            <Row label={t("College")} value={account.college && toTitle(account.college)} />
            <Row label={t("Program")} value={account.program} />
            <Row label={t("Year level")} value={account.yearLevel} />
            <Row label={t("Section")} value={account.section} />
            <Row label={t("Semester")} value={account.semester} />
          </dl>
        </section>

        {/* ---------- Residence Information ---------- */}
        <section className="mpx-card">
          <header>
            <h3>{t("Home address")}</h3>
          </header>

          <dl>
            <Row
              label={t("Province")}
              value={account.province}
            />

            <Row
              label={t("City / Municipality")}
              value={account.municipality}
            />

            <Row
              label={t("Barangay")}
              value={account.barangay}
            />
          </dl>
        </section>
        {/* ---------- Contact + account ---------- */}
        <div className="mpx-side">
          <section className="mpx-card">
            <header>
              <h3>{t("Contact details")}</h3>
            </header>

            <dl>
              <Row label={t("Full name")} value={account.name} />
              <Row label="Email" value={account.email} />
              <Row label={t("Mobile")} value={account.contactNumber} />
              <Row label={t("Campus")} value={account.campus} />
            </dl>

            <p className="mpx-note">
              {t("Something wrong? Your records are kept by the Registrar.")}{" "}
              <button
                type="button"
                className="mpx-link"
                onClick={() => onNavigate?.("messages")}
              >
                {t("Message the Registrar")}
              </button>
            </p>
          </section>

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
              {loggingOut ? t("Logging out…") : t("Log out")}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
