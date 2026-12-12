import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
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
import "./RegistrarDashboard.css";
import "../../theme/studentFonts.css";
import CampuServeLogo from "../../components/CampuServeLogo";
import MessagesPanel from "../../components/messaging/MessagesPanel";
import UnreadMessagesBadge from "../../components/messaging/UnreadMessagesBadge";
import DailyRequestCapacity from "../../components/request-capacity/DailyRequestCapacity";
import StudentGuide from "../../components/guide/StudentGuide";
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

function RegistrarMenuIcon({ name, size = 18 }: { name: string; size?: number }) {
  const props = {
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

function RegistrarNavLabel({ icon, children }: { icon: string; children: ReactNode }) {
  return <span className="registrar-nav-label"><RegistrarMenuIcon name={icon}/><span>{children}</span></span>;
}

function RegistrarServiceArt({ type }: { type: "documents" | "queue" | "schedule" | "reports" }) {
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

const BellIcon = () => (
  <svg
    className="topbar-svg-icon"
    viewBox="0 0 24 24"
    width="19"
    height="19"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
    <path d="M10 21h4" />
  </svg>
);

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
  const [menuOpen, setMenuOpen] = useState(true);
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
    if (window.matchMedia("(max-width: 900px)").matches) {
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
    if (window.matchMedia("(max-width: 900px)").matches) setMenuOpen(false);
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
        case "closed": return request.status === "DECLINED" || request.status === "CANCELLED";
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
    if (window.matchMedia("(max-width: 900px)").matches) setMenuOpen(false);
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
    if (window.matchMedia("(max-width: 900px)").matches) setMenuOpen(false);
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
    if (window.matchMedia("(max-width: 900px)").matches) setMenuOpen(false);
  };

  const renderNotifications = () => {
    const selectedNotification = notifications.find((request) => request.id === selectedNotificationId) || null;
    return (
      <section className="registrar-page">
        {heading("Notifications", "Recent request updates and pickup reminders.")}
        <div className="registrar-notification-page">
          <div className="registrar-notification-page-list" data-tour="registrar-notification-list">
            {unclaimedRequestNotifications.map((item) => <button type="button" key={item.id} className={`registrar-notification-page-row${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openUnclaimedRequestNotification(item.id, item.relatedId)}><strong>{item.title}</strong><small>{dateText(item.createdAt)}</small><span>{item.message}</span></button>)}
            {lowSlotNotifications.map((item) => <button type="button" key={item.id} className={`registrar-notification-page-row${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openScheduleAlert(item.id)}><strong>{lowSlotNotificationTitle(item.title)}</strong><small>{dateText(item.createdAt)}</small><span>{item.message}</span></button>)}
            {notifications.length === 0 && lowSlotNotifications.length === 0 && unclaimedRequestNotifications.length === 0 ? <div className="rd-empty">No notifications right now.</div> : notifications.map((request) => (
              <button type="button" key={request.id} className={`registrar-notification-page-row${request.id === selectedNotificationId ? " is-selected" : ""}${readNotificationIds.includes(request.id) ? "" : " is-unread"}`} onClick={() => openNotification(request)}>
                <strong>{notificationCopy(request)}</strong>
                <small>{notificationTime(request)}</small>
                <span>{request.request_id} · Student {request.student_id}</span>
              </button>
            ))}
          </div>
          <div className="registrar-notification-page-detail" data-tour="registrar-notification-detail">
            {selectedNotification ? <>
              <span className="rd-detail-label">REQUEST NOTIFICATION</span>
              <h2>{selectedNotification.request_id}</h2>
              <div className="rd-detail-grid">
                <div><span>Request type</span><strong>{selectedNotification.request_method === "WITH_OTHERS" ? "Group document request" : "Solo document request"}</strong></div>
                <div><span>Student</span><strong>{String(studentAccountsById[normalizeStudentId(selectedNotification.student_id)]?.name || studentAccountsById[normalizeStudentId(selectedNotification.student_id)]?.full_name || "Student")}</strong></div>
                <div><span>Student ID</span><strong>{selectedNotification.student_id}</strong></div>
                <div><span>College / Course</span><strong>{[studentAccountsById[normalizeStudentId(selectedNotification.student_id)]?.college, studentAccountsById[normalizeStudentId(selectedNotification.student_id)]?.course, studentAccountsById[normalizeStudentId(selectedNotification.student_id)]?.program].filter(Boolean).map(String).join(" · ") || "Not provided"}</strong></div>
                <div><span>Submitted</span><strong>{dateText(selectedNotification.submitted_at || selectedNotification.created_at)}</strong></div>
                <div><span>Status</span><strong>{statusLabel(selectedNotification.status)}</strong></div>
                <div><span>Total amount</span><strong>{money(selectedNotification.total_amount)}</strong></div>
              </div>
              <h3>Requested documents</h3>
              <div className="registrar-notification-document-lines">{getRequestDocuments(selectedNotification).map((detail) => <div key={detail.id}><strong>{documentName(detail)}</strong><span>Qty {detail.quantity ?? 1}</span><span>{detail.unit_price != null ? money(detail.subtotal ?? Number(detail.unit_price) * Number(detail.quantity || 1)) : detail.subtotal != null ? money(detail.subtotal) : "Price not set yet"}</span></div>)}</div>
              {selectedNotification.request_method === "WITH_OTHERS" && <div className="registrar-notification-members">
                <h3>Accompanying students</h3>
                {groupMembers.filter((member) => member.request_id === selectedNotification.request_id).map((member) => {
                  const profile = studentAccountsById[normalizeStudentId(member.student_id)] || {};
                  return <div key={member.id}><strong>{String(profile.name || profile.full_name || "Student")}</strong><span>{member.student_id} · {member.invitation_status || "PENDING"}</span><small>{[profile.course, profile.program, profile.year_level, profile.college].filter(Boolean).map(String).join(" · ") || "Student information not provided"}</small></div>;
                })}
              </div>}
              {selectedNotification.purpose && <><h3>Purpose</h3><p>{selectedNotification.purpose}</p></>}
              <button type="button" className="primary-button" onClick={() => { setActivePage("requests"); setSelected(selectedNotification); setStatusFilter("ALL"); setSearch(""); setNotificationsOpen(false); setNewRequestToast(null); if (window.matchMedia("(max-width: 900px)").matches) setMenuOpen(false); }}>{"→ Go to Document Requests"}</button>
            </> : <div className="rd-empty">Choose a notification to view its complete information.</div>}
          </div>
        </div>
      </section>
    );
  };
  const releaseClaim = async () => {
    if (!claimResult) return;
    if (claimResult.payment_status !== "PAID") {
      setError("Only a paid document request can be released.");
      return;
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
    } catch (releaseError) {
      setClaimResult(null);
      setError(
        `Could not release documents: ${
          releaseError instanceof Error
            ? releaseError.message
            : "Unknown error"
        }`,
      );
    } finally {
      setBusyId("");
    }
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

  const requestActions = (request: RequestRecord) => (
    <p className="rd-muted">
      {request.status === "PENDING" ||
      (request.status === "APPROVED" && request.payment_status !== "PAID")
        ? "Waiting for payment."
        : request.status === "COMPLETED"
          ? "Picked up and released."
          : request.status === "EXPIRED"
            ? "Expired because payment was not received that day."
            : "Paid and waiting for pickup."}
    </p>
  );

  const heading = (
    title: string,
    description?: string,
  ) => <div className="page-heading registrar-page-heading-sr"><h1>{title}</h1>{description && <p>{description}</p>}</div>;
  const renderOverview = () => (
    <section className="registrar-page">
      <section className="ugx-hero registrar-overview-hero" data-tour="registrar-overview">
        <div className="ugx-hero__copy">
          <span className="ugx-eyebrow">REGISTRAR WORKSPACE</span>
          <h2>Registrar: {registrarName}</h2>
          <p>Requests, payments, and pickups at a glance.</p>
          <span className="registrar-overview-assignment">{registrarAssignmentLabel}</span>
        </div>
        <div className="registrar-overview-hero-art" aria-label="CampuServe Owl assistant"><OwlHelper pose="headset" /></div>
      </section>
      <div className="stats-grid">
        <button
          className="stat-card stat-card-button"
          onClick={() => openRequestCategory("payment")}
        >
          <div className="stat-card-top"><span>Awaiting payment</span></div>
          <strong>{requests.filter((request) =>
            request.status === "PENDING" ||
            request.status === "APPROVED" && request.payment_status !== "PAID",
          ).length}</strong>
          <p>Payment not yet recorded</p>
        </button>
        <button
          className="stat-card stat-card-button"
          onClick={() => changePage("queue-release")}
        >
          <div className="stat-card-top"><span>In queue</span></div>
          <strong>{processingCount}</strong>
          <p>Waiting for document preparation</p>
        </button>
        <button
          className="stat-card stat-card-button"
          onClick={() => openFilteredRequests("EXPIRED")}
        >
          <div className="stat-card-top"><span>Expired</span></div>
          <strong>
            {count("EXPIRED")}
          </strong>
          <p>Payment wasn&apos;t received that day</p>
        </button>
        <button
          className="stat-card stat-card-button"
          onClick={() =>
            openFilteredRequests(
              "COMPLETED",
            )
          }
        >
          <div className="stat-card-top"><span>Picked up today</span></div>
          <strong>{completedToday}</strong>
          <p>Marked done at pickup</p>
        </button>
      </div>
      <div className="services-section">
        <div className="services-heading"><h2>Quick links</h2></div>
        <div className="services-grid">
          <button
            className="service-card"
            onClick={() => openFilteredRequests()}
          >
            <RegistrarServiceArt type="documents" />
            <div>
              <strong>
                Document Requests
              </strong>
              <span>
                Search requests and check their status.
              </span>
            </div>
            <span className="service-arrow">
              →
            </span>
          </button>
          <button
            className="service-card"
            onClick={() =>
              changePage("queue-release")
            }
          >
            <RegistrarServiceArt type="queue" />
            <div>
              <strong>
                Pickup & Release
              </strong>
              <span>
                Mark a request done when the student picks it up.
              </span>
            </div>
            <span className="service-arrow">
              →
            </span>
          </button>
          <button
            className="service-card"
            onClick={() =>
              changePage("history")
            }
          >
            <RegistrarServiceArt type="reports" />
            <div>
              <strong>
                Transaction History & Reports
              </strong>
              <span>
                Filter, export, or print records.
              </span>
            </div>
            <span className="service-arrow">
              →
            </span>
          </button>
        </div>
      </div>
    </section>
  );
  const renderRequests = () => (
    <section className="registrar-page">
      {heading(
        "Document Requests",
        "Search requests or filter by payment and pickup status.",
      )}
      <div className="rd-toolbar rd-request-toolbar" data-tour="registrar-request-list">
        <div className="rd-search-control request-search-control">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search request ID, student ID, or document"
            aria-label="Search document requests"
          />
          {search && <button type="button" className="rd-search-clear" onClick={clearRequestSearch} aria-label="Clear request search">×</button>}
        </div>
        <select
          value={statusFilter}
          onChange={(event) => { setStatusFilter(event.target.value as Status | "ALL"); setRequestCategory("all"); }}
        >
          <option value="ALL">
            All statuses
          </option>
          {STATUSES.map((status) => (
            <option
              key={status}
              value={status}
            >
              {statusLabel(status)}
            </option>
          ))}
        </select>
      </div>
      <div className="rd-request-workspace">
          <div className="rd-request-worklists">
          <div className="rd-request-category-tabs" role="tablist" aria-label="Filter requests by workflow stage">
            {([
              ["all", "All", requests.length],
              ["payment", "Awaiting payment", requests.filter((item) => ["PENDING", "APPROVED"].includes(item.status || "") && item.payment_status !== "PAID").length],
              ["paid", "In queue", requests.filter((item) => item.payment_status === "PAID" && ["APPROVED", "PROCESSING", "READY_FOR_PICKUP"].includes(item.status || "")).length],
              ["rescheduled", "Rescheduled", requests.filter(isActiveRescheduledRequest).length],
              ["completed", "Picked up", requests.filter((item) => item.status === "COMPLETED").length],
              ["closed", "Closed", requests.filter((item) => item.status === "DECLINED" || item.status === "CANCELLED").length],
            ] as [RequestCategory, string, number][]).map(([category, label, total]) => (
              <button type="button" role="tab" aria-selected={requestCategory === category} className={`rd-request-category-tab${requestCategory === category ? " is-active" : ""}`} key={category} onClick={() => { setRequestCategory(category); setStatusFilter("ALL"); }}>
                {label}<span>{total}</span>
              </button>
            ))}
          </div>
          <div className="rd-request-table-card">
            <div className="rd-request-list-caption"><strong>Document requests</strong><span>{displayedRequestRows.length} shown</span></div>
            <div className="rd-table-wrap">
              <table className="rd-table rd-unified-request-table">
                <thead><tr>
                  <th>Request ID</th><th>Student ID</th><th>Documents</th><th>Submitted / Pickup</th><th>Status / Payment</th><th>Action</th>
                </tr></thead>
                <tbody>{displayedRequestRows.map((request) => (
                  <tr key={request.id} className={selected?.id === request.id ? "selected-row" : ""} onClick={() => setSelected(request)}>
                    <td><strong>{request.request_id || request.id}</strong></td>
                    <td>{request.student_id || "—"}</td>
                    <td><div className="document-cell">{getDocumentNames(request)}</div></td>
                    <td>{request.claiming_schedule_id ? `${claimDateText(request.requested_date)}${request.requested_time ? ` · ${request.requested_time}` : ""}` : dateOnly(request.submitted_at || request.created_at)}</td>
                    <td><div className="rd-request-state"><span className={`rd-status ${isActiveRescheduledRequest(request) ? "rescheduled" : String(request.status || "PENDING").toLowerCase()}`}>{isActiveRescheduledRequest(request) ? "Rescheduled" : statusLabel(request.status)}</span>{request.payment_status === "PAID" ? <span className="rd-payment-status paid">Paid</span> : ["PENDING", "APPROVED"].includes(request.status || "") ? <span className="rd-payment-status unpaid">Not yet paid</span> : null}</div></td>
                    <td><button type="button" className="rd-small-button" onClick={(event) => { event.stopPropagation(); setSelected(request); }}>View</button></td>
                  </tr>
                ))}</tbody>
              </table>
              {displayedRequestRows.length === 0 && <div className="rd-empty">{loading ? "Loading requests..." : "No requests match these filters."}</div>}
            </div>
            <div className="rd-request-table-footer">Showing {displayedRequestRows.length} of {filteredRequests.length} matching requests</div>
          </div>
        </div>
        <div key={selected?.id || "request-details-empty"} className={`rd-detail-panel ${selected ? "has-selected-request" : ""}`} aria-live="polite" data-tour="registrar-request-details">
          {selected ? (
            <>
              <div className="rd-detail-header">
                <div>
                  <span className="rd-detail-label">REQUEST DETAILS</span>
                  <div className="rd-detail-title-row">
                    <h2>{selected.request_id || selected.id}</h2>
                    <span
                      className={`rd-status ${String(selected.status || "PENDING").toLowerCase()}`}
                    >
                      {statusLabel(selected.status)}
                    </span>
                    {(selected.payment_status === "PAID" || selected.payment_status === "UNPAID" || selected.status === "APPROVED" || selected.status === "PENDING") && (
                      <span className={`rd-payment-status ${selected.payment_status === "PAID" ? "paid" : "unpaid"}`}>
                        {selected.payment_status === "PAID" ? "PAID" : "NOT YET PAID"}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  className="rd-detail-close"
                  onClick={() =>
                    setSelected(null)
                  }
                >
                  ×
                </button>
              </div>
              {requestProgressStep(selected) >= 0 ? (
                <div className="rd-request-progress" aria-label="Request progress">
                  {["Submitted", "Paid", "In queue", "Picked up"].map((step, index) => {
                    const current = requestProgressStep(selected);
                    const state = index < current ? "is-done" : index === current ? "is-current" : "";
                    return <div className={`rd-request-progress-step ${state}`} key={step}><span className="rd-request-progress-dot">{index < current ? "✓" : index + 1}</span><span>{step}</span></div>;
                  })}
                </div>
              ) : <div className="rd-request-closed-note">This request is {statusLabel(selected.status).toLowerCase()}.</div>}
              <div className="rd-request-detail-cards">
                <section className="rd-detail-section rd-detail-card rd-request-info-card">
                  <h3>Request Information</h3>
                  <div className="rd-detail-grid">
                    <div><span>Student</span><strong>{String(studentAccountsById[normalizeStudentId(selected.student_id)]?.name || studentAccountsById[normalizeStudentId(selected.student_id)]?.full_name || "Student")}</strong></div>
                    <div><span>Student ID</span><strong>{selected.student_id || "—"}</strong></div>
                    <div><span>College / Course</span><strong>{[studentAccountsById[normalizeStudentId(selected.student_id)]?.college, studentAccountsById[normalizeStudentId(selected.student_id)]?.course, studentAccountsById[normalizeStudentId(selected.student_id)]?.program].filter(Boolean).map(String).join(" · ") || "Not provided"}</strong></div>
                    <div><span>Request Method</span><strong>{selected.request_method === "WITH_OTHERS" ? "Group request" : selected.request_method ? "Individual" : "—"}</strong></div>
                    <div><span>Date Submitted</span><strong>{dateOnly(selected.submitted_at || selected.created_at)}</strong></div>
                    {selected.claiming_schedule_id && <div><span>Pickup slot</span><strong>{claimDateText(selected.requested_date)} · {selected.requested_time || "—"}</strong></div>}
                    <div><span>Number of Copies</span><strong>{selected.number_of_copies ?? "—"}</strong></div>
                  </div>
                  {Boolean(selected.payment_stub_code || selected.payment_confirmed_at) && (
                    <div className="rd-request-payment-meta">
                      {selected.payment_stub_code && <span>Payment stub <strong>{selected.payment_stub_code}</strong></span>}
                      {Boolean(selected.payment_confirmed_at) && <span>Payment confirmed {dateText(selected.payment_confirmed_at)}</span>}
                    </div>
                  )}
                </section>

                {selected.request_method === "WITH_OTHERS" && (
                  <section className="rd-detail-section rd-detail-card rd-group-students-card">
                    <h3>Accompanying Students</h3>
                    {groupMembers.filter((member) => member.request_id === selected.request_id).length ? (
                      <div className="rd-group-student-list">
                        {groupMembers.filter((member) => member.request_id === selected.request_id).map((member) => {
                          const profile = studentAccountsById[normalizeStudentId(member.student_id)] || {};
                          const memberDocuments = getRequestDocuments(selected).filter((detail) => normalizeStudentId(detail.student_id) === normalizeStudentId(member.student_id));
                          return <article key={member.id}>
                            <div><strong>{String(profile.name || profile.full_name || "Student")}</strong><span>{member.student_id}</span></div>
                            <div><span>Course / College</span><strong>{[profile.course, profile.program, profile.college].filter(Boolean).map(String).join(" · ") || "Not provided"}</strong></div>
                            <div><span>Year / Status</span><strong>{[profile.year_level, member.invitation_status || "PENDING"].filter(Boolean).map(String).join(" · ")}</strong></div>
                            <div><span>Documents for this student</span><strong>{memberDocuments.length > 0 ? memberDocuments.map(documentName).join(", ") : getDocumentNames(selected)}</strong></div>
                          </article>;
                        })}
                      </div>
                    ) : <p className="rd-muted">No accompanying students were recorded for this group request.</p>}
                  </section>
                )}

                <section className="rd-detail-section rd-detail-card rd-documents-card">
                  <h3>Requested Documents</h3>
                  {getRequestDocuments(selected).length > 0 ? (
                    <div className="rd-document-lines">
                      <div className="rd-document-line rd-document-line-heading">
                        <span>Document</span><span>Qty</span><span>Price</span>
                      </div>
                      {getRequestDocuments(selected).map((detail) => (
                        <div className="rd-document-line" key={detail.id}>
                          <strong>{documentName(detail)}</strong>
                          <span>{detail.quantity ?? 1}</span>
                          <span>{detail.unit_price != null ? money(detail.unit_price) : detail.subtotal != null ? money(detail.subtotal) : "—"}</span>
                        </div>
                      ))}
                      <div className="rd-document-total">
                        <span>Request Total</span>
                        <strong>{money(selected.total_amount)}</strong>
                      </div>
                    </div>
                  ) : (
                    <p className="rd-muted">No separate document details were found for this request.</p>
                  )}
                </section>

                <section className="rd-detail-section rd-detail-card rd-purpose-card is-wide">
                  <h3>Purpose</h3>
                  <p className="rd-detail-purpose">
                    {selected.purpose?.trim() || "No purpose provided."}
                  </p>
                </section>

                {(selected.rescheduled_at || Number(selected.reschedule_count || 0) > 0) && (
                  <section className="rd-detail-section rd-detail-card rd-reschedule-card">
                    <h3>Rescheduling Information</h3>
                    <div className="rd-detail-grid">
                      <div><span>Previous Pickup Date</span><strong>{claimDateText(selected.previous_requested_date)}</strong></div>
                      <div><span>Previous Pickup Period</span><strong>{selected.previous_requested_time || "—"}</strong></div>
                      <div><span>Reschedule Count</span><strong>{selected.reschedule_count ?? 0}</strong></div>
                      <div><span>Rescheduled At</span><strong>{selected.rescheduled_at ? dateText(selected.rescheduled_at) : "—"}</strong></div>
                    </div>
                  </section>
                )}

                {(selected.decline_reason || selected.cancellation_reason) && (
                  <section className="rd-detail-section rd-detail-card rd-reason-card">
                    <h3>{selected.decline_reason ? "Decline Reason" : "Cancellation Reason"}</h3>
                    <p className="cancellation-detail">
                      {selected.decline_reason || selected.cancellation_reason}
                    </p>
                  </section>
                )}
              </div>
              <div className="rd-detail-actions-footer" data-tour="registrar-request-actions">
                <h3>Actions</h3>
                {requestActions(selected)}
              </div>
            </>
          ) : (
            <div className="rd-detail-empty">
              <h3>
                Select a request
              </h3>
              <p>
                Select a row from the table
                to view the complete request
                details and available actions.
              </p>
            </div>
          )}
        </div>
        </div>
    </section>
  );
  const renderClaiming = () => {
    const todayKey = today();
    const todaySlots = schedules
      .filter((schedule) => schedule.claimDate === todayKey)
      .reduce((total, schedule) => total + Number(schedule.availableSlot ?? schedule.availableSlots ?? schedule.slotCapacity ?? 0), 0);
    const upcomingSlots = schedules
      .filter((schedule) => Boolean(schedule.claimDate) && String(schedule.claimDate) >= todayKey)
      .slice(0, 3);

    return (
    <section className="registrar-page">
      {heading(
        "Pickup & Release",
        "Choose the request, verify the student, then confirm pickup.",
      )}
      <div className="claiming-layout">
        <div className="rd-panel">
          <h3>Waiting for pickup</h3>
          <div className="claim-input-row">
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
          <div className="rd-release-request-list">
            {filteredReleaseRequests.map((request) => (
              <button
                type="button"
                key={request.id}
                className={`rd-release-request${claimResult?.id === request.id ? " is-selected" : ""}`}
                onClick={() => {
                  setClaimResult(request);
                  clearFeedback();
                }}
              >
                <span>
                  <strong>{request.request_id}</strong>
                  <small>Student {documentPickupStudentId(request)}</small>
                  <small>{getDocumentNames(request)}</small>
                </span>
                <span className="rd-release-request-date">
                  {request.requested_date
                    ? `${claimDateText(request.requested_date)} · ${request.requested_time || ""}`
                    : "No pickup date assigned"}
                </span>
              </button>
            ))}
            {filteredReleaseRequests.length === 0 && (
              <div className="rd-empty">
                {loading ? "Loading requests…" : "No requests waiting for pickup."}
              </div>
            )}
          </div>
        </div>
        <div className="rd-panel">
          <h3>Confirm pickup</h3>
          {!claimResult ? (
            <div className="rd-empty">
              Select a request when the student is here.
            </div>
          ) : (
            <div className="claim-result">
              <div className="claim-result-heading">
                <span>
                  Request ID
                </span>
                <strong>
                  {claimResult.request_id}
                </strong>
              </div>
              <div className="rd-detail-grid">
                <div>
                  <span>Student ID</span>
                  <strong>{documentPickupStudentId(claimResult)}</strong>
                </div>
                <div>
                  <span>Payment</span>
                  <strong>Paid</strong>
                </div>
                <div>
                  <span>Pickup date</span>
                  <strong>{claimResult.requested_date ? `${claimDateText(claimResult.requested_date)} · ${claimResult.requested_time || ""}` : "No pickup date assigned. Contact the Head Registrar."}</strong>
                </div>
              </div>
              <div className="rd-detail-section">
                <h4>
                  Requested documents
                </h4>
                <p>
                  {getDocumentNames(
                    claimResult,
                  )}
                </p>
              </div>
              {isGroupRequest(claimResult.request_method) && (
                <div className="rd-detail-section">
                  <h4>Group Participants</h4>
                  <GroupParticipantList
                    compact
                    participants={groupParticipants[claimResult.request_id || claimResult.id]}
                  />
                </div>
              )}
              <button
                className="primary-button wide-button"
                disabled={busyId === claimResult.id}
                onClick={releaseClaim}
              >
                {busyId === claimResult.id ? "Saving…" : "Confirm pickup"}
              </button>
            </div>
          )}
        </div>
      </div>
      <section className="claiming-slot-summary" data-tour="registrar-claiming-slots">
        <div>
          <span>Pickup availability</span>
          <strong>{todaySlots} slots left today</strong>
        </div>
        <div className="claiming-slot-list">
          {upcomingSlots.map((schedule) => (
            <span key={schedule.id}>{claimDateText(schedule.claimDate)} · {schedule.period || schedule.timeSlot || "Pickup period"} · {Number(schedule.availableSlot ?? schedule.availableSlots ?? schedule.slotCapacity ?? 0)} left</span>
          ))}
          {upcomingSlots.length === 0 && <span>No upcoming pickup slots.</span>}
        </div>
      </section>
    </section>
    );
  };
  const renderHistory = () => renderReports();

  const renderReports = () => (
    <section className="registrar-page">
      {heading(
        "Transaction History & Reports",
        "Choose a period and status, then export the table to Excel.",
      )}
      <div className="report-toolbar">
        <div className="report-periods">
          {(
            [
              "DAY",
              "WEEK",
              "MONTH",
              "YEAR",
              "CUSTOM",
            ] as const
          ).map((period) => (
            <button
              key={period}
              className={
                reportPeriod === period
                  ? "report-period active"
                  : "report-period"
              }
              onClick={() =>
                setReportPeriod(period)
              }
            >
              {period === "DAY"
                ? "Day"
                : period === "WEEK"
                  ? "Week"
                  : period === "MONTH"
                    ? "Month"
                  : period === "YEAR"
                    ? "Year"
                    : "Custom range"}
            </button>
          ))}
        </div>
        {reportPeriod === "CUSTOM" && (
          <div className="report-custom-range">
            <label>
              <span>From</span>
              <input
                type="date"
                value={reportStartDate}
                max={reportEndDate}
                onChange={(event) => setReportStartDate(event.target.value)}
              />
            </label>
            <label>
              <span>To</span>
              <input
                type="date"
                value={reportEndDate}
                min={reportStartDate}
                onChange={(event) => setReportEndDate(event.target.value)}
              />
            </label>
          </div>
        )}
        <button
          className="primary-button"
          onClick={exportReport}
        >
          Export Excel
        </button>
      </div>
      <div className="report-summary">
        <div className="report-summary-header">
          <div>
            <span>
              CAMPUSERVE
            </span>
            <h2>
              {reportTitle}
            </h2>
            <p>
              Period: {reportPeriodText}
            </p>
          </div>
          <div className="report-date">
            Generated{" "}
            {new Date().toLocaleDateString(
              "en-PH",
              {
                year: "numeric",
                month: "long",
                day: "numeric",
              },
            )}
          </div>
        </div>
        <div className="report-summary-grid">
          <div>
            <span>
              Total Requests
            </span>
            <strong>
              {reportTableRows.length}
            </strong>
          </div>
          <div>
            <span>
              Awaiting Payment
            </span>
            <strong>
              {
                reportTableRows.filter(
                  (request) =>
                    ["PENDING", "APPROVED"].includes(request.status || "") &&
                    request.payment_status !== "PAID",
                ).length
              }
            </strong>
          </div>
          <div>
            <span>
              In queue
            </span>
            <strong>
              {
                reportTableRows.filter(
                  (request) =>
                    request.payment_status === "PAID" &&
                    !["COMPLETED", "EXPIRED", "DECLINED", "CANCELLED"].includes(request.status || ""),
                ).length
              }
            </strong>
          </div>
          <div>
            <span>
              Picked up
            </span>
            <strong>
              {
                reportTableRows.filter(
                  (request) =>
                    request.status ===
                    "COMPLETED",
                ).length
              }
            </strong>
          </div>
          <div>
            <span>Expired Unpaid</span>
            <strong>{reportTableRows.filter((request) => request.status === "EXPIRED").length}</strong>
          </div>
          <div>
            <span>
              Total Amount
            </span>
            <strong>
              {money(reportTableRows.reduce((total, request) => total + Number(request.total_amount || 0), 0))}
            </strong>
          </div>
        </div>
        <div className="report-table-wrap">
          <div className="report-table-controls">
            <label>
              <span>Search</span>
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Request, student, or document" />
            </label>
            <label>
              <span>Status</span>
              <select value={reportStatusFilter} onChange={(event) => setReportStatusFilter(event.target.value as Status | "ALL")}>
                <option value="ALL">All active statuses</option>
                <option value="PENDING">Awaiting payment</option>
                <option value="APPROVED">Awaiting payment</option>
                <option value="PROCESSING">In queue</option>
                <option value="READY_FOR_PICKUP">Waiting for pickup</option>
                <option value="COMPLETED">Released</option>
                <option value="EXPIRED">Expired</option>
              </select>
            </label>
          </div>
          <table className="report-table">
            <thead>
              <tr>
                <th>Request</th>
                <th>Student</th>
                <th>Documents</th>
                <th>Submitted</th>
                <th>Payment</th>
                <th>Pickup</th>
                <th>Status</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {reportTableRows.map((request) => (
                <tr key={request.id}>
                  <td><strong>{request.request_id}</strong></td>
                  <td>{request.student_id}</td>
                  <td>{getDocumentNames(request)}</td>
                  <td>{dateOnly(request.submitted_at || request.created_at)}</td>
                  <td>{request.payment_status === "PAID" ? "Paid" : "Unpaid"}</td>
                  <td>{request.requested_date ? `${claimDateText(request.requested_date)}${request.requested_time ? ` · ${request.requested_time}` : ""}` : "—"}</td>
                  <td>{request.status === "COMPLETED" ? "Released" : statusLabel(request.status)}</td>
                  <td>{money(request.total_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {reportTableRows.length === 0 && <div className="rd-empty">No transactions found for this period.</div>}
        </div>
      </div>
    </section>
  );
  const renderSettings = () => (
    <section className="registrar-page">
      {heading("Account Settings", "Personalize your workspace and manage account access.")}
      <div className="registrar-settings-grid">
        <section className="registrar-settings-card">
          <div className="registrar-settings-heading">
            <h2>Appearance</h2>
            <p>Choose display preferences for this device.</p>
          </div>
          <div className="registrar-settings-rows">
            <label className="settings-row registrar-setting-control"><span>Dark appearance</span><input type="checkbox" checked={darkMode} onChange={(event) => setDarkMode(event.target.checked)} /></label>
            <label className="settings-row registrar-setting-control"><span>Compact workspace</span><input type="checkbox" checked={compactMode} onChange={(event) => setCompactMode(event.target.checked)} /></label>
            <label className="registrar-text-size-control" htmlFor="registrar-text-size"><span><strong>Text size</strong><small>Make dashboard text easier to read.</small></span><input id="registrar-text-size" type="range" min="90" max="120" step="5" value={textSize} onChange={(event) => setTextSize(Number(event.target.value))} aria-valuetext={`${textSize}%`} /><output htmlFor="registrar-text-size">{textSize}%</output></label>
            <p className="registrar-settings-note">These preferences are saved on this device for your account.</p>
          </div>
        </section>

        <section className="registrar-settings-card">
          <div className="registrar-settings-heading">
            <h2>Security</h2>
            <p>Change your password through the secure password reset flow.</p>
          </div>
          <div className="registrar-settings-rows">
            <div className="settings-row"><span>Password</span><button type="button" className="registrar-settings-action" onClick={() => setShowPasswordInstructions((open) => !open)}>{showPasswordInstructions ? "Hide instructions" : "View instructions"}</button></div>
            {showPasswordInstructions && <p className="registrar-settings-note">Log out, select “Forgot Password” on the CampuServe sign-in page, then follow the instructions sent to your registered email.</p>}
          </div>
        </section>

        <section className="registrar-settings-card registrar-session-card">
          <div className="registrar-settings-heading">
            <h2>Account session</h2>
            <p>Sign out when you finish using this workstation.</p>
          </div>
          <button className="logout-button settings-logout" onClick={handleLogout}>
            Log Out
          </button>
        </section>

        {isRegistrarHead && (
          <section className="registrar-settings-card registrar-cleanup-card">
            <div className="registrar-settings-heading">
              <h2>Start a clean request system</h2>
              <p>This permanently deletes every document request, request detail, group member, queue ticket, claim record, and request notification.</p>
            </div>
            <label className="registrar-cleanup-confirmation">
              <span>Type <strong>DELETE ALL DOCUMENT REQUESTS</strong> to confirm</span>
              <input
                value={cleanupConfirmation}
                onChange={(event) => setCleanupConfirmation(event.target.value)}
                disabled={cleanupBusy}
                autoComplete="off"
              />
            </label>
            <button
              type="button"
              className="registrar-cleanup-button"
              disabled={cleanupBusy || cleanupConfirmation !== "DELETE ALL DOCUMENT REQUESTS"}
              onClick={() => void resetDocumentRequests()}
            >
              {cleanupBusy ? "Clearing…" : "Delete all document request records"}
            </button>
          </section>
        )}
      </div>
    </section>
  );
  const renderProfile = () => (
    <section className="registrar-page registrar-profile-page">
      <div className="registrar-profile">
        <section className="registrar-profile-hero">
          <div className="registrar-profile-hero-art" aria-hidden="true" />
          <div className="registrar-profile-avatar" aria-hidden="true">{registrarName.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "R"}</div>
          <div className="registrar-profile-hero-copy">
            <span className="registrar-profile-eyebrow">REGISTRAR PROFILE</span>
            <h2>{registrarName}</h2>
            <p>{account.email || "No email on file"}</p>
            <div className="registrar-profile-chips">
              {account.employeeId && <span>Employee ID {account.employeeId}</span>}
              <span className={(account.status || "active").toLowerCase() === "active" ? "is-active" : ""}><i />{(account.status || "Active").replace(/_/g, " ")}</span>
              {account.campus && <span>{account.campus}</span>}
            </div>
          </div>
        </section>

        <section className="registrar-profile-stats" aria-label="Your registrar activity">
          <button type="button" onClick={() => openFilteredRequests()}><strong>{requests.length}</strong><span>Assigned requests</span></button>
          <button type="button" onClick={() => changePage("history")}><strong>{requests.filter((request) => request.status === "COMPLETED").length}</strong><span>Completed</span></button>
          <button type="button" onClick={() => { setRequestCategory("all"); setStatusFilter("ALL"); changePage("requests"); }}><strong>{requests.filter((request) => ["PENDING", "APPROVED", "PROCESSING"].includes(request.status || "")).length}</strong><span>In progress</span></button>
        </section>

        <div className="registrar-profile-grid">
          <section className="registrar-profile-card">
            <header><h3>Work information</h3><span>REGISTRAR OFFICE</span></header>
            <dl>
              <div><dt>Position</dt><dd>{account.position || (isRegistrarHead ? "Head Registrar" : "Registrar Staff")}</dd></div>
              <div><dt>Employee ID</dt><dd>{account.employeeId || "Not provided"}</dd></div>
              <div><dt>Department</dt><dd>{account.department || "Not provided"}</dd></div>
              <div><dt>Campus</dt><dd>{account.campus || "Not provided"}</dd></div>
            </dl>
          </section>
          <div className="registrar-profile-side">
            <section className="registrar-profile-card">
              <header><h3>Contact details</h3><span>ACCOUNT</span></header>
              <dl>
                <div><dt>Full name</dt><dd>{registrarName}</dd></div>
                <div><dt>Email</dt><dd>{account.email || "Not provided"}</dd></div>
                <div><dt>Account status</dt><dd>{(account.status || "Active").replace(/_/g, " ")}</dd></div>
              </dl>
              <p className="registrar-profile-note">Need to update your staff details? Contact your system administrator.</p>
            </section>
            <section className="registrar-profile-card registrar-profile-actions">
              <header><h3>Quick links</h3></header>
              <button type="button" onClick={() => changePage("messages")}>Open Messages <span>→</span></button>
              <button type="button" onClick={() => changePage("settings")}>Account Settings <span>→</span></button>
              <button type="button" className="registrar-profile-logout" onClick={handleLogout}>Log out <span>↗</span></button>
            </section>
          </div>
        </div>
      </div>
    </section>
  );
  const renderRegistrarGuide = () => (
    <section className="registrar-page">
      <RegistrarUserGuide onStart={startRegistrarGuide} />
    </section>
  );
  const renderCatalog = () => (
    <section className="registrar-page">
      {heading("Document Catalog & Prices", "Update prices for new student requests and review each document's allowed quantities.")}
      <div className="registrar-catalog-note">Set catalog prices for standard documents. Requests for “Others” are priced by the Cashier before payment.</div>
      <div className="registrar-catalog-grid">
        {documentCatalog.map((item) => (
          <article className="registrar-catalog-card" key={item.id}>
            <div className="registrar-catalog-card-heading">
              <div><span>{item.id === "others" ? "Cashier-priced" : "Catalog document"}</span><h3>{item.name}</h3></div>
              <strong>{item.maxPerTransaction} max/request</strong>
            </div>
            <dl>
              <div><dt>Per 7 days</dt><dd>{item.maxPer7Days ?? "No limit"}</dd></div>
              <div><dt>Per 30 days</dt><dd>{item.maxPer30Days ?? "No limit"}</dd></div>
            </dl>
            {item.id === "others" ? (
              <p className="registrar-catalog-other-note">The Cashier enters the exact price after the student identifies the document.</p>
            ) : (
              <label className="registrar-catalog-price"><span>Price (₱)</span><input type="number" min="0" step="0.01" value={catalogPriceDrafts[item.id] ?? ""} placeholder="Set price" onChange={(event) => setCatalogPriceDrafts((current) => ({ ...current, [item.id]: event.target.value }))} /></label>
            )}
            {item.id !== "others" && <button type="button" className="rd-small-button" disabled={busyId === `catalog-${item.id}`} onClick={async () => {
                const raw = (catalogPriceDrafts[item.id] ?? "").trim();
                if (!raw) { setError(`Enter a price for ${item.name} before students can request it.`); return; }
                const value = Number(raw);
                if (!Number.isFinite(value) || value < 0) { setError("Enter a valid price of zero or more."); return; }
                setBusyId(`catalog-${item.id}`); clearFeedback();
                try { await saveDocumentPrice(item.id, value, { id: registrarId, name: registrarName }); setNotice(`${item.name} price updated. New requests will use this price.`); }
                catch (saveError) { setError(saveError instanceof Error ? saveError.message : "Could not save this price."); }
                finally { setBusyId(""); }
              }}>{busyId === `catalog-${item.id}` ? "Saving…" : "Save price"}</button>}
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
        return renderClaiming();
      case "schedule":
        return renderClaiming();
      case "catalog":
        return renderCatalog();
      case "reschedule":
        return renderClaiming();
      case "history":
        return renderHistory();
      case "reports":
        return renderHistory();
      case "messages":
        return (
          <section className="registrar-page" data-tour="registrar-messages">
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
  return (
    <div className={`registrar-layout${darkMode ? " is-dark" : ""}${compactMode ? " is-compact" : ""}`} style={{ "--registrar-text-scale": textSize / 100 } as CSSProperties}>
      <aside
        className={
          menuOpen
            ? "registrar-menu open"
            : "registrar-menu"
        }
      >
        <div className="menu-header">
          <div className="menu-brand">
            <CampuServeLogo className="brand-mark" />
            <div>
              <strong>
                CAMPUSERVE
              </strong>
              <span>
                Registrar
              </span>
            </div>
          </div>
          <button
            className="menu-close-button"
            onClick={() => setMenuOpen(false)}
            aria-label="Close navigation menu"
            title="Close menu"
          >
            ×
          </button>
        </div>
        <nav className="registrar-nav" id="registrar-navigation">
          <div className="registrar-nav-section-label">MAIN</div>
          <button
            data-tour="registrar-nav-overview"
            className={
              activePage === "overview"
                ? "nav-item active"
                : "nav-item"
            }
            onClick={() =>
              changePage("overview")
            }
          >
            <RegistrarNavLabel icon="overview">Overview</RegistrarNavLabel>
          </button>
          <button
            data-tour="registrar-nav-requests"
            className={
              activePage === "requests"
                ? "nav-item active"
                : "nav-item"
            }
            onClick={() => openFilteredRequests()}
          >
            <RegistrarNavLabel icon="file">Document Requests</RegistrarNavLabel>
          </button>
          <button data-tour="registrar-nav-queue" className={activePage === "queue-release" ? "nav-item active" : "nav-item"} onClick={() => changePage("queue-release")}>
            <RegistrarNavLabel icon="queue">Queue &amp; Release</RegistrarNavLabel>
          </button>
          <button className={activePage === "catalog" ? "nav-item active" : "nav-item"} onClick={() => changePage("catalog")}>
            <RegistrarNavLabel icon="file">Document Catalog &amp; Prices</RegistrarNavLabel>
          </button>
          <button
            className={
              activePage === "history"
                ? "nav-item active"
                : "nav-item"
            }
            onClick={() =>
              changePage("history")
            }
          >
            <RegistrarNavLabel icon="history">Transaction History &amp; Reports</RegistrarNavLabel>
          </button>
          <div className="registrar-nav-section-label">INFORMATION &amp; SUPPORT</div>
          <button
            className={
              activePage === "messages"
                ? "nav-item active"
                : "nav-item"
            }
            onClick={() =>
              changePage("messages")
            }
          >
            <RegistrarNavLabel icon="messages">Messages</RegistrarNavLabel>
            <UnreadMessagesBadge office="registrar" />
          </button>
          <button data-tour="registrar-nav-notifications" className={activePage === "notifications" ? "nav-item active" : "nav-item"} onClick={() => changePage("notifications")}>
            <RegistrarNavLabel icon="bell">Notifications</RegistrarNavLabel>
            {unreadRequestNotifications.length + unreadStaffNotifications > 0 && <span className="registrar-nav-badge">{unreadRequestNotifications.length + unreadStaffNotifications > 9 ? "9+" : unreadRequestNotifications.length + unreadStaffNotifications}</span>}
          </button>
          <button className={activePage === "guide" ? "nav-item active" : "nav-item"} onClick={() => changePage("guide")}><RegistrarNavLabel icon="guide">User Guide</RegistrarNavLabel></button>
          <div className="registrar-nav-section-label">ACCOUNT</div>
          <button className={activePage === "profile" ? "nav-item active" : "nav-item"} onClick={() => changePage("profile")}><RegistrarNavLabel icon="profile">My Profile</RegistrarNavLabel></button>
          <button className={activePage === "settings" ? "nav-item active" : "nav-item"} onClick={() => changePage("settings")}><RegistrarNavLabel icon="settings">Account Settings</RegistrarNavLabel></button>
        </nav>
        <div className="menu-bottom">
          <div className="staff-profile">
            <div className="staff-avatar">
              {(registrarName.charAt(0) ||
                "R").toUpperCase()}
            </div>
            <div className="staff-info">
              <strong>
                {registrarName}
              </strong>
              <span>
                {isRegistrarHead ? "Head Registrar" : "Registrar Staff"}
              </span>
            </div>
          </div>
          <button
            className="logout-button"
            onClick={handleLogout}
          >
            Log Out
          </button>
        </div>
      </aside>
      <main className="registrar-main">
        <header className="registrar-topbar">
          <div className="topbar-left">
            <button
              className="menu-button"
              onClick={() =>
                setMenuOpen(
                  (current) => !current,
                )
              }
              aria-label={menuOpen ? "Close menu" : "Open menu"}
              aria-controls="registrar-navigation"
              aria-expanded={menuOpen}
            >
              ☰
            </button>
            <div className="registrar-topbar-page-title"><h3>{PAGE_TITLES[activePage] || "Registrar"}</h3></div>
          </div>
          <div className="registrar-topbar-actions">
            <div className="registrar-top-search">
              <input
                value={search}
                onChange={(event) =>
                  openSearch(
                    event.target.value,
                  )
                }
                placeholder="Search requests..."
                aria-label="Search document requests"
              />
              {search && <button type="button" className="top-search-clear" onClick={clearRequestSearch} aria-label="Clear request search">×</button>}
            </div>
            <button type="button" className="registrar-topbar-message" onClick={() => changePage("messages")} aria-label="Open messages">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6a7.5 7.5 0 1 1 17-3.5Z" /></svg>
              <span>Messages</span><UnreadMessagesBadge office="registrar" />
            </button>
            <div className="registrar-notification-wrap">
              <button
                className="registrar-icon-button"
                onClick={openNotifications}
                aria-label="Notifications"
                title="Notifications"
              >
                <span className="topbar-icon">
                  <BellIcon />
                </span>
                {unreadRequestNotifications.length + unreadStaffNotifications >
                  0 && (
                  <span className="registrar-notification-count">
                    {unreadRequestNotifications.length + unreadStaffNotifications}
                  </span>
                )}
              </button>
              {notificationsOpen && (
                <div className="registrar-notifications-panel">
                  <div className="registrar-notifications-heading">
                    <strong>
                      Notifications
                    </strong>
                    <button
                      onClick={() =>
                        setNotificationsOpen(
                          false,
                        )
                      }
                      aria-label="Close notifications"
                    >
                      ×
                    </button>
                  </div>
                  {notifications.length === 0 && lowSlotNotifications.length === 0 && unclaimedRequestNotifications.length === 0 ? (
                    <div className="registrar-notifications-empty">No new notifications.</div>
                  ) : (
                    <>
                  {lowSlotNotifications.slice(0, 4).map((item) => (
                    <button key={item.id} className={`registrar-notification-item${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openScheduleAlert(item.id)}>
                      <strong>{lowSlotNotificationTitle(item.title)}</strong><span>{item.message}</span>
                    </button>
                  ))}
                  {unclaimedRequestNotifications.slice(0, 4).map((item) => (
                    <button key={item.id} className={`registrar-notification-item${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openUnclaimedRequestNotification(item.id, item.relatedId)}>
                      <strong>{item.title}</strong><span>{item.message}</span>
                    </button>
                  ))}
                  {notifications.length ===
                  0 ? (
                    null
                  ) : (
                    notifications.slice(0, 8).map(
                      (request) => (
                        <button
                          className={`registrar-notification-item${readNotificationIds.includes(request.id) ? "" : " is-unread"}`}
                          key={request.id}
                          onClick={() => openNotification(request)}
                        >
                          <strong>{notificationCopy(request)}</strong>
                          <span>{notificationTime(request)}</span>
                        </button>
                      ),
                    )
                  )}
                  {(notifications.length > 8 || lowSlotNotifications.length > 4 || unclaimedRequestNotifications.length > 4) && <button type="button" className="registrar-notifications-view-all" onClick={() => { setNotificationsOpen(false); setActivePage("notifications"); setSelectedNotificationId(""); }}>View all notifications</button>}
                    </>
                  )}
                </div>
              )}
              {newRequestToast && (
                <div className="registrar-request-toast" role="status" aria-live="polite">
                  <div className="registrar-request-toast-mark" aria-hidden="true">!</div>
                  <div className="registrar-request-toast-copy">
                    <strong>
                      {newRequestToast.count} new request{newRequestToast.count === 1 ? "" : "s"} {newRequestToast.type === "login" ? "sent to the Cashier" : "received"}
                    </strong>
                    <button
                      type="button"
                      className="registrar-request-toast-link"
                      onClick={() => {
                        setActivePage("requests");
                        setStatusFilter("PENDING");
                        setSearch("");
                        setSelected(null);
                        setNotificationsOpen(false);
                        setNewRequestToast(null);
                        if (window.matchMedia("(max-width: 900px)").matches) setMenuOpen(false);
                      }}
                    >
                      View new requests <span aria-hidden="true">→</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    className="registrar-request-toast-close"
                    onClick={() => {
                      setNewRequestToast(null);
                    }}
                    aria-label="Dismiss new request notification"
                  >×</button>
                </div>
              )}
            </div>
          </div>
        </header>
        {error && (
          <div className="rd-alert error">
            <span>{error}</span>
            <button
              onClick={() =>
                setError("")
              }
            >
              ×
            </button>
          </div>
        )}
        {notice && (
          <div className="rd-alert success">
            <span>{notice}</span>
            <button
              onClick={() =>
                setNotice("")
              }
            >
              ×
            </button>
          </div>
        )}
        <div className="registrar-capacity-strip">
          <DailyRequestCapacity
            canEdit={isRegistrarHead}
            actor={{ id: registrarId, name: registrarName }}
          />
        </div>
        {renderPage()}
      </main>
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
