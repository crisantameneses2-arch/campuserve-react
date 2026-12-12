import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import {
  collection,
  doc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
  type DocumentData,
  type QuerySnapshot,
} from "firebase/firestore";
import { signOut } from "firebase/auth";
import { auth, db } from "../../../firebase";
import { accountAudience, markAllNotificationsRead, markNotificationRead, notifyOnce, roleAudience } from "../../services/notifications";
import { useNotifications } from "../../hooks/useNotifications";
import { announceStatusChange } from "../../services/transactionEvents";
import { accountDisplayName, useStudentAccounts } from "../../services/accountLookup";
import { useDetailsFor } from "../../services/detailLookup";
import {
  GroupParticipantList,
  isGroupRequest,
  useGroupParticipants,
} from "../../components/group/GroupParticipants";
import {
  sortRequestsFIFO,
  ensureDefaultClaimingSchedules,
} from "../../services/registrarWorkflow";
import "./RegistrarDesign.css";
import "./RegistrarDashboard.css";
import "../../theme/studentFonts.css";
import CampuServeLogo from "../../components/CampuServeLogo";
import MessagesPanel from "../../components/messaging/MessagesPanel";
import UnreadMessagesBadge from "../../components/messaging/UnreadMessagesBadge";
import DailyRequestCapacity from "../../components/request-capacity/DailyRequestCapacity";
import { subscribeToDailyRequestCapacity } from "../../services/dailyRequestCapacity";
import StudentGuide from "../../components/guide/StudentGuide";
import RegistrarQueue from "./RegistrarQueue";
import RegistrarUserGuide, { type RegistrarGuideStep, type RegistrarGuideTopic } from "./RegistrarUserGuide";
import type { GuideStep } from "../../components/guide/guideSteps";
import OwlHelper from "../../components/owl/OwlHelper";
import { documentPickupStudentId } from "../../utils/documentPickup";
import { DOCUMENTS } from "../../constants/documents";
import { ensureDocumentCatalog, saveDocumentPrice, subscribeToDocumentCatalog, type DocumentCatalogItem } from "../../services/documentCatalog";
import { clearAllDocumentRequests } from "../../services/registrarRequestCleanup";

type Account = {
  email?: string;
  name?: string;
  role?: string;
  firebaseUid?: string;
  student_id?: string;
  department?: string;
  employeeId?: string;
  campus?: string;
  status?: string;
  position?: string;
  /** Head of the Registrar (set in Admin → User Accounts). */
  isRegistrarHead?: boolean;
};

interface RegistrarDashboardProps {
  account: Account;
}

type Status =
  | "PENDING"
  | "APPROVED"
  | "PROCESSING"
  | "READY_FOR_PICKUP"
  | "COMPLETED"
  | "EXPIRED"
  | "DECLINED"
  | "CANCELLED"
  | "RESCHEDULED";
type RequestCategory = "all" | "payment" | "paid" | "rescheduled" | "completed" | "closed";

type RequestRecord = {
  id: string;
  request_id: string;
  student_id: string;
  request_method?: string;
  purpose?: string;
  number_of_copies?: number;
  total_amount?: number;
  requested_date?: string;
  requested_time?: string;
  previous_requested_date?: string;
  previous_requested_time?: string;
  rescheduled_at?: unknown;
  reschedule_count?: number;
  created_at?: unknown;
  submitted_at?: unknown;
  updated_at?: unknown;
  released_at?: unknown;
  approved_at?: unknown;
  approved_by?: string;
  approved_by_name?: string;
  payment_stub_code?: string | null;
  payment_status?: "UNPAID" | "PAID";
  payment_confirmed_at?: unknown;
  payment_confirmed_by?: string;
  processing_started_at?: unknown;
  processing_started_by?: string;
  ready_for_pickup_at?: unknown;
  status?: Status;
  pickup_student_id?: string;
  claiming_schedule_id?: string | null;
  cancellation_reason?: string;
  decline_reason?: string;
  decline_review_status?: string;
};

type DetailRecord = {
  id: string;
  request_id?: string;
  document_type?: string;
  custom_document_name?: string | null;
  student_id?: string;
  quantity?: number;
  unit_price?: number | null;
  subtotal?: number | null;
};

type ScheduleRecord = {
  id: string;
  scheduleId?: string;
  claimDate?: string;
  timeSlot?: string;
  period?: "AM" | "PM";
  slotCapacity?: number;
  availableSlot?: number;
  availableSlots?: number;
  isHeadDefault?: boolean;
  isAutoDefault?: boolean;
  baseCapacity?: number;
  accountAdditions?: Record<string, number>;
  createdAt?: unknown;
  updatedAt?: unknown;
};

type GroupMemberRecord = {
  id: string;
  request_id: string;
  student_id: string;
  invitation_status?: string;
};

const PAGE_TITLES: Record<string, string> = {
  overview: "Overview",
  requests: "Document Requests",
  "queue-release": "Pickup & Release",
  catalog: "Document Catalog & Prices",
  history: "Transaction History & Reports",
  messages: "Messages",
  notifications: "Notifications",
  guide: "User Guide",
  profile: "My Profile",
  settings: "Account Settings",
};
const registrarPreferenceStorageKey = (account: Account) => `campuserve-registrar-preferences-${account.firebaseUid || account.email || "account"}`;
const registrarNotificationStorageKey = (account: Account) => `registrar-read-request-notifications-${account.firebaseUid || account.email || "account"}`;

function RegistrarIcon({ name, size = 19 }: { name: string; size?: number }) {
  const props = {
    className: "rgx-icon",
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };
  switch (name) {
    case "tag": return <svg {...props}><path d="M3 12V5a2 2 0 0 1 2-2h7l9 9-9 9z"/><circle cx="8" cy="8" r="1.4"/></svg>;
    case "search": return <svg {...props}><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>;
    case "sun": return <svg {...props}><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>;
    case "moon": return <svg {...props}><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>;
    case "menu": return <svg {...props}><path d="M4 6h16M4 12h16M4 18h16"/></svg>;
    case "logout": return <svg {...props}><path d="M10 5H5v14h5M15 8l4 4-4 4M19 12H9"/></svg>;
    case "check": return <svg {...props}><path d="m5 12 5 5 9-10"/></svg>;
    case "x": return <svg {...props}><path d="M6 6l12 12M18 6 6 18"/></svg>;
    case "shield": return <svg {...props}><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/></svg>;
    case "back": return <svg {...props}><path d="M15 6l-6 6 6 6"/></svg>;
    case "download": return <svg {...props}><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg>;
    case "id": return <svg {...props}><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="M6 16c.6-1.6 1.7-2.4 3-2.4s2.4.8 3 2.4M14 10h4M14 13h3"/></svg>;
    case "overview": return <svg {...props}><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>;
    case "file": return <svg {...props}><path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10z"/><path d="M13 3v7h7M8 14h8M8 17h6"/></svg>;
    case "queue": return <svg {...props}><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4" cy="6" r=".7"/><circle cx="4" cy="12" r=".7"/><circle cx="4" cy="18" r=".7"/></svg>;
    case "calendar": return <svg {...props}><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18M7 14h3M7 17h3M14 14h3"/></svg>;
    case "reschedule": return <svg {...props}><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 12.5-3"/></svg>;
    case "history": return <svg {...props}><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>;
    case "reports": return <svg {...props}><path d="M4 20h16M6 17v-5M12 17V5M18 17V9"/></svg>;
    case "messages": return <svg {...props}><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6a7.5 7.5 0 1 1 17-3.5Z"/><path d="M8 11h8M8 14h5"/></svg>;
    case "bell": return <svg {...props}><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>;
    case "guide": return <svg {...props}><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/></svg>;
    case "profile": return <svg {...props}><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>;
    case "settings": return <svg {...props}><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="currentColor"/><circle cx="15" cy="17" r="2" fill="currentColor"/></svg>;
    default: return <svg {...props}><circle cx="12" cy="12" r="9"/><path d="M12 8v.1M12 11v5"/></svg>;
  }
}

type ServiceArtType = "documents" | "queue" | "schedule" | "reports";

/** Illustration for a catalog document, from its name. */
const catalogArt = (name: string): ServiceArtType => {
  if (/grade|rating/i.test(name)) return "reports";
  if (/transfer|other/i.test(name)) return "schedule";
  if (/true copy|certification/i.test(name)) return "queue";
  return "documents";
};

function RegistrarServiceArt({ type }: { type: ServiceArtType }) {
  const colors = {
    documents: ["#d9eafe", "#82b7ea", "#367bb9"],
    queue: ["#d8f2e6", "#83c9a8", "#32805c"],
    schedule: ["#fff0c9", "#f1c86d", "#b78224"],
    reports: ["#e9e1fb", "#b6a1e7", "#7258ad"],
  }[type];
  return <svg className={`registrar-service-art registrar-service-art--${type}`} viewBox="0 0 160 130" fill="none" aria-hidden="true">
    <circle cx="82" cy="68" r="53" fill={colors[0]} opacity=".68" />
    <circle cx="127" cy="30" r="5" fill={colors[1]} opacity=".8" />
    <circle cx="29" cy="95" r="4" fill={colors[1]} opacity=".75" />
    {type === "documents" && <>
      <rect x="42" y="25" width="55" height="70" rx="8" fill="#fff" stroke={colors[1]} strokeWidth="3" transform="rotate(-9 42 25)" />
      <path d="m59 43 25-4M61 55l26-4M63 67l17-3" stroke={colors[1]} strokeWidth="4" strokeLinecap="round" />
      <path d="M49 57h45l10 10h22a6 6 0 0 1 6 6v35a6 6 0 0 1-6 6H49a6 6 0 0 1-6-6V63a6 6 0 0 1 6-6Z" fill={colors[1]} />
      <path d="M44 76a5 5 0 0 1 5-5h78a5 5 0 0 1 5 6l-6 28H49Z" fill="#fff" fillOpacity=".78" />
    </>}
    {type === "queue" && <>
      <rect x="37" y="35" width="88" height="69" rx="11" fill="#fff" stroke={colors[1]} strokeWidth="3" />
      <path d="M54 55h53M54 70h36M54 85h46" stroke={colors[1]} strokeWidth="5" strokeLinecap="round" />
      <circle cx="111" cy="85" r="22" fill={colors[2]} />
      <path d="m101 85 7 7 14-16" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </>}
    {type === "schedule" && <>
      <rect x="39" y="32" width="84" height="75" rx="12" fill="#fff" stroke={colors[1]} strokeWidth="3" />
      <path d="M40 52h82M59 25v15M103 25v15" stroke={colors[2]} strokeWidth="5" strokeLinecap="round" />
      <path d="M58 68h10M82 68h10M106 68h4M58 87h10M82 87h10" stroke={colors[1]} strokeWidth="7" strokeLinecap="round" />
      <circle cx="108" cy="88" r="15" fill={colors[2]} /><path d="m101 88 5 5 9-11" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </>}
    {type === "reports" && <>
      <path d="M42 100V45a8 8 0 0 1 8-8h43l23 22v41a8 8 0 0 1-8 8H50a8 8 0 0 1-8-8Z" fill="#fff" stroke={colors[1]} strokeWidth="3" />
      <path d="M93 37v23h23" stroke={colors[1]} strokeWidth="3" strokeLinejoin="round" />
      <path d="M57 91V78M75 91V65M93 91V72" stroke={colors[2]} strokeWidth="9" strokeLinecap="round" />
      <path d="M55 98h43" stroke={colors[1]} strokeWidth="3" strokeLinecap="round" />
    </>}
  </svg>;
}

const STATUSES: Status[] = [
  "PENDING",
  "APPROVED",
  "PROCESSING",
  "READY_FOR_PICKUP",
  "COMPLETED",
  "EXPIRED",
  "DECLINED",
  "CANCELLED",
  "RESCHEDULED",
];

/** Requests still being worked on; always loaded, whatever their age. */
const OPEN_STATUSES: Status[] = [
  "PENDING",
  "APPROVED",
  "PROCESSING",
  "READY_FOR_PICKUP",
  "RESCHEDULED",
];

/** Closed requests are loaded for this many days (History, Reports). */
const RECENT_DAYS = 365;

const money = (value?: number | null) =>
  `₱${Number(value || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const isDateLike = (value: unknown): value is { toDate: () => Date } =>
  typeof value === "object" &&
  value !== null &&
  "toDate" in value &&
  typeof value.toDate === "function";

const getDateValue = (value: unknown): Date | null => {
  if (!value) return null;
  if (isDateLike(value)) {
    const date = value.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (!(value instanceof Date) && typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const unclaimedReadyDateValue = (request: RequestRecord) => {
  const value = request.ready_for_pickup_at || request.updated_at || request.requested_date;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00+08:00`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return getDateValue(value);
};

const dateText = (value: unknown) => {
  const date = getDateValue(value);
  if (!date) return "—";
  return date.toLocaleString("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
  });
};

const dateOnly = (value: unknown) => {
  const date = getDateValue(value);
  if (!date) return "—";
  return date.toLocaleDateString("en-PH", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
};

const claimDateText = (value: unknown) => {
  const raw = String(value || "").trim();
  if (!raw) return "Date not set";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00+08:00`) : new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleDateString("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric", year: "numeric" });
};

const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(
    now.getMonth() + 1,
  ).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

const claimingScheduleWindow = () => {
  const now = new Date();
  const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const endDate = new Date(now.getFullYear(), now.getMonth() + 1, 7);
  const end = `${endDate.getFullYear()}-${String(endDate.getMonth() + 1).padStart(2, "0")}-${String(endDate.getDate()).padStart(2, "0")}`;
  return { start, end };
};

const statusLabel = (status?: Status) => {
  if (status === "PENDING" || status === "APPROVED") return "Awaiting Payment";
  if (status === "PROCESSING") return "In queue";
  if (status === "READY_FOR_PICKUP") return "Waiting for pickup";
  if (status === "COMPLETED") return "Released";
  if (status === "EXPIRED") return "Expired";
  return String(status || "PENDING").replace(/_/g, " ");
};
const requestProgressStep = (request: RequestRecord) => {
  if (request.status === "PENDING" || request.status === "APPROVED" && request.payment_status !== "PAID") return 0;
  if (request.status === "PROCESSING" || request.status === "READY_FOR_PICKUP" || request.status === "RESCHEDULED") return 2;
  if (request.status === "COMPLETED") return 3;
  return -1;
};

const isActiveRescheduledRequest = (request: RequestRecord) =>
  (request.status === "RESCHEDULED" || Boolean(request.rescheduled_at)) &&
  !["COMPLETED", "DECLINED", "CANCELLED"].includes(String(request.status || ""));

/*
 * What the screen shows for a stored status. Labels only: the stored
 * values, queries, filters and the Excel export (statusLabel) stay as they
 * are. PROCESSING and READY_FOR_PICKUP share one name, and EXPIRED shows
 * as LAPSED_LABEL. To use another word for EXPIRED ("Unpaid, closed",
 * "Payment missed"), change LAPSED_LABEL.
 */
const LAPSED_LABEL = "Lapsed";
const WAITING_LABEL = "Waiting for pickup";

const displayStatusLabel = (status?: Status) => {
  switch (status) {
    case "PENDING":
    case "APPROVED": return "Awaiting payment";
    case "PROCESSING":
    case "READY_FOR_PICKUP": return WAITING_LABEL;
    case "COMPLETED": return "Picked up";
    case "EXPIRED": return LAPSED_LABEL;
    case "RESCHEDULED": return "Rescheduled";
    case "DECLINED": return "Declined";
    case "CANCELLED": return "Cancelled";
    default: return statusLabel(status);
  }
};

type StatusTone = "pay" | "wait" | "done" | "lapsed" | "resched" | "closed";

const STATUS_GLYPHS: Record<StatusTone, string> = {
  pay: "○",
  wait: "●",
  done: "✓",
  lapsed: "✕",
  resched: "↻",
  closed: "—",
};

const requestStatusView = (request: RequestRecord): { tone: StatusTone; label: string } => {
  const status = request.status || "PENDING";
  if (isActiveRescheduledRequest(request)) return { tone: "resched", label: "Rescheduled" };
  if (status === "APPROVED" && request.payment_status === "PAID") return { tone: "wait", label: WAITING_LABEL };
  if (status === "PENDING" || status === "APPROVED") return { tone: "pay", label: displayStatusLabel(status) };
  if (status === "PROCESSING" || status === "READY_FOR_PICKUP") return { tone: "wait", label: WAITING_LABEL };
  if (status === "COMPLETED") return { tone: "done", label: displayStatusLabel(status) };
  if (status === "EXPIRED") return { tone: "lapsed", label: LAPSED_LABEL };
  return { tone: "closed", label: displayStatusLabel(status) };
};

function StatusPill({ tone, label }: { tone: StatusTone; label: string }) {
  return (
    <span className={`rgx-pill rgx-pill--${tone}`}>
      <span className="rgx-pill__glyph" aria-hidden="true">{STATUS_GLYPHS[tone]}</span>
      {label}
    </span>
  );
}

const initialsOf = (name: string) =>
  name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "?";

function Avatar({ name }: { name: string }) {
  const tone = [...name].reduce((total, letter) => total + letter.charCodeAt(0), 0) % 6;
  return <span className="rgx-ava" data-tone={tone} aria-hidden="true">{initialsOf(name)}</span>;
}

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Counts up to `value` (900 ms, ease-out cubic); instant with reduced motion. */
function CountUp({ value }: { value: number }) {
  const target = Number.isFinite(value) ? value : 0;
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? target : 0));
  const shownRef = useRef(shown);
  useEffect(() => {
    const from = shownRef.current;
    if (from === target) return undefined;
    if (prefersReducedMotion()) {
      shownRef.current = target;
      setShown(target);
      return undefined;
    }
    let frame = 0;
    const started = performance.now();
    const step = (time: number) => {
      const progress = Math.min(1, (time - started) / 900);
      const next = Math.round(from + (target - from) * (1 - Math.pow(1 - progress, 3)));
      shownRef.current = next;
      setShown(next);
      if (progress < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [target]);
  return <>{shown}</>;
}

/** Ring gauge of today's request limit (read-only; edited in the limit strip). */
function CapacityGauge() {
  const [capacity, setCapacity] = useState<{ limit: number; used: number } | null>(null);
  useEffect(
    () =>
      subscribeToDailyRequestCapacity(
        (value) => setCapacity({ limit: value.limit, used: value.used }),
        (gaugeError) => console.warn("Could not load the daily request limit:", gaugeError),
      ),
    [],
  );
  const limit = capacity?.limit || 0;
  const used = capacity?.used || 0;
  const remaining = Math.max(0, limit - used);
  const fraction = limit > 0 ? Math.min(1, used / limit) : 0;
  const circumference = 2 * Math.PI * 54;
  return (
    <div className="rgx-gauge-card">
      <span className="rgx-eyebrow">DAILY REQUEST LIMIT</span>
      <div
        className="rgx-gauge"
        role="img"
        aria-label={capacity ? `${remaining} of ${limit} requests left today` : "Loading today's request limit"}
      >
        <svg viewBox="0 0 130 130" aria-hidden="true">
          <defs>
            <linearGradient id="rgx-gauge-gradient" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#59a9d2" />
              <stop offset="1" stopColor="#2f80c9" />
            </linearGradient>
          </defs>
          <circle className="rgx-gauge__track" cx="65" cy="65" r="54" />
          <circle
            className="rgx-gauge__fill"
            cx="65"
            cy="65"
            r="54"
            strokeDasharray={circumference}
            style={{ strokeDashoffset: circumference * (1 - fraction), "--rgx-gauge-empty": circumference } as CSSProperties}
          />
        </svg>
        <div>
          <b>{capacity ? <CountUp value={remaining} /> : "—"}</b>
          <span>left today</span>
        </div>
      </div>
      <span className="rgx-muted-sm">{capacity ? `${used} of ${limit} used today` : "Loading…"}</span>
    </div>
  );
}

/** A short burst of confetti from a button (skipped with reduced motion). */
const burstConfetti = (anchor: DOMRect) => {
  if (prefersReducedMotion() || typeof document === "undefined") return;
  const colors = ["#59a9d2", "#2f80c9", "#42a76f", "#f5de57", "#86d0b9"];
  const x = anchor.left + anchor.width / 2;
  const y = anchor.top;
  for (let index = 0; index < 28; index += 1) {
    const piece = document.createElement("i");
    piece.className = "rgx-confetti";
    piece.setAttribute("aria-hidden", "true");
    piece.style.left = `${x}px`;
    piece.style.top = `${y}px`;
    piece.style.background = colors[index % colors.length];
    piece.style.setProperty("--x", `${(Math.random() * 2 - 1) * 170}px`);
    piece.style.setProperty("--y", `${-40 - Math.random() * 150}px`);
    piece.style.setProperty("--r", `${Math.random() * 540}deg`);
    document.body.appendChild(piece);
    window.setTimeout(() => piece.remove(), 1100);
  }
};

/** The Closed tab: lapsed (EXPIRED), declined and cancelled requests. */
const isClosedRequest = (request: RequestRecord) =>
  request.status === "EXPIRED" || request.status === "DECLINED" || request.status === "CANCELLED";

const requestWorkflowOrder = (request: RequestRecord) => {
  const status = String(request.status || "PENDING");
  if (status === "CANCELLED" || status === "DECLINED") return 5;
  if (status === "COMPLETED") return 4;
  if (status === "PENDING" || (status === "APPROVED" && request.payment_status !== "PAID")) return 0;
  if (isActiveRescheduledRequest(request)) return 2;
  if (status === "PROCESSING" || (status === "APPROVED" && request.payment_status === "PAID")) return 1;
  if (status === "READY_FOR_PICKUP") return 3;
  return 1;
};

const normalizeCollege = (value: unknown) =>
  String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();

const isAllCollegesDepartment = (value?: string) =>
  ["ALL COLLEGES", "ALL DEPARTMENTS / OFFICES"].includes(
    normalizeCollege(value),
  );

const normalizeStudentId = (value: unknown) =>
  String(value || "").trim().toUpperCase();

const collegesFromDepartment = (department?: string): string[] => {
  const normalized = normalizeCollege(department);
  if (!normalized || isAllCollegesDepartment(department)) return [];
  return normalized.split(/\s*\/\s*/).map(normalizeCollege).filter(Boolean);
};
const documentName = (detail?: DetailRecord) => {
  if (!detail) return "Document";
  if (detail.custom_document_name) {
    return detail.custom_document_name;
  }

  const raw = String(detail.document_type || "Document")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .trim();
  const aliases: Record<string, string> = {
    tor: "Official Transcript of Records",
    diploma: "Diploma – 2nd Copy",
    transfer: "Transfer Credential",
    "transfer credential": "Transfer Credential",
    cav: "Cert. of Auth. & Verification (CAV)",
    "certificate of authentication & verification":
      "Cert. of Auth. & Verification (CAV)",
    authentication: "Authentication – per set",
    "certified true copy": "Certified True Copy",
    certified_true_copy: "Certified True Copy",
    report_rating: "Report of Rating / Cert. of Grades",
    "report of rating/certificate of grades":
      "Report of Rating / Cert. of Grades",
    certification: "Certification",
    others: "Others",
  };
  return aliases[raw] || detail.document_type || "Document";
};

type NavItem = { page: string; label: string; icon: string; tour?: string };

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "MAIN",
    items: [
      { page: "overview", label: "Overview", icon: "overview", tour: "registrar-nav-overview" },
      { page: "requests", label: "Document Requests", icon: "file", tour: "registrar-nav-requests" },
      { page: "queue-release", label: "Queue & Release", icon: "queue", tour: "registrar-nav-queue" },
      { page: "catalog", label: "Document Catalog & Prices", icon: "tag" },
      { page: "history", label: "Transaction History & Reports", icon: "reports" },
    ],
  },
  {
    label: "INFORMATION & SUPPORT",
    items: [
      { page: "messages", label: "Messages", icon: "messages" },
      { page: "notifications", label: "Notifications", icon: "bell", tour: "registrar-nav-notifications" },
      { page: "guide", label: "User Guide", icon: "guide" },
    ],
  },
  {
    label: "ACCOUNT",
    items: [
      { page: "profile", label: "My Profile", icon: "profile" },
      { page: "settings", label: "Account Settings", icon: "settings" },
    ],
  },
];

/** Older page ids that open one of the pages above. */
const NAV_ALIASES: Record<string, string> = {
  reports: "history",
  schedule: "queue-release",
  reschedule: "queue-release",
};

/** Below this width the menu is a drawer or an icon rail, not a column. */
const COMPACT_MENU_QUERY = "(max-width: 980px)";

export default function RegistrarDashboard({
  account,
}: RegistrarDashboardProps) {
  const preferenceKey = registrarPreferenceStorageKey(account);
  const [darkMode, setDarkMode] = useState(() => {
    try { return JSON.parse(localStorage.getItem(preferenceKey) || "{}").darkMode === true; } catch { return false; }
  });
  const [compactMode, setCompactMode] = useState(() => {
    try { return JSON.parse(localStorage.getItem(preferenceKey) || "{}").compactMode === true; } catch { return false; }
  });
  const [textSize, setTextSize] = useState(() => {
    try { return Number(JSON.parse(localStorage.getItem(preferenceKey) || "{}").textSize) || 100; } catch { return 100; }
  });
  const [activePage, setActivePage] = useState("overview");
  const [requestCategory, setRequestCategory] = useState<RequestCategory>("all");
  const [menuOpen, setMenuOpen] = useState(
    () => typeof window === "undefined" || !window.matchMedia(COMPACT_MENU_QUERY).matches,
  );
  /* Visual-only state for the redesigned shell. */
  const [capacityEditorOpen, setCapacityEditorOpen] = useState(false);
  const [owlTalking, setOwlTalking] = useState(false);
  const owlTimerRef = useRef(0);
  const [savedCatalogId, setSavedCatalogId] = useState("");
  const bellRef = useRef<HTMLDivElement>(null);
  const [allRequests, setAllRequests] = useState<RequestRecord[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [defaultSchedulesReady, setDefaultSchedulesReady] = useState(false);
  const [selected, setSelected] =
    useState<RequestRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [registrarGuideSteps, setRegistrarGuideSteps] = useState<RegistrarGuideStep[] | null>(null);
  const [showPasswordInstructions, setShowPasswordInstructions] = useState(false);
  useEffect(() => {
    try { localStorage.setItem(preferenceKey, JSON.stringify({ darkMode, compactMode, textSize })); } catch { /* Preferences remain available for this session. */ }
  }, [preferenceKey, darkMode, compactMode, textSize]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] =
    useState<Status | "ALL">("ALL");
  const [notificationsOpen, setNotificationsOpen] =
    useState(false);
  const [selectedNotificationId, setSelectedNotificationId] = useState("");
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(registrarNotificationStorageKey(account)) || "[]");
      return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [];
    }
    catch { return []; }
  });
  const [documentCatalog, setDocumentCatalog] = useState<DocumentCatalogItem[]>(DOCUMENTS);
  const [catalogPriceDrafts, setCatalogPriceDrafts] = useState<Record<string, string>>({});
  const [newRequestToast, setNewRequestToast] = useState<{
    count: number;
    type: "login" | "arrival";
  } | null>(null);
  const knownRequestIdsRef = useRef<Set<string> | null>(null);
  const knownStaffAlertIdsRef = useRef<Set<string> | null>(null);
  const showNewRequestToast = useCallback((count: number, type: "login" | "arrival") => {
    if (count < 1) return;
    setNewRequestToast({ count, type });
  }, []);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(""), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!error) return undefined;
    const timer = window.setTimeout(() => setError(""), 6500);
    return () => window.clearTimeout(timer);
  }, [error]);
  useEffect(() => {
    if (!newRequestToast) return undefined;
    const timer = window.setTimeout(() => setNewRequestToast(null), 5500);
    return () => window.clearTimeout(timer);
  }, [newRequestToast]);
  const [claimResult, setClaimResult] =
    useState<RequestRecord | null>(null);
  const [releaseSearch, setReleaseSearch] = useState("");
  const [reportPeriod, setReportPeriod] = useState<
    "DAY" | "WEEK" | "MONTH" | "YEAR" | "CUSTOM"
  >("DAY");
  const [reportStartDate, setReportStartDate] = useState(today);
  const [reportEndDate, setReportEndDate] = useState(today);
  const [reportRangeRequests, setReportRangeRequests] = useState<RequestRecord[]>([]);
  const [reportStatusFilter, setReportStatusFilter] = useState<Status | "ALL">("COMPLETED");
  const [cleanupConfirmation, setCleanupConfirmation] = useState("");
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const registrarId =
    account.firebaseUid || account.email || "registrar";
  const registrarName = account.name || "Registrar Staff";
  const isRegistrarHead = account.isRegistrarHead === true || /\b(head|chief)\b/i.test(account.position || "");
  useEffect(() => {
    let active = true;
    void ensureDocumentCatalog().catch((catalogError) => console.warn("Could not seed document catalog defaults:", catalogError));
    const unsubscribe = subscribeToDocumentCatalog((items) => {
      if (!active) return;
      setDocumentCatalog(items);
      setCatalogPriceDrafts((current) => Object.fromEntries(items.map((item) => [item.id, current[item.id] ?? (item.price == null ? "" : String(item.price))])));
    }, (catalogError) => console.warn("Could not load document catalog:", catalogError));
    return () => { active = false; unsubscribe(); };
  }, []);
  const staffNotifications = useNotifications([roleAudience("registrar"), accountAudience(registrarId)], registrarId);
  useEffect(() => {
    if (staffNotifications.loading) return;
    const actionableStaffAlerts = staffNotifications.items.filter((item) => ["Pickup slots running low", "Claiming slots running low"].includes(item.title) || item.title === "Document still unclaimed");
    if (!knownStaffAlertIdsRef.current) {
      knownStaffAlertIdsRef.current = new Set(actionableStaffAlerts.map((item) => item.id));
      return;
    }
    const freshAlert = actionableStaffAlerts.find((item) => !knownStaffAlertIdsRef.current?.has(item.id));
    actionableStaffAlerts.forEach((item) => knownStaffAlertIdsRef.current?.add(item.id));
    if (freshAlert && !freshAlert.readBy.includes(registrarId)) setNotice(`${freshAlert.title}: ${freshAlert.message}`);
  }, [registrarId, isRegistrarHead, staffNotifications.items, staffNotifications.loading]);
  // Head Registrar access is set in Admin → User Accounts; a matching position also counts.
  const registrarAssignmentLabel =
    isAllCollegesDepartment(account.department)
      ? "All Colleges"
      : collegesFromDepartment(account.department).join(" • ") || "Assignment not set";
  /*
   * Requests the Registrar works with, instead of every request ever:
   *   - every open request (any age), so nothing waiting is missed;
   *   - everything from the last 12 months, for History and Reports
   *     (the longest report period is this year).
   * The two lists are merged by ID.
   */
  useEffect(() => {
    let openSnapshot: QuerySnapshot<DocumentData> | null = null;
    let recentSnapshot: QuerySnapshot<DocumentData> | null = null;

    const update = () => {
      if (!openSnapshot || !recentSnapshot) return;
      const byId = new Map<string, RequestRecord>();
      [openSnapshot, recentSnapshot].forEach((snapshot) =>
        snapshot.docs.forEach((item) =>
          byId.set(item.id, { id: item.id, ...item.data() } as RequestRecord),
        ),
      );
      setAllRequests([...byId.values()]);
      setLoading(false);
    };

    const handleError = (snapshotError: Error) => {
      setError(
        `Could not load document requests: ${snapshotError.message}`,
      );
      setLoading(false);
    };

    const unsubscribers = [
      onSnapshot(
        query(
          collection(db, "document_requests"),
          where("status", "in", OPEN_STATUSES),
        ),
        (snapshot) => {
          openSnapshot = snapshot;
          update();
        },
        handleError,
      ),
      onSnapshot(
        query(
          collection(db, "document_requests"),
          where(
            "created_at",
            ">=",
            Timestamp.fromMillis(Date.now() - RECENT_DAYS * 24 * 60 * 60 * 1000),
          ),
        ),
        (snapshot) => {
          recentSnapshot = snapshot;
          update();
        },
        handleError,
      ),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, []);
  useEffect(() => {
    if (reportPeriod !== "CUSTOM") {
      setReportRangeRequests([]);
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(reportStartDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(reportEndDate) ||
      reportStartDate > reportEndDate) {
      setReportRangeRequests([]);
      setError("Choose a valid custom report date range.");
      return;
    }

    const start = new Date(`${reportStartDate}T00:00:00+08:00`);
    const endExclusive = new Date(`${reportEndDate}T00:00:00+08:00`);
    endExclusive.setDate(endExclusive.getDate() + 1);
    const reportQuery = query(
      collection(db, "document_requests"),
      where("released_at", ">=", Timestamp.fromDate(start)),
      where("released_at", "<", Timestamp.fromDate(endExclusive)),
    );

    return onSnapshot(
      reportQuery,
      (snapshot) => {
        setReportRangeRequests(
          snapshot.docs.map((item) => ({
            id: item.id,
            ...item.data(),
          }) as RequestRecord),
        );
        setError("");
      },
      (reportError) =>
        setError(`Could not load the selected report dates: ${reportError.message}`),
    );
  }, [reportEndDate, reportPeriod, reportStartDate]);
  /* Colleges of the listed students only (looked up once each), used to
     show each registrar the requests of their assigned colleges. */
  const {
    accounts: studentAccounts,
    error: accountsError,
    ready: collegeAssignmentsLoaded,
  } = useStudentAccounts(allRequests.map((request) => request.student_id));

  const studentCollegesById = useMemo(() => {
    const colleges: Record<string, string> = {};
    studentAccounts.forEach((data, studentId) => {
      if (!["student", "alumni"].includes(String(data.role || ""))) return;
      const college = normalizeCollege(data.college as string | undefined);
      if (studentId && college) colleges[studentId] = college;
    });
    return colleges;
  }, [studentAccounts]);

  useEffect(() => {
    if (accountsError) setError("Could not load student college assignments.");
  }, [accountsError]);
  const requests = useMemo(() => {
    const assignedColleges = collegesFromDepartment(account.department);
    if (account.isRegistrarHead === true || /\b(head|chief)\b/i.test(account.position || "") || isAllCollegesDepartment(account.department)) {
      return sortRequestsFIFO(allRequests);
    }
    if (assignedColleges.length === 0) return [];
    const assigned = new Set(assignedColleges);
    return sortRequestsFIFO(
      allRequests.filter((request) => {
        const studentCollege = studentCollegesById[normalizeStudentId(request.student_id)];
        return Boolean(studentCollege && assigned.has(normalizeCollege(studentCollege)));
      }),
    );
  }, [allRequests, studentCollegesById, account.department, account.isRegistrarHead, account.position]);
  useEffect(() => {
    if (!import.meta.env.DEV || loading || !collegeAssignmentsLoaded) return;
    const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
    requests.filter((request) => request.status === "READY_FOR_PICKUP").forEach((request) => {
      const readyDate = unclaimedReadyDateValue(request);
      if (!readyDate || readyDate.getTime() > cutoff) return;
      const readyDateLabel = claimDateText(readyDate.toISOString());
      const pickupDate = request.requested_date ? ` Scheduled pickup: ${claimDateText(request.requested_date)}${request.requested_time ? ` (${request.requested_time})` : ""}.` : "";
      void notifyOnce(`unclaimed-document-request-${request.id}-${readyDate.getTime()}`, {
        audience: roleAudience("registrar"),
        type: "REMINDER",
        title: "Document still unclaimed",
        message: `${request.request_id || request.id} has been awaiting student pickup since ${readyDateLabel} for at least 14 days.${pickupDate} Follow up with the student; confirm release only after the document is claimed.`,
        kind: "DOCUMENT",
        relatedId: request.id,
      });
    });
  }, [requests, loading, collegeAssignmentsLoaded]);
  useEffect(() => {
    if (loading || !collegeAssignmentsLoaded) return;
    const currentIds = new Set(requests.map((request) => request.id));
    const previousIds = knownRequestIdsRef.current;
    if (!previousIds) {
      knownRequestIdsRef.current = currentIds;
      const pendingAtLogin = requests.filter(
        (request) =>
          request.status === "PENDING" ||
          request.status === "APPROVED" && request.payment_status !== "PAID",
      ).length;
      showNewRequestToast(pendingAtLogin, "login");
      return;
    }

    const arrivingCount = requests.filter(
      (request) =>
        (request.status === "PENDING" ||
          request.status === "APPROVED" && request.payment_status !== "PAID") &&
        !previousIds.has(request.id),
    ).length;
    currentIds.forEach((id) => previousIds.add(id));
    if (arrivingCount > 0) showNewRequestToast(arrivingCount, "arrival");
  }, [requests, loading, collegeAssignmentsLoaded, showNewRequestToast]);
  useEffect(() => {
    if (!selected) return;
    const latestRequest = requests.find((request) => request.id === selected.id);
    if (!latestRequest) {
      setSelected(null);
      return;
    }
    if (latestRequest !== selected) setSelected(latestRequest);
  }, [requests, selected]);
  /* Requested documents of the listed requests only (drafts have none). */
  const requestDetails = useDetailsFor(
    "document_request_details",
    "request_id",
    [...allRequests, ...reportRangeRequests]
      .filter((request) => String(request.status || "").toUpperCase() !== "DRAFT")
      .map((request) => request.request_id || request.id),
  ) as Record<string, DetailRecord[]>;
  /* Host + accepted classmates of each group request. */
  const groupParticipants = useGroupParticipants(
    allRequests.map((request) => ({
      requestId: request.request_id || request.id,
      hostId: request.student_id || "",
      method: request.request_method,
    })),
  );
  /* Every member row of the listed group requests (any invitation
     status), loaded once per request instead of the whole collection. */
  const groupMemberRows = useDetailsFor(
    "group_request_members",
    "request_id",
    allRequests
      .filter((request) => isGroupRequest(request.request_method))
      .map((request) => request.request_id || request.id),
  );
  const groupMembers = useMemo(
    () =>
      Object.values(groupMemberRows).flat().map((row): GroupMemberRecord => ({
        id: row.id,
        request_id: String(row.request_id || ""),
        student_id: String(row.student_id || ""),
        invitation_status: row.invitation_status ? String(row.invitation_status) : undefined,
      })),
    [groupMemberRows],
  );
  const { accounts: memberAccounts } = useStudentAccounts(
    groupMembers.map((member) => member.student_id),
  );
  /* Profiles of the listed students and group members, by student ID. */
  const studentAccountsById = useMemo(() => {
    const result: Record<string, Record<string, unknown>> = {};
    [studentAccounts, memberAccounts].forEach((accounts) =>
      accounts.forEach((data, studentId) => {
        if (!["student", "alumni"].includes(String(data.role || ""))) return;
        result[normalizeStudentId(studentId)] = {
          ...data,
          name: data.name || accountDisplayName(data),
        };
      }),
    );
    return result;
  }, [studentAccounts, memberAccounts]);
  useEffect(() => {
    const unsubscribe = onSnapshot(
      collection(db, "claimingSchedules"),
      (snapshot) => {
        const rows = snapshot.docs.map(
          (item) =>
            ({
              id: item.id,
              ...item.data(),
            }) as ScheduleRecord,
        );
        rows.sort((a, b) => {
          const first = String(
            a.claimDate || "",
          );
          const second = String(
            b.claimDate || "",
          );
          return first.localeCompare(second);
        });
        setSchedules(rows);
      },
      (snapshotError) => {
        setError(
          `Could not load pickup availability: ${snapshotError.message}`,
        );
      },
    );
    return unsubscribe;
  }, []);
  useEffect(() => {
    let active = true;
    void ensureDefaultClaimingSchedules().then(() => {
      if (active) setDefaultSchedulesReady(true);
    }).catch((scheduleError) => {
      if (active) setError(`Could not prepare the default weekday schedules: ${scheduleError instanceof Error ? scheduleError.message : "Unknown error"}`);
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!defaultSchedulesReady) return;
    const todayKey = today();
    const { end } = claimingScheduleWindow();
    schedules.forEach((schedule) => {
      const claimDate = String(schedule.claimDate || "");
      const capacity = Number(schedule.slotCapacity || 0);
      const available = Number(schedule.availableSlot ?? schedule.availableSlots ?? capacity);
      if (!schedule.id || claimDate < todayKey || claimDate > end || available > 10) return;
      void notifyOnce(`registrar-low-slots-${schedule.id}-${capacity}`, {
        audience: roleAudience("registrar"),
        type: "REMINDER",
        title: "Pickup slots running low",
        message: `${claimDateText(claimDate)} ${schedule.period || schedule.timeSlot || "pickup period"} has ${available} of ${capacity} pickup slots available.`,
        relatedId: schedule.id,
      });
    });
  }, [defaultSchedulesReady, schedules]);
  const clearFeedback = () => {
    setError("");
    setNotice("");
  };

  const changePage = (page: string) => {
    setActivePage(page);
    setNotificationsOpen(false);
    if (page === "notifications") void markAllRegistrarNotificationsRead();
    if (page === "requests" || page === "notifications") setNewRequestToast(null);
    setSelected(null);
    setClaimResult(null);
    if (window.matchMedia(COMPACT_MENU_QUERY).matches) {
      setMenuOpen(false);
    }
    clearFeedback();
  };
  const startRegistrarGuide = (topic: RegistrarGuideTopic) => {
    setActivePage(topic.page);
    setSelected(null);
    setNotificationsOpen(false);
    setNewRequestToast(null);
    setRegistrarGuideSteps(topic.steps);
    if (window.matchMedia(COMPACT_MENU_QUERY).matches) setMenuOpen(false);
  };

  const openSearch = (value: string) => {
    setSearch(value);
    setStatusFilter("ALL");
    setActivePage("requests");
    setNotificationsOpen(false);
    setSelected(null);
  };
  const clearRequestSearch = () => {
    setSearch("");
    setSelected(null);
  };

  /* The owl's speech bubble: briefly on arriving at the Overview, and when tapped. */
  const owlSaysHello = useCallback(() => {
    setOwlTalking(true);
    window.clearTimeout(owlTimerRef.current);
    owlTimerRef.current = window.setTimeout(() => setOwlTalking(false), 2600);
  }, []);
  useEffect(() => {
    if (activePage !== "overview") return undefined;
    const timer = window.setTimeout(owlSaysHello, 900);
    return () => window.clearTimeout(timer);
  }, [activePage, owlSaysHello]);
  useEffect(() => () => window.clearTimeout(owlTimerRef.current), []);

  /* Close the notifications popover with Escape or a click elsewhere. */
  useEffect(() => {
    if (!notificationsOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNotificationsOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (bellRef.current && !bellRef.current.contains(event.target as Node)) setNotificationsOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [notificationsOpen]);

  /* Student name and profile from the loaded accounts. */
  const studentProfile = (studentId?: string) => studentAccountsById[normalizeStudentId(studentId)] || {};
  const studentName = (studentId?: string) => {
    const profile = studentProfile(studentId);
    return String(profile.name || profile.full_name || "Student");
  };
  const studentCollegeCourse = (studentId?: string) => {
    const profile = studentProfile(studentId);
    return [profile.college, profile.course, profile.program].filter(Boolean).map(String).join(" · ") || "Not provided";
  };

  const getRequestDocuments = useCallback((
    request: RequestRecord,
  ) => requestDetails[request.request_id] || [], [requestDetails]);
  const getDocumentNames = useCallback((
    request: RequestRecord,
  ) => {
    const details = getRequestDocuments(request);
    if (details.length === 0) {
      return "No document details";
    }
    return details
      .map((detail) => documentName(detail))
      .join(", ");
  }, [getRequestDocuments]);

  const filteredRequests = useMemo(() => {
    const term = search.trim().toLowerCase();
    return requests.filter((request) => {
      const documents = getDocumentNames(request)
        .toLowerCase();
      const matchesSearch =
        !term ||
        [
          request.request_id,
          request.student_id,
          documents,
          request.purpose,
          request.payment_stub_code,
        ].some((value) =>
          String(value || "")
            .toLowerCase()
            .includes(term),
        );
      const matchesStatus =
        statusFilter === "ALL" ||
        request.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [
    requests,
    getDocumentNames,
    search,
    statusFilter,
  ]);
  const displayedRequestRows = useMemo(() => {
    const rows = filteredRequests.filter((request) => {
      switch (requestCategory) {
        case "payment": return ["PENDING", "APPROVED"].includes(request.status || "") && request.payment_status !== "PAID";
        case "paid": return request.payment_status === "PAID" && ["APPROVED", "PROCESSING", "READY_FOR_PICKUP"].includes(request.status || "");
        case "rescheduled": return isActiveRescheduledRequest(request);
        case "completed": return request.status === "COMPLETED";
        case "closed": return isClosedRequest(request);
        default: return true;
      }
    });
    return rows.sort((a, b) => {
      const stageDifference = requestWorkflowOrder(a) - requestWorkflowOrder(b);
      if (stageDifference) return stageDifference;
      const aTime = getDateValue(a.submitted_at || a.created_at)?.getTime() || 0;
      const bTime = getDateValue(b.submitted_at || b.created_at)?.getTime() || 0;
      return aTime - bTime;
    });
  }, [filteredRequests, requestCategory]);
  useEffect(() => {
    if (activePage !== "requests" || !search.trim()) return;
    if (filteredRequests.length === 1) {
      setSelected((current) => current?.id === filteredRequests[0].id ? current : filteredRequests[0]);
    } else {
      setSelected(null);
    }
  }, [activePage, search, filteredRequests]);
  const unclaimedRequests = useMemo(
    () => sortRequestsFIFO(
      requests.filter(
        (request) =>
          request.payment_status === "PAID" &&
          ["APPROVED", "PROCESSING", "READY_FOR_PICKUP"].includes(
            request.status || "",
          ),
      ),
    ),
    [requests],
  );
  const filteredReleaseRequests = useMemo(() => {
    const term = releaseSearch.trim().toLowerCase();
    if (!term) return unclaimedRequests;
    return unclaimedRequests.filter((request) =>
      [
        request.request_id,
        request.student_id,
        getDocumentNames(request),
      ].some((value) => String(value || "").toLowerCase().includes(term)),
    );
  }, [getDocumentNames, releaseSearch, unclaimedRequests]);
  const count = (status: Status) =>
    requests.filter(
      (request) => request.status === status,
    ).length;
  const processingCount =
    unclaimedRequests.length;
  const completedToday = requests.filter(
    (request) => {
      if (request.status !== "COMPLETED") {
        return false;
      }
      const date =
        getDateValue(request.released_at || request.updated_at);
      if (!date) return false;
      // Compare local dates: toISOString() is UTC, which in the Philippines
      // (UTC+8) still shows yesterday's date before 8 AM.
      return date.toDateString() === new Date().toDateString();
    },
  ).length;
  const notifications = requests
    .filter((request) =>
      ["PENDING", "READY_FOR_PICKUP"].includes(request.status || "") ||
      request.status === "APPROVED" && request.payment_status !== "PAID",
    )
    .sort((a, b) => (getDateValue(b.submitted_at || b.created_at)?.getTime() || 0) - (getDateValue(a.submitted_at || a.created_at)?.getTime() || 0));
  const unreadRequestNotifications = notifications.filter((request) => !readNotificationIds.includes(request.id));
  const lowSlotNotifications = staffNotifications.items.filter((item) => ["Pickup slots running low", "Claiming slots running low"].includes(item.title));
  const lowSlotNotificationTitle = (title: string) => title === "Claiming slots running low" ? "Pickup slots running low" : title;
  const unclaimedRequestNotifications = staffNotifications.items.filter((item) => item.title === "Document still unclaimed");
  const unreadStaffNotifications = [
    ...lowSlotNotifications,
    ...unclaimedRequestNotifications,
  ].filter((item) => !item.readBy.includes(registrarId)).length;
  const notificationTime = (request: RequestRecord) => {
    const date = getDateValue(request.submitted_at || request.created_at);
    if (!date) return "Time unavailable";
    const now = new Date();
    const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
    return `${date.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })} ${sameDay ? "Today" : date.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: date.getFullYear() === now.getFullYear() ? undefined : "numeric" })}`;
  };
  const notificationCopy = (request: RequestRecord) => request.status === "PENDING"
    ? request.request_method === "WITH_OTHERS" ? "Group request sent to the Cashier" : "Request sent to the Cashier"
    : request.status === "READY_FOR_PICKUP"
      ? `Request ${request.request_id} is waiting for pickup`
      : `Request ${request.request_id} is awaiting payment`;

  const markAllRegistrarNotificationsRead = useCallback(async () => {
    const nextIds = Array.from(new Set([...readNotificationIds, ...notifications.map((request) => request.id)]));
    setReadNotificationIds(nextIds);
    try {
      localStorage.setItem(registrarNotificationStorageKey(account), JSON.stringify(nextIds));
    } catch {
      // Read state remains available for this session.
    }

    try {
      await markAllNotificationsRead(staffNotifications.items, registrarId);
    } catch (notificationError) {
      setError(`Could not mark notifications as read: ${notificationError instanceof Error ? notificationError.message : "Unknown error"}`);
    }
  }, [account, notifications, readNotificationIds, registrarId, staffNotifications.items]);

  const openNotification = (request: RequestRecord) => {
    setSelectedNotificationId(request.id);
    setReadNotificationIds((current) => {
      const next = current.includes(request.id) ? current : [...current, request.id];
      try { localStorage.setItem(registrarNotificationStorageKey(account), JSON.stringify(next)); } catch { /* Keep the notification usable when storage is unavailable. */ }
      return next;
    });
    setNotificationsOpen(false);
    setNewRequestToast(null);
    setActivePage("notifications");
    if (window.matchMedia(COMPACT_MENU_QUERY).matches) setMenuOpen(false);
  };

  const openNotifications = () => {
    setNotificationsOpen((current) => {
      if (!current) void markAllRegistrarNotificationsRead();
      return !current;
    });
    setNewRequestToast(null);
  };

  const resetDocumentRequests = async () => {
    if (cleanupConfirmation !== "DELETE ALL DOCUMENT REQUESTS") {
      setError('Type "DELETE ALL DOCUMENT REQUESTS" to continue.');
      return;
    }

    setCleanupBusy(true);
    clearFeedback();
    try {
      await clearAllDocumentRequests();
      setCleanupConfirmation("");
      setNotice("All document request records were cleared.");
    } catch (cleanupError) {
      setError(cleanupError instanceof Error ? cleanupError.message : "Could not clear document request records.");
    } finally {
      setCleanupBusy(false);
    }
  };

  const openScheduleAlert = async (notificationId: string) => {
    try {
      await markNotificationRead(notificationId, registrarId);
    } catch (notificationError) {
      setError(`Could not mark the alert as read: ${notificationError instanceof Error ? notificationError.message : "Unknown error"}`);
    }
    setActivePage("queue-release");
    setNotificationsOpen(false);
    if (window.matchMedia(COMPACT_MENU_QUERY).matches) setMenuOpen(false);
  };

  const openUnclaimedRequestNotification = async (notificationId: string, requestId: string | null) => {
    try {
      await markNotificationRead(notificationId, registrarId);
    } catch (notificationError) {
      setError(`Could not mark the alert as read: ${notificationError instanceof Error ? notificationError.message : "Unknown error"}`);
    }
    const request = requests.find((item) => item.id === requestId || item.request_id === requestId) || null;
    setSearch("");
    setStatusFilter("ALL");
    setRequestCategory(request && isActiveRescheduledRequest(request) ? "rescheduled" : "paid");
    setSelected(request);
    setActivePage("requests");
    setNotificationsOpen(false);
    setNewRequestToast(null);
    if (window.matchMedia(COMPACT_MENU_QUERY).matches) setMenuOpen(false);
  };

  const renderNotifications = () => {
    const selectedNotification = notifications.find((request) => request.id === selectedNotificationId) || null;
    const nothing = notifications.length === 0 && lowSlotNotifications.length === 0 && unclaimedRequestNotifications.length === 0;
    return (
      <section className="rgx-page">
        {pageHead("Notifications", "Recent request updates and pickup reminders.")}
        <div className="rgx-notes-layout">
          <div className="rgx-card rgx-pad rgx-notes-list" data-tour="registrar-notification-list">
            {unclaimedRequestNotifications.map((item) => (
              <button type="button" key={item.id} className={`rgx-row rgx-note-row${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openUnclaimedRequestNotification(item.id, item.relatedId)}>
                <span className="rgx-note-icon rgx-note-icon--done"><RegistrarIcon name="check" /></span>
                <span className="rgx-row__main"><span className="rgx-eyebrow">UNCLAIMED</span><b>{item.title}</b><span>{item.message}</span><small>{dateText(item.createdAt)}</small></span>
                {!item.readBy.includes(registrarId) && <span className="rgx-new">New</span>}
              </button>
            ))}
            {lowSlotNotifications.map((item) => (
              <button type="button" key={item.id} className={`rgx-row rgx-note-row${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openScheduleAlert(item.id)}>
                <span className="rgx-note-icon rgx-note-icon--sun"><RegistrarIcon name="bell" /></span>
                <span className="rgx-row__main"><span className="rgx-eyebrow">PICKUP SLOTS</span><b>{lowSlotNotificationTitle(item.title)}</b><span>{item.message}</span><small>{dateText(item.createdAt)}</small></span>
                {!item.readBy.includes(registrarId) && <span className="rgx-new">New</span>}
              </button>
            ))}
            {nothing ? (
              <div className="rgx-empty">
                <RegistrarServiceArt type="reports" />
                <p>No notifications right now.</p>
              </div>
            ) : notifications.map((request) => (
              <button type="button" key={request.id} className={`rgx-row rgx-note-row${request.id === selectedNotificationId ? " is-selected" : ""}${readNotificationIds.includes(request.id) ? "" : " is-unread"}`} aria-pressed={request.id === selectedNotificationId} onClick={() => openNotification(request)}>
                <span className="rgx-note-icon"><RegistrarIcon name="file" /></span>
                <span className="rgx-row__main"><span className="rgx-eyebrow">REQUEST NOTIFICATION</span><b>{notificationCopy(request)}</b><span>{request.request_id} · Student {request.student_id}</span><small>{notificationTime(request)}</small></span>
                {!readNotificationIds.includes(request.id) && <span className="rgx-new">New</span>}
              </button>
            ))}
          </div>
          <div className="rgx-card rgx-pad rgx-notes-detail" data-tour="registrar-notification-detail" aria-live="polite">
            {selectedNotification ? <div key={selectedNotification.id} className="rgx-fade-in">
              <span className="rgx-eyebrow">REQUEST NOTIFICATION</span>
              <h2 className="rgx-detail-title">{selectedNotification.request_id}</h2>
              <div className="rgx-fields">
                <div><span>Request type</span><strong>{selectedNotification.request_method === "WITH_OTHERS" ? "Group document request" : "Solo document request"}</strong></div>
                <div><span>Student</span><strong>{studentName(selectedNotification.student_id)}</strong></div>
                <div><span>Student ID</span><strong>{selectedNotification.student_id}</strong></div>
                <div><span>College / Course</span><strong>{studentCollegeCourse(selectedNotification.student_id)}</strong></div>
                <div><span>Submitted</span><strong>{dateText(selectedNotification.submitted_at || selectedNotification.created_at)}</strong></div>
                <div><span>Status</span><strong><StatusPill {...requestStatusView(selectedNotification)} /></strong></div>
                <div><span>Total amount</span><strong>{money(selectedNotification.total_amount)}</strong></div>
              </div>
              <h3 className="rgx-section-label">Requested documents</h3>
              <div className="rgx-table-wrap">
                <table className="rgx-table">
                  <thead><tr><th>Document</th><th>Qty</th><th className="is-num">Amount</th></tr></thead>
                  <tbody>{getRequestDocuments(selectedNotification).map((detail) => (
                    <tr key={detail.id}>
                      <td>{documentName(detail)}</td>
                      <td>{detail.quantity ?? 1}</td>
                      <td className="is-num">{detail.unit_price != null ? money(detail.subtotal ?? Number(detail.unit_price) * Number(detail.quantity || 1)) : detail.subtotal != null ? money(detail.subtotal) : "Price not set yet"}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              {selectedNotification.request_method === "WITH_OTHERS" && <>
                <h3 className="rgx-section-label">Accompanying students</h3>
                {groupMembers.filter((member) => member.request_id === selectedNotification.request_id).map((member) => {
                  const profile = studentProfile(member.student_id);
                  return (
                    <div className="rgx-mini" key={member.id}>
                      <Avatar name={String(profile.name || profile.full_name || "Student")} />
                      <div className="rgx-mini__main">
                        <strong>{String(profile.name || profile.full_name || "Student")}</strong>
                        <span>{member.student_id} · {member.invitation_status || "PENDING"}</span>
                        <small>{[profile.course, profile.program, profile.year_level, profile.college].filter(Boolean).map(String).join(" · ") || "Student information not provided"}</small>
                      </div>
                    </div>
                  );
                })}
              </>}
              {selectedNotification.purpose && <><h3 className="rgx-section-label">Purpose</h3><p className="rgx-paragraph">{selectedNotification.purpose}</p></>}
              <button type="button" className="rgx-btn rgx-btn--primary" onClick={() => { setActivePage("requests"); setSelected(selectedNotification); setStatusFilter("ALL"); setSearch(""); setNotificationsOpen(false); setNewRequestToast(null); if (window.matchMedia(COMPACT_MENU_QUERY).matches) setMenuOpen(false); }}>Go to Document Requests <span aria-hidden="true">→</span></button>
            </div> : (
              <div className="rgx-empty">
                <RegistrarServiceArt type="documents" />
                <p>Choose a notification to view its complete information.</p>
              </div>
            )}
          </div>
        </div>
      </section>
    );
  };
  /** Resolves to true when the pickup was saved. */
  const releaseClaim = async (): Promise<boolean> => {
    if (!claimResult) return false;
    if (claimResult.payment_status !== "PAID") {
      setError("Only a paid document request can be released.");
      return false;
    }
    setBusyId(claimResult.id);
    clearFeedback();
    try {
      const requestRef = doc(db, "document_requests", claimResult.id);
      await runTransaction(db, async (transaction) => {
        const request = (await transaction.get(requestRef)).data();
        if (!request || request.payment_status !== "PAID") {
          throw new Error("This request is no longer eligible for release.");
        }
        if (request.status === "COMPLETED") {
          throw new Error("This document has already been released.");
        }
        if (!["APPROVED", "PROCESSING", "READY_FOR_PICKUP"].includes(String(request.status || ""))) {
          throw new Error("This request is not in the paid processing queue.");
        }
        transaction.update(requestRef, {
          status: "COMPLETED",
          released_at: serverTimestamp(),
          released_by: registrarId,
          released_by_name: registrarName,
          updated_at: serverTimestamp(),
        });
      });
      void announceStatusChange({
        kind: "DOCUMENT",
        id: claimResult.request_id,
        studentId: claimResult.student_id,
        label: getDocumentNames(claimResult),
        status: "COMPLETED",
      }).catch((notificationError) =>
        console.warn("Could not notify the student about document release:", notificationError),
      );
      setAllRequests((current) =>
        current.map((request) =>
          request.id === claimResult.id
            ? { ...request, status: "COMPLETED", released_at: new Date(), updated_at: new Date() }
            : request,
        ),
      );
      setNotice(
        `Pickup confirmed for ${claimResult.request_id}.`,
      );
      setClaimResult(null);
      return true;
    } catch (releaseError) {
      setClaimResult(null);
      setError(
        `Could not release documents: ${
          releaseError instanceof Error
            ? releaseError.message
            : "Unknown error"
        }`,
      );
      return false;
    } finally {
      setBusyId("");
    }
  };
  const confirmPickup = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    const anchor = event.currentTarget.getBoundingClientRect();
    if (await releaseClaim()) burstConfetti(anchor);
  };

  const openFilteredRequests = (
    status?: Status,
  ) => {
    setSearch("");
    setStatusFilter(status || "ALL");
    setRequestCategory("all");
    setActivePage("requests");
    setSelected(null);
    clearFeedback();
  };

  const openRequestCategory = (category: RequestCategory) => {
    setSearch("");
    setStatusFilter("ALL");
    setRequestCategory(category);
    setActivePage("requests");
    setSelected(null);
    clearFeedback();
  };

  const periodStart = useMemo(() => {
    const now = new Date();
    const start = new Date(now);
    if (reportPeriod === "DAY") {
      start.setHours(0, 0, 0, 0);
    }
    if (reportPeriod === "WEEK") {
      const day = start.getDay();
      const difference =
        day === 0 ? -6 : 1 - day;
      start.setDate(
        start.getDate() + difference,
      );
      start.setHours(0, 0, 0, 0);
    }
    if (reportPeriod === "MONTH") {
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
    }
    if (reportPeriod === "YEAR") {
      start.setMonth(0, 1);
      start.setHours(0, 0, 0, 0);
    }
    if (reportPeriod === "CUSTOM") {
      return new Date(`${reportStartDate}T00:00:00+08:00`);
    }
    return start;
  }, [reportPeriod, reportStartDate]);
  const reportRequests = useMemo(() => {
    const source = reportPeriod === "CUSTOM" ? reportRangeRequests : requests;
    const endExclusive = reportPeriod === "CUSTOM"
      ? new Date(`${reportEndDate}T00:00:00+08:00`).getTime() + 24 * 60 * 60 * 1000
      : reportPeriod === "DAY"
        ? periodStart.getTime() + 24 * 60 * 60 * 1000
        : reportPeriod === "WEEK"
          ? periodStart.getTime() + 7 * 24 * 60 * 60 * 1000
          : reportPeriod === "MONTH"
            ? new Date(periodStart.getFullYear(), periodStart.getMonth() + 1, 1).getTime()
            : new Date(periodStart.getFullYear() + 1, 0, 1).getTime();
    return source.filter((request) => {
      const activityDate = getDateValue(
        request.status === "COMPLETED"
          ? request.released_at || request.updated_at || request.created_at
          : request.created_at || request.submitted_at,
      )?.getTime() || 0;
      return activityDate >= periodStart.getTime() && activityDate < endExclusive;
    });
  }, [requests, periodStart, reportEndDate, reportPeriod, reportRangeRequests]);
  const reportTableRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return reportRequests.filter((request) => {
      const matchesStatus = reportStatusFilter === "ALL" || request.status === reportStatusFilter;
      const matchesSearch = !term || [
        request.request_id,
        request.student_id,
        getDocumentNames(request),
        request.payment_stub_code,
      ].some((value) => String(value || "").toLowerCase().includes(term));
      return matchesStatus && matchesSearch;
    });
  }, [getDocumentNames, reportRequests, reportStatusFilter, search]);
  const periodDateText = (value: Date | string) => {
    const date = typeof value === "string" ? new Date(`${value}T00:00:00+08:00`) : value;
    return date.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
  };
  const reportPeriodEnd = reportPeriod === "CUSTOM"
    ? new Date(`${reportEndDate}T00:00:00+08:00`)
    : reportPeriod === "DAY"
      ? periodStart
      : reportPeriod === "WEEK"
        ? new Date(periodStart.getTime() + 6 * 24 * 60 * 60 * 1000)
        : reportPeriod === "MONTH"
          ? new Date(periodStart.getFullYear(), periodStart.getMonth() + 1, 0)
          : new Date(periodStart.getFullYear(), 11, 31);
  const reportPeriodText = `${periodDateText(periodStart)} to ${periodDateText(reportPeriodEnd)}`;
  const reportTitle = reportStatusFilter === "COMPLETED"
    ? `Document requests processed and released ${reportPeriod === "DAY" ? "on" : "from"} ${periodDateText(periodStart)}${reportPeriod === "DAY" ? "" : ` to ${periodDateText(reportPeriodEnd)}`}`
    : `Document requests ${reportStatusFilter === "ALL" ? "for" : "with status"} ${reportStatusFilter === "ALL" ? "this period" : statusLabel(reportStatusFilter).toLowerCase()}`;
  const exportReport = () => {
    const escapeHtml = (value: unknown) => String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    const tableRows = reportTableRows.map((request) => `
      <tr>
        <td>${escapeHtml(request.request_id)}</td>
        <td>${escapeHtml(request.student_id)}</td>
        <td>${escapeHtml(getDocumentNames(request))}</td>
        <td>${escapeHtml(dateOnly(request.submitted_at || request.created_at))}</td>
        <td>${request.payment_status === "PAID" ? "Paid" : "Unpaid"}</td>
        <td>${escapeHtml(request.requested_date ? `${claimDateText(request.requested_date)}${request.requested_time ? ` · ${request.requested_time}` : ""}` : "—")}</td>
        <td>${escapeHtml(statusLabel(request.status))}</td>
        <td>${escapeHtml(money(request.total_amount))}</td>
      </tr>`).join("");
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{font-family:Arial,sans-serif;color:#173b57}h1{font-size:18pt;margin:0 0 6px}p{font-size:10pt;margin:0 0 14px}
      table{border-collapse:collapse;width:100%;table-layout:fixed}th{background:#174b87;color:#fff;font-weight:bold;border:1px solid #8aa6c2;padding:8px;text-align:left}
      td{border:1px solid #b8c8d8;padding:8px;vertical-align:top;white-space:normal;overflow-wrap:anywhere}tr:nth-child(even) td{background:#f3f7fb}
      col.request{width:110px}col.student{width:110px}col.documents{width:250px}col.date{width:120px}col.payment{width:90px}col.pickup{width:150px}col.status{width:130px}col.amount{width:100px}
    </style></head><body><h1>${escapeHtml(reportTitle)}</h1><p>Period: ${escapeHtml(reportPeriodText)} · Generated: ${escapeHtml(new Date().toLocaleString("en-PH"))}</p>
    <table><colgroup><col class="request"><col class="student"><col class="documents"><col class="date"><col class="payment"><col class="pickup"><col class="status"><col class="amount"></colgroup>
    <thead><tr><th>Request ID</th><th>Student ID</th><th>Documents</th><th>Submitted</th><th>Payment</th><th>Pickup</th><th>Status</th><th>Amount</th></tr></thead><tbody>${tableRows}</tbody></table></body></html>`;
    const blob = new Blob(["\ufeff", html], {
      type: "application/vnd.ms-excel;charset=utf-8",
    });
    const url =
      URL.createObjectURL(blob);
    const anchor =
      document.createElement("a");
    anchor.href = url;
    anchor.download = `campuserve-registrar-${reportPeriod.toLowerCase()}-report.xls`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    setNotice("Excel report exported successfully.");
  };

  const handleLogout = async () => {
    clearFeedback();
    try {
      await signOut(auth);
      // Make sure the application returns to the login screen
      // even if the parent authentication state does not refresh immediately.
      window.location.reload();
    } catch (logoutError) {
      setError(
        `Could not log out: ${
          logoutError instanceof Error
            ? logoutError.message
            : "Unknown error"
        }`,
      );
    }
  };

  const requestActions = (request: RequestRecord) => {
    const unpaid =
      request.status === "PENDING" ||
      (request.status === "APPROVED" && request.payment_status !== "PAID");
    const message = unpaid
      ? "Waiting for payment."
      : request.status === "COMPLETED"
        ? "Picked up and released."
        : request.status === "EXPIRED"
          ? `${LAPSED_LABEL} because payment was not received that day.`
          : request.status === "CANCELLED" || request.status === "DECLINED"
            ? "This request is closed."
            : "Paid and waiting for pickup.";
    return (
      <p className={`rgx-note${unpaid ? " rgx-note--sun" : ""}`}>
        <RegistrarIcon name={request.status === "COMPLETED" ? "check" : "shield"} />
        <span>{message}</span>
      </p>
    );
  };

  const pageHead = (title: string, description?: string, actions?: ReactNode) => (
    <header className="rgx-page__head">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="rgx-page__actions">{actions}</div>}
    </header>
  );

  const pickupText = (request: RequestRecord) =>
    request.requested_date
      ? `${claimDateText(request.requested_date)}${request.requested_time ? ` · ${request.requested_time}` : ""}`
      : "No pickup date yet";

  /** A known name, or the student ID when the profile isn't loaded. */
  const studentLabel = (studentId?: string) => {
    const name = studentName(studentId);
    return name === "Student" && studentId ? `Student ${studentId}` : name;
  };

  const queueProps = {
    registrarId,
    registrarName,
    isHead: isRegistrarHead,
    requests: allRequests,
    documentLabel: (requestId: string) => (requestDetails[requestId] || []).map(documentName).join(", "),
    onReleased: burstConfetti,
  };

  /* ---------- Overview ---------- */

  const renderOverview = () => {
    const awaitingPaymentCount = requests.filter((request) =>
      request.status === "PENDING" ||
      request.status === "APPROVED" && request.payment_status !== "PAID",
    ).length;
    const stages: { tone: StatusTone; label: string; value: number; note: string; icon: string; open: () => void }[] = [
      { tone: "pay", label: "Awaiting payment", value: awaitingPaymentCount, note: "Payment not yet recorded", icon: "file", open: () => openRequestCategory("payment") },
      { tone: "wait", label: WAITING_LABEL, value: processingCount, note: "Paid · in the queue for pickup", icon: "queue", open: () => changePage("queue-release") },
      { tone: "done", label: "Picked up today", value: completedToday, note: "Marked done at pickup", icon: "check", open: () => openFilteredRequests("COMPLETED") },
      { tone: "lapsed", label: LAPSED_LABEL, value: count("EXPIRED"), note: "Payment wasn't received that day", icon: "x", open: () => openFilteredRequests("EXPIRED") },
    ];
    const quickLinks: { art: ServiceArtType; title: string; text: string; open: () => void }[] = [
      { art: "documents", title: "Document Requests", text: "Search requests and check their status.", open: () => openFilteredRequests() },
      { art: "queue", title: "Pickup & Release", text: "Mark a request done when the student picks it up.", open: () => changePage("queue-release") },
      { art: "schedule", title: "Pickup availability", text: "See upcoming pickup periods and open slots.", open: () => changePage("queue-release") },
      { art: "reports", title: "Transaction History & Reports", text: "Filter, export, or print records.", open: () => changePage("history") },
    ];
    return (
      <section className="rgx-page rgx-overview">
        <section className="rgx-hero" data-tour="registrar-overview">
          <div className="rgx-hero__deco" aria-hidden="true"><i /><i /><i /><i /></div>
          <div className="rgx-hero__copy">
            <span className="rgx-eyebrow">REGISTRAR WORKSPACE</span>
            <h1 className="rgx-hero__title">Registrar: {registrarName}</h1>
            <p>Requests, payments, and pickups at a glance.</p>
            <span className="rgx-hero__chip"><RegistrarIcon name="shield" size={15} />{registrarAssignmentLabel}</span>
          </div>
          <div
            className={`rgx-owl${owlTalking ? " is-talking" : ""}`}
            onClick={owlSaysHello}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") owlSaysHello();
            }}
          >
            <span className="rgx-owl__bubble" aria-hidden="true">Need a hand with a pickup?</span>
            <OwlHelper pose="headset" />
          </div>
          <CapacityGauge />
        </section>

        <section className="rgx-card rgx-pad rgx-pipeline" aria-labelledby="rgx-pipeline-title">
          <div className="rgx-card__head">
            <h2 className="rgx-card__title" id="rgx-pipeline-title">Request pipeline</h2>
            <span className="rgx-muted-sm">Paid requests enter the queue automatically</span>
          </div>
          <div className="rgx-flow">
            {stages.map((stage) => (
              <button type="button" key={stage.tone} className={`rgx-stage rgx-stage--${stage.tone}`} onClick={stage.open}>
                <RegistrarIcon name={stage.icon} size={26} />
                <small>{stage.label}</small>
                <b><CountUp value={stage.value} /></b>
                <span>{stage.note}</span>
              </button>
            ))}
          </div>
          <div className="rgx-flow__track" aria-hidden="true"><i /><i /><i /></div>
          <p className="rgx-muted-sm">{LAPSED_LABEL} means payment wasn't received that day. {LAPSED_LABEL} requests are closed.</p>
        </section>

        <div className="rgx-grid rgx-grid--split">
          <section className="rgx-card rgx-pad" aria-labelledby="rgx-overview-waiting">
            <div className="rgx-card__head">
              <h2 className="rgx-card__title" id="rgx-overview-waiting">{WAITING_LABEL} <span className="rgx-count">{unclaimedRequests.length}</span></h2>
              <button type="button" className="rgx-btn rgx-btn--sm" onClick={() => changePage("queue-release")}>Open Pickup &amp; Release</button>
            </div>
            {unclaimedRequests.length === 0 ? (
              <div className="rgx-empty">
                <RegistrarServiceArt type="queue" />
                <p>{loading ? "Loading requests…" : "All caught up. Nothing is waiting for pickup."}</p>
              </div>
            ) : (
              <div className="rgx-rows">
                {unclaimedRequests.slice(0, 5).map((request) => (
                  <button
                    type="button"
                    key={request.id}
                    className="rgx-row"
                    onClick={() => {
                      changePage("queue-release");
                      setClaimResult(request);
                    }}
                  >
                    <Avatar name={studentName(request.student_id)} />
                    <span className="rgx-row__main">
                      <b>{studentLabel(request.student_id)}</b>
                      <span>{request.request_id} · {getDocumentNames(request)} · {pickupText(request)}</span>
                    </span>
                    <StatusPill {...requestStatusView(request)} />
                  </button>
                ))}
                {unclaimedRequests.length > 5 && (
                  <p className="rgx-muted-sm rgx-rows__more">+{unclaimedRequests.length - 5} more in Pickup &amp; Release</p>
                )}
              </div>
            )}
          </section>
          <RegistrarQueue {...queueProps}>
            {(queue) => (
              <section className="rgx-card rgx-pad rgx-window-card">
                {queue.feedback}
                {queue.window}
              </section>
            )}
          </RegistrarQueue>
        </div>

        <nav className="rgx-quicklinks" aria-label="Quick links">
          {quickLinks.map((link) => (
            <button type="button" key={link.title} className="rgx-card rgx-card--lift rgx-quicklink" onClick={link.open}>
              <RegistrarServiceArt type={link.art} />
              <strong>{link.title}</strong>
              <span>{link.text}</span>
              <span className="rgx-go" aria-hidden="true">→</span>
            </button>
          ))}
        </nav>
      </section>
    );
  };

  /* ---------- Document Requests (list and details side by side) ---------- */

  const renderRequestDetail = (request: RequestRecord) => {
    // Approved and paid shows as "Waiting for pickup", so the progress line does too.
    const step = request.status === "APPROVED" && request.payment_status === "PAID" ? 2 : requestProgressStep(request);
    const documents = getRequestDocuments(request);
    const members = groupMembers.filter((member) => member.request_id === request.request_id);
    const view = requestStatusView(request);
    const showPayment =
      request.payment_status === "PAID" ||
      request.payment_status === "UNPAID" ||
      request.status === "APPROVED" ||
      request.status === "PENDING";
    return (
      <div className="rgx-detail" key={request.id}>
        <button type="button" className="rgx-btn rgx-btn--sm rgx-detail__back" onClick={() => setSelected(null)}>
          <RegistrarIcon name="back" size={16} />Back to list
        </button>
        <header className="rgx-detail__head">
          <div>
            <span className="rgx-eyebrow">REQUEST DETAILS</span>
            <div className="rgx-detail__title">
              <h2>{request.request_id || request.id}</h2>
              <StatusPill {...view} />
              {showPayment && (
                <span className={`rgx-pill ${request.payment_status === "PAID" ? "rgx-pill--paid" : "rgx-pill--unpaid"}`}>
                  {request.payment_status === "PAID" ? "PAID" : "NOT YET PAID"}
                </span>
              )}
            </div>
          </div>
          <button type="button" className="rgx-icon-btn rgx-detail__close" onClick={() => setSelected(null)} aria-label="Close request details">
            <RegistrarIcon name="x" size={17} />
          </button>
        </header>

        {step >= 0 ? (
          <ol className="rgx-steps" aria-label="Request progress">
            {["Submitted", "Paid", WAITING_LABEL, "Picked up"].map((label, index) => {
              const state = index < step ? " is-done" : index === step ? " is-current" : "";
              return (
                <li
                  key={label}
                  className={`rgx-step${state}`}
                  style={{ "--rgx-i": index } as CSSProperties}
                  aria-current={index === step ? "step" : undefined}
                >
                  <span className="rgx-step__dot">{index < step ? "✓" : index + 1}</span>
                  <span className="rgx-step__label">{label}</span>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="rgx-note">This request is {view.label.toLowerCase()}.</p>
        )}

        <section className="rgx-detail__section">
          <h3 className="rgx-section-label">Request information</h3>
          <div className="rgx-fields rgx-fields--3">
            <div><span>Student</span><strong>{studentName(request.student_id)}</strong></div>
            <div><span>Student ID</span><strong>{request.student_id || "—"}</strong></div>
            <div><span>College / Course</span><strong>{studentCollegeCourse(request.student_id)}</strong></div>
            <div><span>Request Method</span><strong>{request.request_method === "WITH_OTHERS" ? "Group request" : request.request_method ? "Individual" : "—"}</strong></div>
            <div><span>Date Submitted</span><strong>{dateOnly(request.submitted_at || request.created_at)}</strong></div>
            {request.claiming_schedule_id && <div><span>Pickup slot</span><strong>{claimDateText(request.requested_date)} · {request.requested_time || "—"}</strong></div>}
            <div><span>Number of Copies</span><strong>{request.number_of_copies ?? "—"}</strong></div>
            {request.payment_stub_code && <div><span>Payment stub</span><strong className="rgx-mono">{request.payment_stub_code}</strong></div>}
            {Boolean(request.payment_confirmed_at) && <div><span>Payment confirmed</span><strong>{dateText(request.payment_confirmed_at)}</strong></div>}
          </div>
        </section>

        {request.request_method === "WITH_OTHERS" && (
          <section className="rgx-detail__section">
            <h3 className="rgx-section-label">Accompanying students</h3>
            {members.length ? members.map((member) => {
              const profile = studentProfile(member.student_id);
              const name = String(profile.name || profile.full_name || "Student");
              const memberDocuments = documents.filter((detail) => normalizeStudentId(detail.student_id) === normalizeStudentId(member.student_id));
              return (
                <div className="rgx-mini" key={member.id}>
                  <Avatar name={name} />
                  <div className="rgx-mini__main">
                    <strong>{name}</strong>
                    <span>{member.student_id}</span>
                    <dl className="rgx-mini__facts">
                      <div><dt>Course / College</dt><dd>{[profile.course, profile.program, profile.college].filter(Boolean).map(String).join(" · ") || "Not provided"}</dd></div>
                      <div><dt>Year / Status</dt><dd>{[profile.year_level, member.invitation_status || "PENDING"].filter(Boolean).map(String).join(" · ")}</dd></div>
                      <div><dt>Documents for this student</dt><dd>{memberDocuments.length > 0 ? memberDocuments.map(documentName).join(", ") : getDocumentNames(request)}</dd></div>
                    </dl>
                  </div>
                </div>
              );
            }) : <p className="rgx-muted">No accompanying students were recorded for this group request.</p>}
          </section>
        )}

        <section className="rgx-detail__section">
          <h3 className="rgx-section-label">Requested documents</h3>
          {documents.length > 0 ? (
            <div className="rgx-table-wrap">
              <table className="rgx-table">
                <thead><tr><th>Document</th><th>Qty</th><th className="is-num">Price</th></tr></thead>
                <tbody>
                  {documents.map((detail) => (
                    <tr key={detail.id}>
                      <td>{documentName(detail)}</td>
                      <td>{detail.quantity ?? 1}</td>
                      <td className="is-num">{detail.unit_price != null ? money(detail.unit_price) : detail.subtotal != null ? money(detail.subtotal) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><th scope="row" colSpan={2}>Request Total</th><td className="is-num"><strong>{money(request.total_amount)}</strong></td></tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <p className="rgx-muted">No separate document details were found for this request.</p>
          )}
        </section>

        <section className="rgx-detail__section">
          <h3 className="rgx-section-label">Purpose</h3>
          <p className="rgx-paragraph">{request.purpose?.trim() || "No purpose provided."}</p>
        </section>

        {(Boolean(request.rescheduled_at) || Number(request.reschedule_count || 0) > 0) && (
          <section className="rgx-detail__section">
            <h3 className="rgx-section-label">Rescheduling information</h3>
            <div className="rgx-fields rgx-fields--2">
              <div><span>Previous Pickup Date</span><strong>{claimDateText(request.previous_requested_date)}</strong></div>
              <div><span>Previous Pickup Period</span><strong>{request.previous_requested_time || "—"}</strong></div>
              <div><span>Reschedule Count</span><strong>{request.reschedule_count ?? 0}</strong></div>
              <div><span>Rescheduled At</span><strong>{request.rescheduled_at ? dateText(request.rescheduled_at) : "—"}</strong></div>
            </div>
          </section>
        )}

        {(request.decline_reason || request.cancellation_reason) && (
          <section className="rgx-detail__section">
            <h3 className="rgx-section-label">{request.decline_reason ? "Decline reason" : "Cancellation reason"}</h3>
            <p className="rgx-paragraph">{request.decline_reason || request.cancellation_reason}</p>
          </section>
        )}

        <section className="rgx-detail__section" data-tour="registrar-request-actions">
          <h3 className="rgx-section-label">Actions</h3>
          {requestActions(request)}
        </section>
      </div>
    );
  };

  const renderRequests = () => {
    const categories: [RequestCategory, string, number][] = [
      ["all", "All", requests.length],
      ["payment", "Awaiting payment", requests.filter((item) => ["PENDING", "APPROVED"].includes(item.status || "") && item.payment_status !== "PAID").length],
      ["paid", WAITING_LABEL, requests.filter((item) => item.payment_status === "PAID" && ["APPROVED", "PROCESSING", "READY_FOR_PICKUP"].includes(item.status || "")).length],
      ["rescheduled", "Rescheduled", requests.filter(isActiveRescheduledRequest).length],
      ["completed", "Picked up", requests.filter((item) => item.status === "COMPLETED").length],
      ["closed", "Closed", requests.filter(isClosedRequest).length],
    ];
    return (
      <section className="rgx-page rgx-requests">
        {pageHead("Document Requests", "Search requests or filter by payment and pickup status.")}
        <div className={`rgx-inbox${selected ? " has-selection" : ""}`}>
          <section className="rgx-card rgx-inbox__list" data-tour="registrar-request-list" aria-label="Document requests">
            <div className="rgx-inbox__top">
              <div className="rgx-inbox__filters">
                <div className="rgx-search">
                  <RegistrarIcon name="search" size={17} />
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search request ID, student ID, or document"
                    aria-label="Search document requests"
                  />
                  {search && <button type="button" className="rgx-search__clear" onClick={clearRequestSearch} aria-label="Clear request search">×</button>}
                </div>
                <select
                  className="rgx-select"
                  value={statusFilter}
                  aria-label="Filter by status"
                  onChange={(event) => { setStatusFilter(event.target.value as Status | "ALL"); setRequestCategory("all"); }}
                >
                  <option value="ALL">All statuses</option>
                  {STATUSES.map((status) => (
                    <option key={status} value={status}>{displayStatusLabel(status)}</option>
                  ))}
                </select>
              </div>
              <div className="rgx-chips" role="tablist" aria-label="Filter requests by workflow stage">
                {categories.map(([category, label, total]) => (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={requestCategory === category}
                    className={`rgx-chip${requestCategory === category ? " is-active" : ""}`}
                    key={category}
                    onClick={() => { setRequestCategory(category); setStatusFilter("ALL"); }}
                  >
                    {label}<span className="rgx-chip__count">{total}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="rgx-inbox__items" key={`${requestCategory}|${statusFilter}`}>
              {displayedRequestRows.length === 0 ? (
                <div className="rgx-empty">
                  <RegistrarServiceArt type="documents" />
                  <p>{loading ? "Loading requests..." : "No requests match these filters."}</p>
                </div>
              ) : displayedRequestRows.map((request, index) => (
                <button
                  type="button"
                  key={request.id}
                  className={`rgx-item${selected?.id === request.id ? " is-selected" : ""}`}
                  aria-pressed={selected?.id === request.id}
                  style={{ "--rgx-i": Math.min(index, 14) } as CSSProperties}
                  onClick={() => setSelected(request)}
                >
                  <Avatar name={studentName(request.student_id)} />
                  <span className="rgx-item__main">
                    <b>{request.request_id || request.id}</b>
                    <span>{studentLabel(request.student_id)} · {getDocumentNames(request)}</span>
                  </span>
                  <StatusPill {...requestStatusView(request)} />
                </button>
              ))}
            </div>
            <div className="rgx-inbox__foot">Showing {displayedRequestRows.length} of {filteredRequests.length} matching requests</div>
          </section>
          <section className="rgx-card rgx-inbox__detail" aria-live="polite" aria-label="Request details" data-tour="registrar-request-details">
            {selected ? renderRequestDetail(selected) : (
              <div className="rgx-empty rgx-empty--tall">
                <RegistrarServiceArt type="documents" />
                <h2>Select a request</h2>
                <p>Select a request from the list to view its complete details.</p>
              </div>
            )}
          </section>
        </div>
      </section>
    );
  };

  /* ---------- Pickup & Release ---------- */

  const renderClaiming = () => {
    const todayKey = today();
    const todaySlots = schedules
      .filter((schedule) => schedule.claimDate === todayKey)
      .reduce((total, schedule) => total + Number(schedule.availableSlot ?? schedule.availableSlots ?? schedule.slotCapacity ?? 0), 0);
    const upcomingSlots = schedules
      .filter((schedule) => Boolean(schedule.claimDate) && String(schedule.claimDate) >= todayKey)
      .slice(0, 3);

    return (
      <RegistrarQueue {...queueProps}>
        {(queue) => (
          <>
            <section className="rgx-page rgx-pickup">
              {pageHead("Pickup & Release", "Choose the request, verify the student, then confirm pickup.", queue.officeStatus)}
              {queue.feedback}
              <div className="rgx-pickup__grid">
                <section className="rgx-card rgx-pad rgx-waitlist" aria-labelledby="rgx-waitlist-title">
                  <div className="rgx-card__head">
                    <h2 className="rgx-card__title" id="rgx-waitlist-title">{WAITING_LABEL}</h2>
                    <span className="rgx-muted-sm">{unclaimedRequests.length} request{unclaimedRequests.length === 1 ? "" : "s"}</span>
                  </div>
                  <div className="rgx-search rgx-search--block">
                    <RegistrarIcon name="search" size={17} />
                    <input
                      id="registrar-release-search"
                      type="search"
                      value={releaseSearch}
                      onChange={(event) => {
                        setReleaseSearch(event.target.value);
                        setClaimResult(null);
                        setError("");
                      }}
                      placeholder="Find a request"
                      aria-label="Search requests waiting for pickup"
                    />
                  </div>
                  <div className="rgx-rows rgx-waitlist__rows">
                    {filteredReleaseRequests.map((request) => {
                      const pickupId = documentPickupStudentId(request);
                      const name = studentName(pickupId || request.student_id);
                      return (
                        <button
                          type="button"
                          key={request.id}
                          className={`rgx-row${claimResult?.id === request.id ? " is-selected" : ""}`}
                          aria-pressed={claimResult?.id === request.id}
                          onClick={() => {
                            setClaimResult(request);
                            clearFeedback();
                          }}
                        >
                          <Avatar name={name} />
                          <span className="rgx-row__main">
                            <b>{name === "Student" ? `Student ${pickupId}` : name}</b>
                            <span>{request.request_id} · Student {pickupId}</span>
                            <span>{getDocumentNames(request)} · {pickupText(request)}</span>
                          </span>
                        </button>
                      );
                    })}
                    {filteredReleaseRequests.length === 0 && (
                      <div className="rgx-empty">
                        <RegistrarServiceArt type="queue" />
                        <p>{loading ? "Loading requests…" : unclaimedRequests.length ? "No request matches your search." : "No requests waiting for pickup."}</p>
                      </div>
                    )}
                  </div>
                </section>

                <section className="rgx-card rgx-pad rgx-confirm" aria-live="polite" aria-labelledby="rgx-confirm-title">
                  <h2 className="rgx-card__title" id="rgx-confirm-title">Confirm pickup</h2>
                  {!claimResult ? (
                    unclaimedRequests.length === 0 && !loading ? (
                      <div className="rgx-empty rgx-done">
                        <svg className="rgx-done__check" viewBox="0 0 88 88" aria-hidden="true"><circle cx="44" cy="44" r="40" /><path d="M26 45l13 13 24-28" /></svg>
                        <b>All caught up!</b>
                        <p>Every waiting request has been picked up.</p>
                      </div>
                    ) : (
                      <div className="rgx-empty">
                        <RegistrarServiceArt type="queue" />
                        <p>Select a request when the student is here.</p>
                      </div>
                    )
                  ) : (
                    <div className="rgx-confirm__body rgx-fade-in" key={claimResult.id}>
                      <div className="rgx-confirm__id"><span className="rgx-eyebrow">Request ID</span><strong>{claimResult.request_id}</strong></div>
                      <div className="rgx-fields rgx-fields--2">
                        <div><span>Student</span><strong>{studentName(documentPickupStudentId(claimResult) || claimResult.student_id)}</strong></div>
                        <div><span>Student ID</span><strong>{documentPickupStudentId(claimResult)}</strong></div>
                        <div><span>Payment</span><strong>Paid{claimResult.payment_stub_code ? <> · <span className="rgx-mono">{claimResult.payment_stub_code}</span></> : null}</strong></div>
                        <div><span>Pickup date</span><strong>{claimResult.requested_date ? `${claimDateText(claimResult.requested_date)} · ${claimResult.requested_time || ""}` : "No pickup date assigned. Contact the Head Registrar."}</strong></div>
                      </div>
                      <h3 className="rgx-section-label">Requested documents</h3>
                      {getRequestDocuments(claimResult).length > 0 ? (
                        <ul className="rgx-doc-list">
                          {getRequestDocuments(claimResult).map((detail) => (
                            <li key={detail.id}>
                              <span>{documentName(detail)}</span>
                              <small>{detail.quantity ?? 1} {Number(detail.quantity ?? 1) === 1 ? "copy" : "copies"}</small>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="rgx-paragraph">{getDocumentNames(claimResult)}</p>
                      )}
                      {isGroupRequest(claimResult.request_method) && (
                        <>
                          <h3 className="rgx-section-label">Group participants</h3>
                          <GroupParticipantList
                            compact
                            participants={groupParticipants[claimResult.request_id || claimResult.id]}
                          />
                        </>
                      )}
                      <p className="rgx-note rgx-note--sun">
                        <RegistrarIcon name="id" />
                        <span>Check the student's ID before you release the document. Only a paid request can be released.</span>
                      </p>
                      <button
                        type="button"
                        className="rgx-btn rgx-btn--primary rgx-btn--lg rgx-btn--block"
                        disabled={busyId === claimResult.id}
                        onClick={(event) => void confirmPickup(event)}
                      >
                        <RegistrarIcon name="check" />
                        {busyId === claimResult.id ? "Saving…" : "Confirm pickup"}
                      </button>
                    </div>
                  )}
                </section>

                <div className="rgx-stack">
                  <section className="rgx-card rgx-pad rgx-window-card" data-tour="registrar-queue-panel">
                    {queue.window}
                  </section>
                  <section className="rgx-card rgx-pad rgx-availability" data-tour="registrar-claiming-slots" aria-labelledby="rgx-availability-title">
                    <h2 className="rgx-card__title" id="rgx-availability-title">Pickup availability</h2>
                    <p className="rgx-availability__today"><strong><CountUp value={todaySlots} /></strong> slots left today</p>
                    <div className="rgx-rows">
                      {upcomingSlots.map((schedule) => {
                        const left = Number(schedule.availableSlot ?? schedule.availableSlots ?? schedule.slotCapacity ?? 0);
                        return (
                          <div className="rgx-row rgx-row--static" key={schedule.id}>
                            <span className="rgx-row__main">
                              <b>{claimDateText(schedule.claimDate)} · {schedule.period || schedule.timeSlot || "Pickup period"}</b>
                              <span>Pickup period</span>
                            </span>
                            <span className={`rgx-slots${left < 6 ? " is-low" : ""}`}>{left} left</span>
                          </div>
                        );
                      })}
                      {upcomingSlots.length === 0 && <p className="rgx-empty-line">No upcoming pickup slots.</p>}
                    </div>
                  </section>
                </div>
              </div>

              <div className="rgx-stats" role="group" aria-label="Queue today">
                <div className="rgx-card rgx-card--lift rgx-stat"><span>Waiting</span><strong><CountUp value={queue.numbers.waiting} /></strong></div>
                <div className="rgx-card rgx-card--lift rgx-stat"><span>Served today</span><strong><CountUp value={queue.numbers.served} /></strong></div>
                <div className="rgx-card rgx-card--lift rgx-stat"><span>Avg. per student</span><strong>{queue.numbers.avgMinutes ? `${queue.numbers.avgMinutes} min` : "—"}</strong></div>
                <div className="rgx-card rgx-card--lift rgx-stat"><span>At the window</span><strong>{queue.numbers.atWindow}</strong></div>
              </div>

              <div className={`rgx-grid${queue.poster ? " rgx-grid--split" : ""}`}>
                <section className="rgx-card rgx-pad">{queue.line}</section>
                {queue.poster && <section className="rgx-card rgx-pad">{queue.poster}</section>}
              </div>
            </section>
            {queue.dialog}
          </>
        )}
      </RegistrarQueue>
    );
  };
  const renderHistory = () => renderReports();

  /* ---------- Transaction History & Reports ---------- */

  const renderReports = () => {
    const screenTitle = reportStatusFilter === "COMPLETED" || reportStatusFilter === "ALL"
      ? reportTitle
      : `Document requests with status ${displayStatusLabel(reportStatusFilter).toLowerCase()}`;
    const summary: [string, ReactNode][] = [
      ["Total requests", reportTableRows.length],
      ["Awaiting payment", reportTableRows.filter((request) => ["PENDING", "APPROVED"].includes(request.status || "") && request.payment_status !== "PAID").length],
      [WAITING_LABEL, reportTableRows.filter((request) => request.payment_status === "PAID" && !["COMPLETED", "EXPIRED", "DECLINED", "CANCELLED"].includes(request.status || "")).length],
      ["Picked up", reportTableRows.filter((request) => request.status === "COMPLETED").length],
      [LAPSED_LABEL, reportTableRows.filter((request) => request.status === "EXPIRED").length],
      ["Total amount", money(reportTableRows.reduce((total, request) => total + Number(request.total_amount || 0), 0))],
    ];
    return (
      <section className="rgx-page rgx-reports">
        {pageHead(
          "Transaction History & Reports",
          "Choose a period and status, then export the table to Excel.",
          <button type="button" className="rgx-btn rgx-btn--primary" onClick={exportReport}>
            <RegistrarIcon name="download" />Export to Excel
          </button>,
        )}
        <section className={`rgx-card rgx-pad rgx-filters${reportPeriod === "CUSTOM" ? " has-range" : ""}`} aria-label="Report filters">
          <label className="rgx-field">
            <span>Period</span>
            <select className="rgx-select" value={reportPeriod} onChange={(event) => setReportPeriod(event.target.value as typeof reportPeriod)}>
              <option value="DAY">Day</option>
              <option value="WEEK">Week</option>
              <option value="MONTH">Month</option>
              <option value="YEAR">Year</option>
              <option value="CUSTOM">Custom range</option>
            </select>
          </label>
          {reportPeriod === "CUSTOM" && (
            <>
              <label className="rgx-field">
                <span>From</span>
                <input className="rgx-input" type="date" value={reportStartDate} max={reportEndDate} onChange={(event) => setReportStartDate(event.target.value)} />
              </label>
              <label className="rgx-field">
                <span>To</span>
                <input className="rgx-input" type="date" value={reportEndDate} min={reportStartDate} onChange={(event) => setReportEndDate(event.target.value)} />
              </label>
            </>
          )}
          <label className="rgx-field rgx-field--grow">
            <span>Search</span>
            <input className="rgx-input" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Request, student, or document" />
          </label>
          <label className="rgx-field">
            <span>Status</span>
            <select className="rgx-select" value={reportStatusFilter} onChange={(event) => setReportStatusFilter(event.target.value as Status | "ALL")}>
              <option value="ALL">All active statuses</option>
              {(["PENDING", "APPROVED", "PROCESSING", "READY_FOR_PICKUP", "COMPLETED", "EXPIRED"] as Status[]).map((status) => (
                <option key={status} value={status}>{displayStatusLabel(status)}</option>
              ))}
            </select>
          </label>
        </section>

        <section className="rgx-card rgx-pad rgx-report-summary">
          <div className="rgx-report-summary__head">
            <div>
              <span className="rgx-eyebrow">CAMPUSERVE</span>
              <h2 className="rgx-card__title">{screenTitle}</h2>
              <p className="rgx-muted-sm">Period: {reportPeriodText}</p>
            </div>
            <span className="rgx-muted-sm">
              Generated {new Date().toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" })}
            </span>
          </div>
          <dl className="rgx-report-stats">
            {summary.map(([label, value]) => (
              <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
            ))}
          </dl>
        </section>

        <section className="rgx-card rgx-table-card" aria-label="Report table">
          <div className="rgx-table-wrap">
            <table className="rgx-table rgx-table--report">
              <thead>
                <tr><th>Request</th><th>Student</th><th>Documents</th><th>Submitted</th><th>Payment</th><th>Pickup</th><th className="is-num">Amount</th></tr>
              </thead>
              <tbody>
                {reportTableRows.map((request) => {
                  const name = studentName(request.student_id);
                  return (
                    <tr key={request.id}>
                      <td><strong>{request.request_id}</strong><StatusPill {...requestStatusView(request)} /></td>
                      <td>{name === "Student" ? request.student_id : <>{name}<small>{request.student_id}</small></>}</td>
                      <td>{getDocumentNames(request)}</td>
                      <td>{dateOnly(request.submitted_at || request.created_at)}</td>
                      <td>{request.payment_status === "PAID" ? "Paid" : "Unpaid"}</td>
                      <td>{request.requested_date ? `${claimDateText(request.requested_date)}${request.requested_time ? ` · ${request.requested_time}` : ""}` : "—"}</td>
                      <td className="is-num">{money(request.total_amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {reportTableRows.length === 0 && (
            <div className="rgx-empty">
              <RegistrarServiceArt type="reports" />
              <p>No transactions found for this period.</p>
            </div>
          )}
        </section>
        <p className="rgx-muted-sm">Showing {reportTableRows.length} of {reportRequests.length} requests in this period.</p>
      </section>
    );
  };

  /* ---------- Account Settings ---------- */

  const renderSettings = () => (
    <section className="rgx-page rgx-settings">
      {pageHead("Account Settings", "Personalize your workspace and manage account access.")}
      <div className="rgx-grid rgx-grid--halves">
        <section className="rgx-card rgx-pad" aria-labelledby="rgx-appearance-title">
          <h2 className="rgx-card__title" id="rgx-appearance-title">Appearance</h2>
          <p className="rgx-muted">Choose display preferences for this device.</p>
          <div className="rgx-settings__rows">
            <label className="rgx-setting">
              <span><b>Dark appearance</b></span>
              <input className="rgx-switch" type="checkbox" role="switch" checked={darkMode} onChange={(event) => setDarkMode(event.target.checked)} />
            </label>
            <label className="rgx-setting">
              <span><b>Compact workspace</b></span>
              <input className="rgx-switch" type="checkbox" role="switch" checked={compactMode} onChange={(event) => setCompactMode(event.target.checked)} />
            </label>
            <div className="rgx-setting rgx-setting--stack">
              <label htmlFor="registrar-text-size"><b>Text size</b><small>Make dashboard text easier to read.</small></label>
              <div className="rgx-range">
                <span aria-hidden="true">A</span>
                <input id="registrar-text-size" type="range" min="90" max="120" step="5" value={textSize} onChange={(event) => setTextSize(Number(event.target.value))} aria-valuetext={`${textSize}%`} />
                <span className="rgx-range__big" aria-hidden="true">A</span>
                <output htmlFor="registrar-text-size">{textSize}%</output>
              </div>
            </div>
          </div>
          <p className="rgx-muted-sm">These preferences are saved on this device for your account.</p>
        </section>
        <div className="rgx-stack">
          <section className="rgx-card rgx-pad" aria-labelledby="rgx-security-title">
            <h2 className="rgx-card__title" id="rgx-security-title">Security</h2>
            <p className="rgx-muted">Change your password through the secure password reset flow.</p>
            <div className="rgx-setting">
              <span><b>Password</b></span>
              <button type="button" className="rgx-btn rgx-btn--sm" aria-expanded={showPasswordInstructions} onClick={() => setShowPasswordInstructions((open) => !open)}>
                {showPasswordInstructions ? "Hide instructions" : "View instructions"}
              </button>
            </div>
            {showPasswordInstructions && <p className="rgx-note rgx-fade-in">Log out, select “Forgot Password” on the CampuServe sign-in page, then follow the instructions sent to your registered email.</p>}
          </section>
          <section className="rgx-card rgx-pad" aria-labelledby="rgx-session-title">
            <h2 className="rgx-card__title" id="rgx-session-title">Account session</h2>
            <p className="rgx-muted">Sign out when you finish using this workstation.</p>
            <button type="button" className="rgx-btn" onClick={handleLogout}><RegistrarIcon name="logout" />Log out</button>
          </section>
        </div>
      </div>

      {isRegistrarHead && (
        <section className="rgx-card rgx-pad rgx-danger" aria-labelledby="rgx-cleanup-title">
          <div className="rgx-card__head">
            <h2 className="rgx-card__title" id="rgx-cleanup-title">Start a clean request system</h2>
            <span className="rgx-pill rgx-pill--lapsed">Head Registrar only</span>
          </div>
          <p className="rgx-muted">This permanently deletes every document request, request detail, group member, queue ticket, claim record, and request notification.</p>
          <label className="rgx-field rgx-danger__confirm">
            <span>Type <strong>DELETE ALL DOCUMENT REQUESTS</strong> to confirm</span>
            <div className="rgx-danger__row">
              <input
                className="rgx-input"
                value={cleanupConfirmation}
                onChange={(event) => setCleanupConfirmation(event.target.value)}
                disabled={cleanupBusy}
                autoComplete="off"
              />
              <button
                type="button"
                className="rgx-btn rgx-btn--danger"
                disabled={cleanupBusy || cleanupConfirmation !== "DELETE ALL DOCUMENT REQUESTS"}
                onClick={() => void resetDocumentRequests()}
              >
                {cleanupBusy ? "Clearing…" : "Delete all document request records"}
              </button>
            </div>
          </label>
        </section>
      )}
    </section>
  );

  /* ---------- My Profile ---------- */

  const renderProfile = () => {
    const position = account.position || (isRegistrarHead ? "Head Registrar" : "Registrar Staff");
    const accountStatus = (account.status || "Active").replace(/_/g, " ");
    const stats = [
      { label: "Assigned requests", value: requests.length, open: () => openFilteredRequests() },
      { label: "Completed", value: requests.filter((request) => request.status === "COMPLETED").length, open: () => changePage("history") },
      { label: "In progress", value: requests.filter((request) => ["PENDING", "APPROVED", "PROCESSING"].includes(request.status || "")).length, open: () => { setRequestCategory("all"); setStatusFilter("ALL"); changePage("requests"); } },
    ];
    return (
      <section className="rgx-page rgx-profile">
        <section className="rgx-card rgx-pad rgx-profile__head">
          <span className="rgx-avatar rgx-avatar--xl is-online" aria-hidden="true">{initialsOf(registrarName)}</span>
          <div className="rgx-profile__who">
            <span className="rgx-eyebrow">REGISTRAR PROFILE</span>
            <h1>{registrarName}</h1>
            <p className="rgx-muted">{account.email || "No email on file"}</p>
            <div className="rgx-profile__chips">
              {account.employeeId && <span className="rgx-tag">Employee ID {account.employeeId}</span>}
              <span className={`rgx-tag${(account.status || "active").toLowerCase() === "active" ? " is-active" : ""}`}><i aria-hidden="true" />{accountStatus}</span>
              {account.campus && <span className="rgx-tag">{account.campus}</span>}
            </div>
          </div>
          <span className="rgx-pill rgx-pill--badge">{position}</span>
        </section>

        <h2 className="rgx-section-title">Your registrar activity</h2>
        <div className="rgx-profile__stats">
          {stats.map((stat) => (
            <button type="button" key={stat.label} className="rgx-card rgx-card--lift rgx-stat" onClick={stat.open}>
              <span>{stat.label}</span>
              <strong><CountUp value={stat.value} /></strong>
            </button>
          ))}
        </div>

        <div className="rgx-profile__grid">
          <section className="rgx-card rgx-pad" aria-labelledby="rgx-work-title">
            <div className="rgx-card__head">
              <h2 className="rgx-card__title" id="rgx-work-title">Work information</h2>
              <span className="rgx-eyebrow">REGISTRAR OFFICE</span>
            </div>
            <div className="rgx-fields rgx-fields--2">
              <div><span>Position</span><strong>{position}</strong></div>
              <div><span>Employee ID</span><strong>{account.employeeId || "Not provided"}</strong></div>
              <div><span>Department</span><strong>{account.department || "Not provided"}</strong></div>
              <div><span>Campus</span><strong>{account.campus || "Not provided"}</strong></div>
            </div>
          </section>
          <section className="rgx-card rgx-pad" aria-labelledby="rgx-contact-title">
            <div className="rgx-card__head">
              <h2 className="rgx-card__title" id="rgx-contact-title">Contact details</h2>
              <span className="rgx-eyebrow">ACCOUNT</span>
            </div>
            <div className="rgx-fields rgx-fields--1">
              <div><span>Full name</span><strong>{registrarName}</strong></div>
              <div><span>Email</span><strong>{account.email || "Not provided"}</strong></div>
              <div><span>Account status</span><strong>{accountStatus}</strong></div>
            </div>
            <p className="rgx-muted-sm">Need to update your staff details? Contact your system administrator.</p>
          </section>
          <section className="rgx-card rgx-pad rgx-profile__links" aria-labelledby="rgx-links-title">
            <h2 className="rgx-card__title" id="rgx-links-title">Quick links</h2>
            <button type="button" className="rgx-btn rgx-btn--block" onClick={() => changePage("messages")}>Open Messages <span aria-hidden="true">→</span></button>
            <button type="button" className="rgx-btn rgx-btn--block" onClick={() => changePage("settings")}>Account Settings <span aria-hidden="true">→</span></button>
            <button type="button" className="rgx-btn rgx-btn--block" onClick={handleLogout}>Log out <span aria-hidden="true">↗</span></button>
          </section>
        </div>
      </section>
    );
  };

  const renderRegistrarGuide = () => (
    <section className="rgx-page">
      <RegistrarUserGuide onStart={startRegistrarGuide} renderArt={(art) => <RegistrarServiceArt type={art} />} />
    </section>
  );

  /* ---------- Document Catalog & Prices ---------- */

  const renderCatalog = () => (
    <section className="rgx-page rgx-catalog">
      {pageHead("Document Catalog & Prices", "Update prices for new student requests and review each document's allowed quantities.")}
      <p className="rgx-note">Set catalog prices for standard documents. Requests for “Others” are priced by the Cashier before payment.</p>
      <div className="rgx-catalog__grid">
        {documentCatalog.map((item) => (
          <article className="rgx-card rgx-card--lift rgx-pad rgx-doc-card" key={item.id}>
            <div className="rgx-doc-card__head">
              <div>
                <span className="rgx-eyebrow">{item.id === "others" ? "Cashier-priced" : "Catalog document"}</span>
                <h2>{item.name}</h2>
                <span className="rgx-tag">{item.maxPerTransaction} max/request</span>
              </div>
              <RegistrarServiceArt type={catalogArt(item.name)} />
            </div>
            <dl className="rgx-doc-card__limits">
              <div><dt>Per 7 days</dt><dd>{item.maxPer7Days ?? "No limit"}</dd></div>
              <div><dt>Per 30 days</dt><dd>{item.maxPer30Days ?? "No limit"}</dd></div>
            </dl>
            {item.id === "others" ? (
              <p className="rgx-note">The Cashier enters the exact price after the student identifies the document.</p>
            ) : (
              <div className="rgx-doc-card__price">
                <label className="rgx-field">
                  <span>Price (₱)</span>
                  <input
                    className="rgx-input"
                    type="number"
                    min="0"
                    step="0.01"
                    value={catalogPriceDrafts[item.id] ?? ""}
                    placeholder="Set price"
                    onChange={(event) => setCatalogPriceDrafts((current) => ({ ...current, [item.id]: event.target.value }))}
                  />
                </label>
                <button
                  type="button"
                  className={`rgx-btn rgx-btn--primary${savedCatalogId === item.id ? " is-saved" : ""}`}
                  disabled={busyId === `catalog-${item.id}`}
                  onClick={async () => {
                    const raw = (catalogPriceDrafts[item.id] ?? "").trim();
                    if (!raw) { setError(`Enter a price for ${item.name} before students can request it.`); return; }
                    const value = Number(raw);
                    if (!Number.isFinite(value) || value < 0) { setError("Enter a valid price of zero or more."); return; }
                    setBusyId(`catalog-${item.id}`); clearFeedback();
                    try {
                      await saveDocumentPrice(item.id, value, { id: registrarId, name: registrarName });
                      setNotice(`${item.name} price updated. New requests will use this price.`);
                      setSavedCatalogId(item.id);
                      window.setTimeout(() => setSavedCatalogId((current) => (current === item.id ? "" : current)), 1400);
                    }
                    catch (saveError) { setError(saveError instanceof Error ? saveError.message : "Could not save this price."); }
                    finally { setBusyId(""); }
                  }}
                >
                  {busyId === `catalog-${item.id}` ? "Saving…" : savedCatalogId === item.id ? <><RegistrarIcon name="check" size={17} />Saved</> : "Save price"}
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );

  const renderPage = () => {
    switch (activePage) {
      case "overview":
        return renderOverview();
      case "requests":
        return renderRequests();
      case "queue-release":
      case "schedule":
      case "reschedule":
        return renderClaiming();
      case "catalog":
        return renderCatalog();
      case "history":
        return renderHistory();
      case "reports":
        return renderHistory();
      case "messages":
        return (
          <section className="rgx-page rgx-messages" data-tour="registrar-messages">
            {pageHead("Messages", "Student and team messages for the Registrar office.")}
            <MessagesPanel
              mode="staff"
              office="registrar"
              staffName={registrarName}
            />
          </section>
        );
      case "notifications":
        return renderNotifications();
      case "profile":
        return renderProfile();
      case "guide":
        return renderRegistrarGuide();
      case "settings":
        return renderSettings();
      default:
        return renderOverview();
    }
  };

  /* ---------- Shell: menu, top bar, daily limit strip ---------- */

  const unreadCount = unreadRequestNotifications.length + unreadStaffNotifications;
  const navPage = NAV_ALIASES[activePage] || activePage;
  const nothingToNotify = notifications.length === 0 && lowSlotNotifications.length === 0 && unclaimedRequestNotifications.length === 0;
  return (
    <div
      className={`rgx${darkMode ? " is-dark" : ""}${compactMode ? " is-compact" : ""}${menuOpen ? " is-menu-open" : ""}`}
      style={{ "--registrar-text-scale": textSize / 100 } as CSSProperties}
    >
      <aside className={`rgx-side registrar-menu${menuOpen ? " open" : ""}`} aria-label="Registrar menu">
        <div className="rgx-brand">
          <CampuServeLogo className="rgx-brand__logo" />
          <div className="rgx-brand__text">
            <b>CampuServe</b>
            <small>Registrar workspace</small>
          </div>
          <button
            type="button"
            className="menu-close-button rgx-side__close"
            onClick={() => setMenuOpen(false)}
            aria-label="Close navigation menu"
            title="Close menu"
          >
            <RegistrarIcon name="x" size={18} />
          </button>
        </div>
        <nav className="rgx-nav" id="registrar-navigation" aria-label="Registrar pages">
          {NAV_GROUPS.map((group) => (
            <div className="rgx-nav__group" key={group.label} role="group" aria-label={group.label}>
              <span className="rgx-nav__heading" aria-hidden="true">{group.label}</span>
              {group.items.map((item) => {
                const active = navPage === item.page;
                return (
                  <button
                    type="button"
                    key={item.page}
                    data-tour={item.tour}
                    className={`rgx-nav__item${active ? " is-active" : ""}`}
                    aria-current={active ? "page" : undefined}
                    title={item.label}
                    onClick={() => {
                      if (item.page === "requests") {
                        openFilteredRequests();
                        setNotificationsOpen(false);
                        if (window.matchMedia(COMPACT_MENU_QUERY).matches) setMenuOpen(false);
                      } else {
                        changePage(item.page);
                      }
                    }}
                  >
                    <RegistrarIcon name={item.icon} />
                    <span className="rgx-nav__label">{item.label}</span>
                    {item.page === "messages" && <UnreadMessagesBadge office="registrar" />}
                    {item.page === "notifications" && unreadCount > 0 && (
                      <span className="rgx-nav__badge" aria-label={`${unreadCount} unread notifications`}>{unreadCount > 9 ? "9+" : unreadCount}</span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <div className="rgx-me">
          <span className="rgx-avatar is-online" aria-hidden="true">{initialsOf(registrarName)}</span>
          <div className="rgx-me__text">
            <b>{registrarName}</b>
            <small>{isRegistrarHead ? "Head Registrar" : "Registrar Staff"}</small>
          </div>
          <button type="button" className="rgx-me__logout" onClick={handleLogout} aria-label="Log out" title="Log out">
            <RegistrarIcon name="logout" size={18} />
          </button>
        </div>
      </aside>
      <div className="rgx-scrim" onClick={() => setMenuOpen(false)} aria-hidden="true" />

      <main className="rgx-main">
        <header className="rgx-topbar">
          <button
            type="button"
            className="rgx-icon-btn rgx-menu-btn"
            onClick={() => setMenuOpen((current) => !current)}
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-controls="registrar-navigation"
            aria-expanded={menuOpen}
          >
            <RegistrarIcon name="menu" />
          </button>
          <div className="rgx-topbar__title">
            <strong>{PAGE_TITLES[activePage] || "Registrar"}</strong>
            <small>Registrar</small>
          </div>
          <div className="rgx-search rgx-topbar__search">
            <RegistrarIcon name="search" size={17} />
            <input
              value={search}
              onChange={(event) => openSearch(event.target.value)}
              placeholder="Search requests..."
              aria-label="Search document requests"
            />
            {search && <button type="button" className="rgx-search__clear" onClick={clearRequestSearch} aria-label="Clear request search">×</button>}
          </div>
          <button
            type="button"
            className="rgx-icon-btn rgx-theme-btn"
            onClick={() => setDarkMode((current) => !current)}
            aria-label="Dark appearance"
            aria-pressed={darkMode}
            title={darkMode ? "Switch to light appearance" : "Switch to dark appearance"}
          >
            <RegistrarIcon name={darkMode ? "sun" : "moon"} />
          </button>
          <button type="button" className="rgx-icon-btn" onClick={() => changePage("messages")} aria-label="Open messages" title="Messages">
            <RegistrarIcon name="messages" />
            <UnreadMessagesBadge office="registrar" />
          </button>
          <div className="rgx-bell" ref={bellRef}>
            <button
              type="button"
              className={`rgx-icon-btn${unreadCount > 0 ? " is-ringing" : ""}`}
              onClick={openNotifications}
              aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
              aria-expanded={notificationsOpen}
              title="Notifications"
            >
              <RegistrarIcon name="bell" />
              {unreadCount > 0 && <span className="rgx-badge" aria-hidden="true">{unreadCount > 9 ? "9+" : unreadCount}</span>}
            </button>
            {notificationsOpen && (
              <div className="rgx-pop" role="dialog" aria-label="Notifications">
                <div className="rgx-pop__head">
                  <strong>Notifications</strong>
                  <button type="button" className="rgx-icon-btn rgx-icon-btn--sm" onClick={() => setNotificationsOpen(false)} aria-label="Close notifications">
                    <RegistrarIcon name="x" size={16} />
                  </button>
                </div>
                {nothingToNotify ? (
                  <p className="rgx-empty-line">No new notifications.</p>
                ) : (
                  <div className="rgx-pop__list">
                    {lowSlotNotifications.slice(0, 4).map((item) => (
                      <button type="button" key={item.id} className={`rgx-row rgx-note-row${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openScheduleAlert(item.id)}>
                        <span className="rgx-note-icon rgx-note-icon--sun"><RegistrarIcon name="bell" size={17} /></span>
                        <span className="rgx-row__main"><b>{lowSlotNotificationTitle(item.title)}</b><span>{item.message}</span></span>
                      </button>
                    ))}
                    {unclaimedRequestNotifications.slice(0, 4).map((item) => (
                      <button type="button" key={item.id} className={`rgx-row rgx-note-row${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openUnclaimedRequestNotification(item.id, item.relatedId)}>
                        <span className="rgx-note-icon rgx-note-icon--done"><RegistrarIcon name="check" size={17} /></span>
                        <span className="rgx-row__main"><b>{item.title}</b><span>{item.message}</span></span>
                      </button>
                    ))}
                    {notifications.slice(0, 8).map((request) => (
                      <button type="button" key={request.id} className={`rgx-row rgx-note-row${readNotificationIds.includes(request.id) ? "" : " is-unread"}`} onClick={() => openNotification(request)}>
                        <span className="rgx-note-icon"><RegistrarIcon name="file" size={17} /></span>
                        <span className="rgx-row__main"><b>{notificationCopy(request)}</b><span>{notificationTime(request)}</span></span>
                      </button>
                    ))}
                  </div>
                )}
                {(notifications.length > 8 || lowSlotNotifications.length > 4 || unclaimedRequestNotifications.length > 4) && (
                  <button type="button" className="rgx-link rgx-pop__all" onClick={() => { setNotificationsOpen(false); setActivePage("notifications"); setSelectedNotificationId(""); }}>
                    View all notifications
                  </button>
                )}
              </div>
            )}
            {newRequestToast && (
              <div className="rgx-arrival" role="status" aria-live="polite">
                <span className="rgx-arrival__mark" aria-hidden="true">!</span>
                <div className="rgx-arrival__copy">
                  <strong>
                    {newRequestToast.count} new request{newRequestToast.count === 1 ? "" : "s"} {newRequestToast.type === "login" ? "sent to the Cashier" : "received"}
                  </strong>
                  <button
                    type="button"
                    className="rgx-link"
                    onClick={() => {
                      setActivePage("requests");
                      setStatusFilter("PENDING");
                      setSearch("");
                      setSelected(null);
                      setNotificationsOpen(false);
                      setNewRequestToast(null);
                      if (window.matchMedia(COMPACT_MENU_QUERY).matches) setMenuOpen(false);
                    }}
                  >
                    View new requests <span aria-hidden="true">→</span>
                  </button>
                </div>
                <button type="button" className="rgx-icon-btn rgx-icon-btn--sm" onClick={() => setNewRequestToast(null)} aria-label="Dismiss new request notification">
                  <RegistrarIcon name="x" size={15} />
                </button>
              </div>
            )}
          </div>
          <span className="rgx-avatar rgx-topbar__avatar is-online" aria-hidden="true">{initialsOf(registrarName)}</span>
        </header>

        <div className={`rgx-capacity${capacityEditorOpen ? " is-editing" : ""}`}>
          <strong className="rgx-capacity__label">Daily request limit</strong>
          <DailyRequestCapacity
            canEdit={isRegistrarHead}
            actor={{ id: registrarId, name: registrarName }}
          />
          {isRegistrarHead && (
            <div className="rgx-capacity__edit">
              <span className="rgx-muted-sm">Head Registrar</span>
              <button type="button" className="rgx-link" aria-expanded={capacityEditorOpen} onClick={() => setCapacityEditorOpen((open) => !open)}>
                {capacityEditorOpen ? "Done" : "Edit limit"}
              </button>
            </div>
          )}
        </div>

        <div className={`rgx-content${activePage === "requests" ? " is-fill" : ""}`} key={activePage}>
          {renderPage()}
        </div>
      </main>

      <div className="rgx-toasts" aria-live="polite">
        {error && (
          <div className="rgx-toast rgx-toast--error" role="alert" key={`error-${error}`}>
            <RegistrarIcon name="x" size={18} />
            <span>{error}</span>
            <button type="button" onClick={() => setError("")} aria-label="Dismiss message">×</button>
          </div>
        )}
        {notice && (
          <div className="rgx-toast" role="status" key={`notice-${notice}`}>
            <RegistrarIcon name="check" size={18} />
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice("")} aria-label="Dismiss message">×</button>
          </div>
        )}
      </div>

      {registrarGuideSteps && (
        <StudentGuide
          steps={registrarGuideSteps as GuideStep[]}
          onClose={() => setRegistrarGuideSteps(null)}
          onNavigate={(page) => setActivePage(page)}
          onMenu={setMenuOpen}
        />
      )}
    </div>
  );
}
