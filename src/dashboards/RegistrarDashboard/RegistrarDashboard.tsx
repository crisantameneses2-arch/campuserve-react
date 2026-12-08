import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type QuerySnapshot,
} from "firebase/firestore";
import { signOut } from "firebase/auth";
import { auth, db } from "../../../firebase";
import { accountAudience, markNotificationRead, notify, notifyOnce, roleAudience, studentAudience } from "../../services/notifications";
import { useNotifications } from "../../hooks/useNotifications";
import { announceStatusChange } from "../../services/transactionEvents";
import { accountDisplayName, useStudentAccounts } from "../../services/accountLookup";
import { useDetailsFor } from "../../services/detailLookup";
import {
  GroupBadge,
  GroupParticipantList,
  isGroupRequest,
  useGroupParticipants,
} from "../../components/group/GroupParticipants";
import {
  approveDocumentRequest,
  markDocumentReadyForPickup,
  startPaidDocumentProcessing,
  sortRequestsFIFO,
  setDailyClaimingCapacity,
  addClaimingSlots,
  ensureDefaultClaimingSchedules,
  assignRequestClaimingSchedule,
} from "../../services/registrarWorkflow";
import "./RegistrarDashboard.css";
import "../../theme/studentFonts.css";
import CampuServeLogo from "../../components/CampuServeLogo";
import MessagesPanel from "../../components/messaging/MessagesPanel";
import UnreadMessagesBadge from "../../components/messaging/UnreadMessagesBadge";
import RegistrarQueue from "./RegistrarQueue";
import StudentGuide from "../../components/guide/StudentGuide";
import RegistrarUserGuide, { type RegistrarGuideTopic } from "./RegistrarUserGuide";
import type { GuideStep } from "../../components/guide/guideSteps";
import OwlHelper from "../../components/owl/OwlHelper";
import { documentPickupStudentId } from "../../utils/documentPickup";
import { DOCUMENTS } from "../../constants/documents";
import { ensureDocumentCatalog, saveDocumentPrice, subscribeToDocumentCatalog, type DocumentCatalogItem } from "../../services/documentCatalog";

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
  | "DECLINED"
  | "CANCELLED"
  | "RESCHEDULED";
type RequestCategory = "all" | "new" | "payment" | "paid" | "processing" | "rescheduled" | "ready" | "completed" | "closed";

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
  rescheduled_at?: any;
  reschedule_count?: number;
  created_at?: any;
  submitted_at?: any;
  updated_at?: any;
  approved_at?: any;
  approved_by?: string;
  approved_by_name?: string;
  payment_stub_code?: string | null;
  payment_status?: "UNPAID" | "PAID";
  payment_confirmed_at?: any;
  payment_confirmed_by?: string;
  processing_started_at?: any;
  processing_started_by?: string;
  ready_for_pickup_at?: any;
  status?: Status;
  claim_code?: string | null;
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
  createdAt?: any;
  updatedAt?: any;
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
  "queue-release": "Queue & Release",
  schedule: "Claiming Schedule",
  catalog: "Document Catalog & Prices",
  reschedule: "Rescheduling",
  history: "Transaction History",
  reports: "Reports & Daily Summary",
  messages: "Messages",
  notifications: "Notifications",
  guide: "User Guide",
  profile: "My Profile",
  settings: "Account Settings",
};
const PAGE_DESCRIPTIONS: Record<string, string> = {
  requests: "Review and process student document requests.",
  "queue-release": "Manage the office queue and verify document pickup.",
  schedule: "Manage claiming dates and available time slots.",
  catalog: "Review document limits and update prices shown on new student requests.",
  reschedule: "Review and manage claiming reschedule requests.",
  history: "Review completed and past registrar transactions.",
  reports: "Review registrar activity and daily summaries.",
  messages: "Chat with students and registrar staff.",
  notifications: "Review request, schedule, and overdue pickup alerts.",
  guide: "Explore walkthroughs for common registrar tasks.",
  profile: "Review your registrar account and office information.",
  settings: "Personalize your workspace and manage account access.",
};

const registrarPreferenceStorageKey = (account: Account) => `campuserve-registrar-preferences-${account.firebaseUid || account.email || "account"}`;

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

const TERMINAL_STATUSES: Status[] = [
  "COMPLETED",
  "DECLINED",
  "CANCELLED",
];

const money = (value?: number | null) =>
  `₱${Number(value || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const getDateValue = (value: any): Date | null => {
  if (!value) return null;
  if (typeof value?.toDate === "function") {
    const date = value.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }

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

const dateText = (value: any) => {
  const date = getDateValue(value);
  if (!date) return "—";
  return date.toLocaleString("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
  });
};

const dateOnly = (value: any) => {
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

const nextClaimWeekday = () => {
  const date = new Date();
  while (date.getDay() === 0 || date.getDay() === 6) date.setDate(date.getDate() + 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

const statusLabel = (status?: Status) =>
  String(status || "PENDING").replace(/_/g, " ");
const requestProgressStep = (request: RequestRecord) => {
  if (request.status === "PENDING") return 0;
  if (request.status === "APPROVED") return request.payment_status === "PAID" ? 2 : 1;
  if (request.status === "PROCESSING") return 3;
  if (request.status === "READY_FOR_PICKUP") return 4;
  if (request.status === "RESCHEDULED") return request.claiming_schedule_id ? 4 : 3;
  if (request.status === "COMPLETED") return 5;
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

const needsRegistrarPrice = (detail: DetailRecord) => {
  const type = String(detail.document_type || "").trim().toLowerCase().replace(/[_-]+/g, " ");
  return (type.startsWith("other") || type.startsWith("others") || Boolean(detail.custom_document_name && !type)) && detail.unit_price == null;
};

const submittedAtValue = (request: RequestRecord) => getDateValue(request.submitted_at || request.created_at);
const pendingReviewOverdue = (request: RequestRecord, now: number) => request.status === "PENDING" && Boolean(submittedAtValue(request) && now - submittedAtValue(request)!.getTime() >= 48 * 60 * 60 * 1000);

const csvValue = (value: unknown) =>
  `"${String(value ?? "").replace(/"/g, '""')}"`;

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
  const [reviewClock, setReviewClock] = useState(() => Date.now());
  const [requestCategory, setRequestCategory] = useState<RequestCategory>("all");
  const [selectedRequestIds, setSelectedRequestIds] = useState<string[]>([]);
  const [bulkReviewAction, setBulkReviewAction] = useState<"approve" | "decline" | null>(null);
  const [bulkReviewQueue, setBulkReviewQueue] = useState<RequestRecord[]>([]);
  const [bulkReviewTotal, setBulkReviewTotal] = useState(0);
  const [menuOpen, setMenuOpen] = useState(true);
  const [allRequests, setAllRequests] = useState<RequestRecord[]>([]);
  /* Head Registrars, who review declined requests. Only registrar
     accounts are loaded, not every account. */
  const [registrarHeadAccountIds, setRegistrarHeadAccountIds] = useState<string[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [defaultSchedulesReady, setDefaultSchedulesReady] = useState(false);
  const [selected, setSelected] =
    useState<RequestRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [registrarGuideSteps, setRegistrarGuideSteps] = useState<GuideStep[] | null>(null);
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
      const stored = JSON.parse(localStorage.getItem("registrar-read-request-notifications") || "[]");
      return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [];
    }
    catch { return []; }
  });
  const [approvalPrices, setApprovalPrices] = useState<Record<string, string>>({});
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
    const timer = window.setInterval(() => setReviewClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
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
  const [approveTarget, setApproveTarget] =
    useState<RequestRecord | null>(null);
  const [declineTarget, setDeclineTarget] =
    useState<RequestRecord | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const [cancelTarget, setCancelTarget] =
    useState<RequestRecord | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [rescheduleTarget, setRescheduleTarget] =
    useState<RequestRecord | null>(null);
  const [rescheduleScheduleId, setRescheduleScheduleId] = useState("");
  const [claimCode, setClaimCode] = useState("");
  const [claimResult, setClaimResult] =
    useState<RequestRecord | null>(null);
  const [scheduleDate, setScheduleDate] = useState(nextClaimWeekday);
  const [scheduleTime, setScheduleTime] = useState("");
  const [scheduleCapacity, setScheduleCapacity] = useState("100");
  const [additionalSlotCount, setAdditionalSlotCount] = useState("10");
  const [scheduleCalendarMonth, setScheduleCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [reportPeriod, setReportPeriod] = useState<
    "DAY" | "WEEK" | "MONTH" | "YEAR"
  >("DAY");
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
    const actionableStaffAlerts = staffNotifications.items.filter((item) => item.title === "Claiming slots running low" || item.title === "Document still unclaimed" || (isRegistrarHead && item.title === "Declined request needs review"));
    if (!knownStaffAlertIdsRef.current) {
      knownStaffAlertIdsRef.current = new Set(actionableStaffAlerts.map((item) => item.id));
      return;
    }
    const freshAlert = actionableStaffAlerts.find((item) => !knownStaffAlertIdsRef.current?.has(item.id));
    actionableStaffAlerts.forEach((item) => knownStaffAlertIdsRef.current?.add(item.id));
    if (freshAlert && !freshAlert.readBy.includes(registrarId)) setNotice(`${freshAlert.title}: ${freshAlert.message}`);
  }, [registrarId, isRegistrarHead, staffNotifications.items, staffNotifications.loading]);
  // The Head of the Registrar prints the queue QR poster. Set in Admin →
  // User Accounts; a position such as "Head Registrar" also counts.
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
  useEffect(() => onSnapshot(
    query(collection(db, "accounts"), where("role", "in", ["registrar", "Registrar", "REGISTRAR"])),
    (snapshot) => {
      setRegistrarHeadAccountIds(snapshot.docs.flatMap((item) => {
        const data = item.data();
        if (!(data.isRegistrarHead === true || /\b(head|chief)\b/i.test(String(data.position || "")))) return [];
        const accountId = String(data.firebaseUid || item.id || "").trim();
        return accountId ? [accountId] : [];
      }));
    },
    (snapshotError) => console.warn("Could not load Head Registrar accounts:", snapshotError),
  ), []);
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
        message: `${request.request_id || request.id} has been ready for pickup since ${readyDateLabel} and remains unclaimed for at least 14 days.${pickupDate} Review it to reschedule pickup or cancel the request.`,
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
      const pendingAtLogin = requests.filter((request) => request.status === "PENDING").length;
      showNewRequestToast(pendingAtLogin, "login");
      return;
    }

    const arrivingCount = requests.filter(
      (request) => request.status === "PENDING" && !previousIds.has(request.id),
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
    allRequests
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
          `Could not load claiming schedules: ${snapshotError.message}`,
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
        title: "Claiming slots running low",
        message: `${claimDateText(claimDate)} ${schedule.period || schedule.timeSlot || "claiming"} has ${available} of ${capacity} slots available. Add slots in Claiming Schedule if needed.`,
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

  const getRequestDocuments = (
    request: RequestRecord,
  ) => requestDetails[request.request_id] || [];
  const getDocumentNames = (
    request: RequestRecord,
  ) => {
    const details = getRequestDocuments(request);
    if (details.length === 0) {
      return "No document details";
    }
    return details
      .map((detail) => documentName(detail))
      .join(", ");
  };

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
          request.claim_code,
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
    requestDetails,
    search,
    statusFilter,
  ]);
  const displayedRequestRows = useMemo(() => {
    const rows = filteredRequests.filter((request) => {
      switch (requestCategory) {
        case "new": return request.status === "PENDING";
        case "payment": return request.status === "APPROVED" && request.payment_status !== "PAID";
        case "paid": return request.status === "APPROVED" && request.payment_status === "PAID";
        case "processing": return request.status === "PROCESSING";
        case "rescheduled": return isActiveRescheduledRequest(request);
        case "ready": return request.status === "READY_FOR_PICKUP" && !request.rescheduled_at;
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
  const selectedRequests = useMemo(
    () => requests.filter((request) => selectedRequestIds.includes(request.id)),
    [requests, selectedRequestIds],
  );
  const canBulkReview = selectedRequests.length > 0 && selectedRequests.every((request) => request.status === "PENDING");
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
          request.status === "READY_FOR_PICKUP" && (statusFilter === "ALL" || statusFilter === "READY_FOR_PICKUP"),
      ),
    ),
    [requests, statusFilter],
  );
  const claimCodeSuggestions = useMemo(() => {
    const prefix = claimCode.trim().toUpperCase();
    if (!prefix) return [];
    return unclaimedRequests.filter((request) =>
      String(request.claim_code || "").trim().toUpperCase().startsWith(prefix),
    ).slice(0, 8);
  }, [claimCode, unclaimedRequests]);
  const count = (status: Status) =>
    requests.filter(
      (request) => request.status === status,
    ).length;
  const processingCount =
    count("APPROVED") + count("PROCESSING");
  const completedToday = requests.filter(
    (request) => {
      if (request.status !== "COMPLETED") {
        return false;
      }
      const date =
        getDateValue(request.updated_at);
      if (!date) return false;
      // Compare local dates: toISOString() is UTC, which in the Philippines
      // (UTC+8) still shows yesterday's date before 8 AM.
      return date.toDateString() === new Date().toDateString();
    },
  ).length;
  const notifications = requests
    .filter((request) => ["PENDING", "READY_FOR_PICKUP"].includes(request.status || ""))
    .sort((a, b) => (getDateValue(b.submitted_at || b.created_at)?.getTime() || 0) - (getDateValue(a.submitted_at || a.created_at)?.getTime() || 0));
  const unreadRequestNotifications = notifications.filter((request) => !readNotificationIds.includes(request.id));
  const lowSlotNotifications = staffNotifications.items.filter((item) => item.title === "Claiming slots running low");
  const unclaimedRequestNotifications = staffNotifications.items.filter((item) => item.title === "Document still unclaimed");
  const headReviewNotifications = isRegistrarHead ? staffNotifications.items.filter((item) => item.title === "Declined request needs review") : [];
  const unreadStaffNotifications = [
    ...lowSlotNotifications,
    ...unclaimedRequestNotifications,
    ...headReviewNotifications,
  ].filter((item) => !item.readBy.includes(registrarId)).length;
  const notificationTime = (request: RequestRecord) => {
    const date = getDateValue(request.submitted_at || request.created_at);
    if (!date) return "Time unavailable";
    const now = new Date();
    const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
    return `${date.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" })} ${sameDay ? "Today" : date.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: date.getFullYear() === now.getFullYear() ? undefined : "numeric" })}`;
  };
  const notificationCopy = (request: RequestRecord) => request.status === "PENDING"
    ? request.request_method === "WITH_OTHERS" ? "A Group Document Request awaiting review" : "A solo document request was awaiting review"
    : `Request ${request.request_id} is ready for claiming`;

  const openNotification = (request: RequestRecord) => {
    setSelectedNotificationId(request.id);
    setReadNotificationIds((current) => {
      const next = current.includes(request.id) ? current : [...current, request.id];
      try { localStorage.setItem("registrar-read-request-notifications", JSON.stringify(next)); } catch { /* Keep the notification usable when storage is unavailable. */ }
      return next;
    });
    setNotificationsOpen(false);
    setNewRequestToast(null);
    setActivePage("notifications");
    if (window.matchMedia("(max-width: 900px)").matches) setMenuOpen(false);
  };

  const openScheduleAlert = async (notificationId: string, scheduleId: string | null) => {
    try {
      await markNotificationRead(notificationId, registrarId);
    } catch (notificationError) {
      setError(`Could not mark the alert as read: ${notificationError instanceof Error ? notificationError.message : "Unknown error"}`);
    }
    const schedule = schedules.find((item) => item.id === scheduleId);
    if (schedule?.claimDate) {
      setScheduleDate(schedule.claimDate);
      setScheduleTime(schedule.period || schedule.timeSlot || "");
    }
    setActivePage("schedule");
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
    setRequestCategory(request && isActiveRescheduledRequest(request) ? "rescheduled" : "ready");
    setSelected(request);
    setSelectedRequestIds([]);
    setActivePage("requests");
    setNotificationsOpen(false);
    setNewRequestToast(null);
    if (window.matchMedia("(max-width: 900px)").matches) setMenuOpen(false);
  };

  const openDeclineReviewNotification = async (notificationId: string, requestId: string | null) => {
    try {
      await markNotificationRead(notificationId, registrarId);
    } catch (notificationError) {
      setError(`Could not mark the alert as read: ${notificationError instanceof Error ? notificationError.message : "Unknown error"}`);
    }
    const request = requests.find((item) => item.id === requestId || item.request_id === requestId) || null;
    setSearch("");
    setStatusFilter("ALL");
    setRequestCategory("closed");
    setSelected(request);
    setSelectedRequestIds([]);
    setActivePage("requests");
    setNotificationsOpen(false);
    setNewRequestToast(null);
    if (window.matchMedia("(max-width: 900px)").matches) setMenuOpen(false);
  };

  const renderNotifications = () => {
    const selectedNotification = notifications.find((request) => request.id === selectedNotificationId) || null;
    return (
      <section className="registrar-page">
        {heading("Notifications", "Review incoming requests, claiming capacity, and overdue pickup alerts.")}
        <div className="registrar-notification-page">
          <div className="registrar-notification-page-list" data-tour="registrar-notification-list">
            {headReviewNotifications.map((item) => <button type="button" key={item.id} className={`registrar-notification-page-row${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openDeclineReviewNotification(item.id, item.relatedId)}><strong>{item.title}</strong><small>{dateText(item.createdAt)}</small><span>{item.message}</span></button>)}
            {unclaimedRequestNotifications.map((item) => <button type="button" key={item.id} className={`registrar-notification-page-row${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openUnclaimedRequestNotification(item.id, item.relatedId)}><strong>{item.title}</strong><small>{dateText(item.createdAt)}</small><span>{item.message}</span></button>)}
            {lowSlotNotifications.map((item) => <button type="button" key={item.id} className={`registrar-notification-page-row${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openScheduleAlert(item.id, item.relatedId)}><strong>{item.title}</strong><small>{dateText(item.createdAt)}</small><span>{item.message}</span></button>)}
            {notifications.length === 0 && lowSlotNotifications.length === 0 && unclaimedRequestNotifications.length === 0 && headReviewNotifications.length === 0 ? <div className="rd-empty">No notifications right now.</div> : notifications.map((request) => (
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
  const startProcessing = async (request: RequestRecord) => {
    setBusyId(request.id);
    clearFeedback();
    try {
      await startPaidDocumentProcessing(
        request.id,
        request.request_id,
        { id: registrarId, name: registrarName },
      );
      setStatusFilter("ALL");
      const processingRequest = { ...request, status: "PROCESSING" as const };
      setSelected(processingRequest);
      setRescheduleTarget(processingRequest);
      setRescheduleScheduleId(processingRequest.claiming_schedule_id || "");
      setNotice(`${request.request_id} moved to PROCESSING. Assign its pickup schedule to continue.`);
    } catch (processingError) {
      setError(
        `Could not start processing: ${
          processingError instanceof Error
            ? processingError.message
            : "Unknown error"
        }`,
      );
    } finally {
      setBusyId("");
    }
  };

  const markReadyForPickup = async (request: RequestRecord) => {
    if (!request.claiming_schedule_id) {
      setError("Assign a claiming schedule before marking this request ready.");
      return;
    }
    setBusyId(request.id);
    clearFeedback();
    try {
      const claimCode = await markDocumentReadyForPickup(
        request.id,
        request.request_id,
        { id: registrarId, name: registrarName },
      );
      void announceStatusChange({
        kind: "DOCUMENT",
        id: request.request_id,
        studentId: request.student_id,
        label: getDocumentNames(request),
        status: "READY_FOR_PICKUP",
      }).catch((notificationError) => console.warn("Could not notify the student that the request is ready:", notificationError));
      setStatusFilter("ALL");
      setSelected({ ...request, status: "READY_FOR_PICKUP", claim_code: claimCode });
      setNotice(`${request.request_id} is ready for claiming. Claim code: ${claimCode}`);
    } catch (readyError) {
      setError(
        `Could not mark request ready: ${
          readyError instanceof Error ? readyError.message : "Unknown error"
        }`,
      );
    } finally {
      setBusyId("");
    }
  };


  const confirmApprove = async () => {
    if (!approveTarget) return;
    const approvalDetails = getRequestDocuments(approveTarget);
    const missingPrice = approvalDetails.find((detail) => needsRegistrarPrice(detail) && (!approvalPrices[detail.id] || !Number.isFinite(Number(approvalPrices[detail.id])) || Number(approvalPrices[detail.id]) <= 0));
    if (missingPrice) {
      setError(`Set a price greater than ₱0 for ${documentName(missingPrice)} before approving this request.`);
      return;
    }
    setBusyId(approveTarget.id);
    clearFeedback();
    try {
      const paymentStubCode = await approveDocumentRequest(
        approveTarget.id,
        approveTarget.request_id,
        { id: registrarId, name: registrarName },
        approvalDetails.filter(needsRegistrarPrice).map((detail) => {
          const quantity = Math.max(1, Number(detail.quantity || 1));
          const enteredPrice = approvalPrices[detail.id];
          const unitPrice = enteredPrice !== undefined && enteredPrice !== ""
            ? Number(enteredPrice)
            : Number(detail.unit_price ?? (detail.subtotal != null ? Number(detail.subtotal) / quantity : 0));
          return { id: detail.id, unit_price: unitPrice, quantity };
        }),
      );
      if (bulkReviewAction === "approve") {
        const remaining = bulkReviewQueue.slice(1);
        const completed = bulkReviewTotal - remaining.length;
        if (remaining.length > 0) {
          setBulkReviewQueue(remaining);
          setApproveTarget(remaining[0]);
          setSelected(remaining[0]);
          setApprovalPrices(initialApprovalPrices(remaining[0]));
          setNotice(`Approved ${completed} of ${bulkReviewTotal}. Review the next selected request.`);
        } else {
          setNotice(`${bulkReviewTotal} selected requests approved.`);
          cancelBulkReview();
          setSelectedRequestIds([]);
          setSelected(null);
        }
      } else {
        setNotice(`${approveTarget.request_id} approved. Payment stub: ${paymentStubCode}`);
        setApproveTarget(null);
        setSelected(null);
      }
    } catch (approveError) {
      setError(
        `Could not approve request: ${
          approveError instanceof Error
            ? approveError.message
            : "Unknown error"
        }`,
      );
    } finally {
      setBusyId("");
    }
  };

  const submitDecline = async () => {
    if (!declineTarget) return;
    if (!declineReason.trim()) {
      setError("A decline reason is required.");
      return;
    }
    setBusyId(declineTarget.id);
    clearFeedback();
    try {
      await updateDoc(
        doc(
          db,
          "document_requests",
          declineTarget.id,
        ),
        {
          status: "DECLINED",
          decline_reason:
            declineReason.trim(),
          decline_review_status: "COMPLETED",
          declined_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        },
      );
      if (!isRegistrarHead) {
        let reviewRecipients = registrarHeadAccountIds.filter((headId) => headId !== registrarId);
        if (reviewRecipients.length === 0) {
          try {
            const accountSnapshot = await getDocs(collection(db, "accounts"));
            reviewRecipients = accountSnapshot.docs.flatMap((item) => {
              const data = item.data();
              if (String(data.role || "").toLowerCase() !== "registrar" || !(data.isRegistrarHead === true || /\b(head|chief)\b/i.test(String(data.position || "")))) return [];
              const headId = String(data.firebaseUid || item.id || "").trim();
              return headId && headId !== registrarId ? [headId] : [];
            });
          } catch (headLookupError) {
            console.warn("Could not find the Head Registrar for decline review:", headLookupError);
          }
        }
        if (reviewRecipients.length > 0) {
          try {
            await notify(reviewRecipients.map((headId) => ({
              audience: accountAudience(headId),
              type: "INFO" as const,
              title: "Declined request needs review",
              message: `${declineTarget.request_id} was declined by ${registrarName}. Reason: ${declineReason.trim()}`,
              kind: "DOCUMENT",
              relatedId: declineTarget.id,
            })));
          } catch (notificationError) {
            console.warn("Could not notify the Head Registrar about the decline:", notificationError);
          }
        }
      }
      if (bulkReviewAction === "decline") {
        const remaining = bulkReviewQueue.slice(1);
        const completed = bulkReviewTotal - remaining.length;
        if (remaining.length > 0) {
          setBulkReviewQueue(remaining);
          setDeclineTarget(remaining[0]);
          setSelected(remaining[0]);
          setDeclineReason("");
          setNotice(`Declined ${completed} of ${bulkReviewTotal}. Enter a reason for the next selected request.`);
        } else {
          setNotice(`${bulkReviewTotal} selected requests declined.`);
          cancelBulkReview();
          setSelectedRequestIds([]);
          setSelected(null);
        }
      } else {
        setNotice(`${declineTarget.request_id} was declined.`);
        setDeclineTarget(null);
        setDeclineReason("");
        setSelected(null);
      }
    } catch (declineError) {
      setError(
        `Could not decline request: ${
          declineError instanceof Error
            ? declineError.message
            : "Unknown error"
        }`,
      );
    } finally {
      setBusyId("");
    }
  };

  const submitCancel = async () => {
    if (!cancelTarget) return;
    if (!cancelReason.trim()) {
      setError("A cancellation reason is required.");
      return;
    }
    setBusyId(cancelTarget.id);
    clearFeedback();
    try {
      await updateDoc(
        doc(
          db,
          "document_requests",
          cancelTarget.id,
        ),
        {
          status: "CANCELLED",
          cancellation_reason:
            cancelReason.trim(),
          cancelled_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        },
      );
      setNotice(
        `${cancelTarget.request_id} was cancelled.`,
      );
      setCancelTarget(null);
      setCancelReason("");
      setSelected(null);
    } catch (cancelError) {
      setError(
        `Could not cancel request: ${
          cancelError instanceof Error
            ? cancelError.message
            : "Unknown error"
        }`,
      );
    } finally {
      setBusyId("");
    }
  };

  const submitReschedule = async () => {
    if (!rescheduleTarget) return;
    if (!rescheduleScheduleId) {
      setError("Choose an available claiming schedule.");
      return;
    }
    if (rescheduleTarget.claiming_schedule_id === rescheduleScheduleId) {
      setError("Choose a different claiming schedule to reschedule this request.");
      return;
    }
    setBusyId(rescheduleTarget.id);
    clearFeedback();
    try {
      const assignedSchedule = schedules.find((schedule) => schedule.id === rescheduleScheduleId);
      if (!assignedSchedule) throw new Error("The selected schedule is no longer available.");
      const isReschedule = Boolean(rescheduleTarget.claiming_schedule_id && rescheduleTarget.claiming_schedule_id !== rescheduleScheduleId);
      await assignRequestClaimingSchedule(
        rescheduleTarget.id,
        rescheduleTarget.request_id,
        rescheduleScheduleId,
        { id: registrarId, name: registrarName },
      );
      // Sent in the background; the registrar doesn't wait for it.
      void notify({
          audience: studentAudience(rescheduleTarget.student_id),
          type: "RESCHEDULED",
          title: isReschedule ? "Document request rescheduled" : "Claiming schedule assigned",
          message: `Your document request ${rescheduleTarget.request_id} has a claiming schedule: ${claimDateText(assignedSchedule.claimDate)} (${assignedSchedule.period || assignedSchedule.timeSlot}).`,
          kind: "DOCUMENT",
          relatedId: rescheduleTarget.request_id,
      }).catch((notificationError) =>
        console.warn("Could not notify the student about the schedule change:", notificationError),
      );
      setNotice(
        `${rescheduleTarget.request_id} was assigned to ${claimDateText(assignedSchedule.claimDate)} (${assignedSchedule.period || assignedSchedule.timeSlot}).`,
      );
      setSelected((current) => current?.id === rescheduleTarget.id
        ? {
            ...current,
            requested_date: assignedSchedule.claimDate,
            requested_time: assignedSchedule.period || assignedSchedule.timeSlot,
            claiming_schedule_id: rescheduleScheduleId,
            ...(isReschedule ? {
              previous_requested_date: current.requested_date || undefined,
              previous_requested_time: current.requested_time || undefined,
              reschedule_count: Number(current.reschedule_count || 0) + 1,
            } : {}),
          }
        : current);
      setRescheduleTarget(null);
      setRescheduleScheduleId("");
    } catch (rescheduleError) {
      setError(
        `Could not reschedule request: ${
          rescheduleError instanceof Error
            ? rescheduleError.message
            : "Unknown error"
        }`,
      );
    } finally {
      setBusyId("");
    }
  };

  const copyClaimCode = async (code: string) => {
    try {
      if (!navigator.clipboard) {
        throw new Error("Clipboard access is unavailable in this browser.");
      }
      await navigator.clipboard.writeText(code);
      setNotice("Claim code copied to clipboard.");
      setError("");
    } catch (copyError) {
      setError(
        copyError instanceof Error
          ? `${copyError.message} You can select and copy the code manually.`
          : "Could not copy the claim code. You can select and copy it manually.",
      );
    }
  };

  const verifyClaim = () => {
    clearFeedback();
    const code = claimCode
      .trim()
      .toUpperCase();
    if (!code) {
      setClaimResult(null);
      setError("Enter a claim code.");
      return;
    }
    const result = requests.find((request) => {
      const storedCode = String(
        request.claim_code || "",
      )
        .trim()
        .toUpperCase();
      return storedCode === code;
    });
    if (!result) {
      setClaimResult(null);
      setError(
        "No request was found for that claim code.",
      );
      return;
    }
    if (result.status !== "READY_FOR_PICKUP") {
      setClaimResult(result);
      setError(
        `This request is currently ${statusLabel(
          result.status,
        )}. It must be READY FOR PICKUP before it can be released.`,
      );
      return;
    }
    setClaimResult(result);
    setNotice(
      `${result.request_id} was verified and is ready for release.`,
    );
  };

  const releaseClaim = async () => {
    if (!claimResult) return;
    if (claimResult.status !== "READY_FOR_PICKUP") {
      setError(
        "This request is not ready for release.",
      );
      return;
    }
    setBusyId(claimResult.id);
    clearFeedback();
    try {
      const requestRef = doc(db, "document_requests", claimResult.id);
      await runTransaction(db, async (transaction) => {
        const request = (await transaction.get(requestRef)).data();
        if (!request || request.status !== "READY_FOR_PICKUP") {
          throw new Error("This request is no longer ready for release.");
        }
        if (request.claim_code !== claimResult.claim_code ||
            documentPickupStudentId(request) !== documentPickupStudentId(claimResult)) {
          throw new Error("Pickup details changed. Verify the claim code and student ID again.");
        }
        transaction.update(requestRef, {
          status: "COMPLETED",
          updated_at: serverTimestamp(),
        });
      });
      setNotice(
        `${claimResult.request_id} was released successfully and marked as completed.`,
      );
      setClaimCode("");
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

  const saveSchedule = async () => {
    const capacity = Number(scheduleCapacity);
    const additions = Number(additionalSlotCount);
    if (!scheduleDate) { setError("Choose a weekday on or after today."); return; }
    clearFeedback();
    try {
      if (isRegistrarHead) {
        if (!Number.isInteger(capacity) || capacity < 2) throw new Error("Set a daily capacity of at least 2 so both AM and PM have slots.");
        await setDailyClaimingCapacity(scheduleDate, capacity, { id: registrarId, name: registrarName });
        setNotice(`Set ${capacity} default slots for ${scheduleDate}, split between AM and PM.`);
      } else {
        if (!(scheduleTime === "AM" || scheduleTime === "PM")) throw new Error("Choose AM or PM before adding slots.");
        if (!Number.isInteger(additions) || additions < 1) throw new Error("Add at least one slot.");
        const base = schedules.find((schedule) => schedule.id === `${scheduleDate}_${scheduleTime}`);
        if (!base) throw new Error("The Head Registrar must set the base daily capacity for this date first.");
        await addClaimingSlots(base.id, additions, { id: registrarId, name: registrarName });
        setNotice(`Added ${additions} ${scheduleTime} slots for ${scheduleDate}.`);
      }
      if (isRegistrarHead) setScheduleCapacity(String(capacity));
      else { setScheduleTime(""); setAdditionalSlotCount("10"); }
    } catch (scheduleError) {
      setError(
        `Could not save claiming schedule: ${
          scheduleError instanceof Error
            ? scheduleError.message
            : "Unknown error"
        }`,
      );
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
    return start;
  }, [reportPeriod]);
  const reportRequests = useMemo(() => {
    return requests.filter((request) => {
      const created =
        getDateValue(request.created_at);
      if (!created) return false;
      return created >= periodStart;
    });
  }, [requests, periodStart]);
  const reportTotalAmount = reportRequests.reduce(
    (total, request) =>
      total + Number(request.total_amount || 0),
    0,
  );
  const exportReport = () => {
    const rows = [
      [
        "Request ID",
        "Student ID",
        "Requested Document/s",
        "Pickup Date",
        "Pickup Period",
        "Status",
        "Amount",
      ],
      ...reportRequests.map((request) => [
        request.request_id,
        request.student_id,
        getDocumentNames(request),
        request.requested_date || "",
        request.requested_time || "",
        statusLabel(request.status),
        request.total_amount || 0,
      ]),
    ];
    const csv = rows
      .map((row) =>
        row.map(csvValue).join(","),
      )
      .join("\n");
    const blob = new Blob([csv], {
      type: "text/csv;charset=utf-8;",
    });
    const url =
      URL.createObjectURL(blob);
    const anchor =
      document.createElement("a");
    anchor.href = url;
    anchor.download =
      `campuserve-registrar-${reportPeriod.toLowerCase()}-report.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    setNotice("Report exported successfully.");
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

  const initialApprovalPrices = (request: RequestRecord) => Object.fromEntries(getRequestDocuments(request).map((detail) => [
    detail.id,
    detail.unit_price != null ? String(detail.unit_price) : detail.subtotal != null ? String(Number(detail.subtotal) / Math.max(1, Number(detail.quantity || 1))) : "",
  ]));
  const cancelBulkReview = () => {
    const wasBulkReview = bulkReviewAction !== null;
    setBulkReviewAction(null);
    setBulkReviewQueue([]);
    setBulkReviewTotal(0);
    setApproveTarget(null);
    setDeclineTarget(null);
    setDeclineReason("");
    if (wasBulkReview) setSelectedRequestIds([]);
  };
  const startBulkReview = (action: "approve" | "decline") => {
    if (!canBulkReview) return;
    const queue = selectedRequests;
    clearFeedback();
    setBulkReviewAction(action);
    setBulkReviewQueue(queue);
    setBulkReviewTotal(queue.length);
    setSelected(queue[0]);
    if (action === "approve") {
      setApprovalPrices(initialApprovalPrices(queue[0]));
      setApproveTarget(queue[0]);
    } else {
      setDeclineReason("");
      setDeclineTarget(queue[0]);
    }
  };
  const requestActions = (
    request: RequestRecord,
  ) => {
    const status =
      request.status || "PENDING";
    return (
      <div className="rd-actions">
        {status === "PENDING" && (
          <>
            <button
              className="rd-action-button"
              disabled={busyId === request.id}
              onClick={() => {
                clearFeedback();
                setApprovalPrices(initialApprovalPrices(request));
                setApproveTarget(request);
              }}
            >
              Approve
            </button>
            <button
              className="rd-action-button danger"
              disabled={busyId === request.id}
              onClick={() => {
                clearFeedback();
                setDeclineTarget(request);
                setDeclineReason("");
              }}
            >
              Decline
            </button>
          </>
        )}
        {status === "APPROVED" && (
          request.payment_status === "PAID" ? (
            <>
              <button
                className="rd-action-button"
                disabled={busyId === request.id}
                onClick={() => startProcessing(request)}
              >
                Start Processing
              </button>
            </>
          ) : (
            <span className="rd-muted">
              Awaiting Cashier payment confirmation
            </span>
          )
        )}
        {status === "PROCESSING" && (
          <>
            <button
              className="rd-action-button secondary"
              disabled={busyId === request.id}
              onClick={() => {
                setRescheduleTarget(request);
                setRescheduleScheduleId(request.claiming_schedule_id || "");
                clearFeedback();
              }}
            >
              {request.claiming_schedule_id ? "Change Pickup Schedule" : "Set Pickup Schedule"}
            </button>
            {request.claiming_schedule_id ? (
              <button
                className="rd-action-button"
                disabled={busyId === request.id}
                onClick={() => markReadyForPickup(request)}
              >
                Mark Ready for Claiming
              </button>
            ) : <span className="rd-muted">Assign a pickup schedule before marking ready.</span>}
          </>
        )}
        {status === "READY_FOR_PICKUP" && (
          <>
            <span className="rd-muted">Awaiting student pickup. Verify the claim code under Queue &amp; Release.</span>
            <button
              className="rd-action-button secondary"
              disabled={busyId === request.id}
              onClick={() => {
                setRescheduleTarget(request);
                setRescheduleScheduleId(request.claiming_schedule_id || "");
                clearFeedback();
              }}
            >Change Pickup Schedule</button>
          </>
        )}
        {!TERMINAL_STATUSES.includes(
          status,
        ) && (
          <button
            className="rd-action-button danger-outline"
            disabled={busyId === request.id}
            onClick={() => {
              clearFeedback();
              setCancelTarget(request);
              setCancelReason("");
            }}
          >
            Cancel
          </button>
        )}
      </div>
    );
  };

  const heading = (
    title: string,
    description?: string,
  ) => <div className="page-heading registrar-page-heading-sr"><h1>{title}</h1>{description && <p>{description}</p>}</div>;
  const requestTable = (
    rows: RequestRecord[],
    queueAction?: "start" | "ready",
  ) => (
    <div className="rd-table-wrap">
      <table className="rd-table">
        <thead>
          <tr>
            <th>Request ID</th>
            <th>Student ID</th>
            <th>Documents</th>
            <th>Date / Pickup</th>
            <th>Status</th>
            <th>Pay</th>
            {queueAction && <th>Action</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((request) => (
            <tr
              key={request.id}
              className={`${selected?.id === request.id ? "selected-row " : ""}${pendingReviewOverdue(request, reviewClock) ? "is-overdue-pending" : ""}`}
              onClick={() =>
                setSelected(request)
              }
            >
              <td>
                <strong>
                  {request.request_id ||
                    request.id}
                </strong>
              </td>
              <td>
                {request.student_id ||
                  "—"}
                {isGroupRequest(request.request_method) && (
                  <>
                    <br />
                    <GroupBadge participants={groupParticipants[request.request_id || request.id]} />
                  </>
                )}
              </td>
              <td>
                <div className="document-cell">
                  {getDocumentNames(
                    request,
                  )}
                </div>
              </td>
              <td>
                {request.claiming_schedule_id
                  ? `${claimDateText(request.requested_date)}${request.requested_time ? ` · ${request.requested_time}` : ""}`
                  : dateOnly(request.submitted_at || request.created_at)}
              </td>
              <td>
                <span
                  className={`rd-status ${String(
                    request.status ||
                      "PENDING",
                  ).toLowerCase()}`}
                >
                  {statusLabel(
                    request.status,
                  )}
                </span>
              </td>
              <td>
                {request.status === "APPROVED" ? (
                  <span className={`rd-payment-status ${request.payment_status === "PAID" ? "paid" : "unpaid"}`}>
                    {request.payment_status === "PAID" ? "Paid" : "Unpaid"}
                  </span>
                ) : request.payment_status === "PAID" ? (
                  <span className="rd-payment-status paid">Paid</span>
                ) : (
                  <span className="rd-muted">—</span>
                )}
              </td>
              {queueAction && (
                <td>
                  <button
                    type="button"
                    className="rd-action-button"
                    aria-label={queueAction === "start" ? "Start Processing" : request.claiming_schedule_id ? "Mark Ready for Claiming" : "Assign Pickup Schedule"}
                    title={queueAction === "start" ? "Start Processing" : request.claiming_schedule_id ? "Mark Ready for Claiming" : "Assign Pickup Schedule"}
                    disabled={busyId === request.id}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (queueAction === "start") {
                        void startProcessing(request);
                      } else if (!request.claiming_schedule_id) {
                        setRescheduleTarget(request);
                        setRescheduleScheduleId("");
                        clearFeedback();
                      } else {
                        void markReadyForPickup(request);
                      }
                    }}
                  >
                    {queueAction === "start" ? "Start" : request.claiming_schedule_id ? "Ready" : "Schedule"}
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && (
        <div className="rd-empty">
          {loading
            ? "Loading requests..."
            : "No matching document requests found."}
        </div>
      )}
    </div>
  );
  const renderOverview = () => (
    <section className="registrar-page">
      <section className="ugx-hero registrar-overview-hero" data-tour="registrar-overview">
        <div className="ugx-hero__copy">
          <span className="ugx-eyebrow">REGISTRAR WORKSPACE</span>
          <h2>Registrar: {registrarName}</h2>
          <p>Your workspace is ready. Let’s keep requests moving.</p>
          <span className="registrar-overview-assignment">{registrarAssignmentLabel}</span>
        </div>
        <div className="registrar-overview-hero-art" aria-label="CampuServe Owl assistant"><OwlHelper pose="headset" /></div>
      </section>
      <div className="stats-grid">
        <button
          className="stat-card stat-card-button"
          onClick={() =>
            openFilteredRequests(
              "PENDING",
            )
          }
        >
          <div className="stat-card-top">
            <span>Pending Requests</span>
            <span className="stat-label">
              REVIEW
            </span>
          </div>
          <strong>{count("PENDING")}</strong>
          <p>Awaiting review</p>
        </button>
        <button
          className="stat-card stat-card-button"
          onClick={() =>
            openFilteredRequests()
          }
        >
          <div className="stat-card-top">
            <span>Processing</span>
            <span className="stat-label">
              ACTIVE
            </span>
          </div>
          <strong>{processingCount}</strong>
          <p>
            Approved and being prepared
          </p>
        </button>
        <button
          className="stat-card stat-card-button"
          onClick={() =>
            openFilteredRequests(
              "READY_FOR_PICKUP",
            )
          }
        >
          <div className="stat-card-top">
            <span>
              Ready for Claiming
            </span>
            <span className="stat-label">
              CLAIM
            </span>
          </div>
          <strong>
            {count("READY_FOR_PICKUP")}
          </strong>
          <p>Ready for release</p>
        </button>
        <button
          className="stat-card stat-card-button"
          onClick={() =>
            openFilteredRequests(
              "COMPLETED",
            )
          }
        >
          <div className="stat-card-top">
            <span>Completed Today</span>
            <span className="stat-label">
              TODAY
            </span>
          </div>
          <strong>{completedToday}</strong>
          <p>Released requests</p>
        </button>
      </div>
      <div className="services-section">
        <div className="services-heading">
          <h2>Services</h2>
          <p>
            Open a section to continue
            managing transactions.
          </p>
        </div>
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
                Review and process student
                requests.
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
                Queue & Release
              </strong>
              <span>
                Verify claim codes and
                release documents.
              </span>
            </div>
            <span className="service-arrow">
              →
            </span>
          </button>
          <button
            className="service-card"
            onClick={() =>
              changePage("schedule")
            }
          >
            <RegistrarServiceArt type="schedule" />
            <div>
              <strong>
                Claiming Schedule
              </strong>
              <span>
                Manage available claiming
                slots.
              </span>
            </div>
            <span className="service-arrow">
              →
            </span>
          </button>
          <button
            className="service-card"
            onClick={() =>
              changePage("reports")
            }
          >
            <RegistrarServiceArt type="reports" />
            <div>
              <strong>
                Reports & Daily Summary
              </strong>
              <span>
                Review registrar activity
                and export records.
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
        "Review and process student document requests.",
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
              ["new", "New requests", requests.filter((item) => item.status === "PENDING").length],
              ["payment", "Awaiting payment", requests.filter((item) => item.status === "APPROVED" && item.payment_status !== "PAID").length],
              ["paid", "Paid queue", requests.filter((item) => item.status === "APPROVED" && item.payment_status === "PAID").length],
              ["processing", "In processing", requests.filter((item) => item.status === "PROCESSING").length],
              ["rescheduled", "Rescheduled", requests.filter(isActiveRescheduledRequest).length],
              ["ready", "Ready for pickup", requests.filter((item) => item.status === "READY_FOR_PICKUP" && !item.rescheduled_at).length],
              ["completed", "Completed", requests.filter((item) => item.status === "COMPLETED").length],
              ["closed", "Declined / Cancelled", requests.filter((item) => item.status === "DECLINED" || item.status === "CANCELLED").length],
            ] as [RequestCategory, string, number][]).map(([category, label, total]) => (
              <button type="button" role="tab" aria-selected={requestCategory === category} className={`rd-request-category-tab${requestCategory === category ? " is-active" : ""}`} key={category} onClick={() => { setRequestCategory(category); setStatusFilter("ALL"); }}>
                {label}<span>{total}</span>
              </button>
            ))}
          </div>
          {selectedRequests.length > 0 && (
            <div className="rd-bulk-selection-bar">
              <strong>{selectedRequests.length} selected</strong>
              <span>{canBulkReview ? "Each request will open for review before it is changed." : "Bulk approve or decline is available for selected new requests only."}</span>
              <button type="button" disabled={!canBulkReview} onClick={() => startBulkReview("approve")}>Approve all selected</button>
              <button type="button" className="is-danger" disabled={!canBulkReview} onClick={() => startBulkReview("decline")}>Decline all selected</button>
              <button type="button" onClick={() => setSelectedRequestIds([])}>Clear selection</button>
            </div>
          )}
          <div className="rd-request-table-card">
            <div className="rd-request-list-caption"><strong>Document requests</strong><span>{displayedRequestRows.length} shown</span></div>
            <div className="rd-table-wrap">
              <table className="rd-table rd-unified-request-table">
                <thead><tr>
                  <th><input type="checkbox" aria-label="Select all visible requests" checked={displayedRequestRows.length > 0 && displayedRequestRows.every((item) => selectedRequestIds.includes(item.id))} onChange={(event) => setSelectedRequestIds(event.target.checked ? Array.from(new Set([...selectedRequestIds, ...displayedRequestRows.map((item) => item.id)])) : selectedRequestIds.filter((id) => !displayedRequestRows.some((item) => item.id === id)))} /></th>
                  <th>Request ID</th><th>Student ID</th><th>Documents</th><th>Date / Pickup</th><th>Status</th><th>Pay</th><th>Action</th>
                </tr></thead>
                <tbody>{displayedRequestRows.map((request) => (
                  <tr key={request.id} className={`${selected?.id === request.id ? "selected-row " : ""}${pendingReviewOverdue(request, reviewClock) ? "is-overdue-pending" : ""}`} onClick={() => setSelected(request)}>
                    <td><input type="checkbox" aria-label={`Select ${request.request_id || request.id}`} checked={selectedRequestIds.includes(request.id)} onClick={(event) => event.stopPropagation()} onChange={(event) => setSelectedRequestIds((ids) => event.target.checked ? [...new Set([...ids, request.id])] : ids.filter((id) => id !== request.id))} /></td>
                    <td><strong>{request.request_id || request.id}</strong></td>
                    <td>{request.student_id || "—"}</td>
                    <td><div className="document-cell">{getDocumentNames(request)}</div></td>
                    <td>{request.claiming_schedule_id ? `${claimDateText(request.requested_date)}${request.requested_time ? ` · ${request.requested_time}` : ""}` : dateOnly(request.submitted_at || request.created_at)}</td>
                    <td><span className={`rd-status ${isActiveRescheduledRequest(request) ? "rescheduled" : String(request.status || "PENDING").toLowerCase()}`}>{isActiveRescheduledRequest(request) ? "Rescheduled" : statusLabel(request.status)}</span>{pendingReviewOverdue(request, reviewClock) && <small className="rd-pending-review-warning">Needs review · 2+ days</small>}</td>
                    <td>{request.payment_status === "PAID" ? <span className="rd-payment-status paid">Paid</span> : ["PENDING", "APPROVED"].includes(request.status || "") ? <span className="rd-payment-status unpaid">Not yet paid</span> : <span className="rd-muted">—</span>}</td>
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
                  {["Reviewed", "Payment", "In queue", "Processing", "Ready"].map((step, index) => {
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
                    {selected.claiming_schedule_id && <div><span>Pickup Schedule</span><strong>{claimDateText(selected.requested_date)} · {selected.requested_time || "—"}</strong></div>}
                    <div><span>Number of Copies</span><strong>{selected.number_of_copies ?? "—"}</strong></div>
                  </div>
                  {(selected.payment_stub_code || selected.payment_confirmed_at) && (
                    <div className="rd-request-payment-meta">
                      {selected.payment_stub_code && <span>Payment stub <strong>{selected.payment_stub_code}</strong></span>}
                      {selected.payment_confirmed_at && <span>Payment confirmed {dateText(selected.payment_confirmed_at)}</span>}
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

                <section className={`rd-detail-section rd-detail-card rd-purpose-card${selected.claim_code ? "" : " is-wide"}`}>
                  <h3>Purpose</h3>
                  <p className="rd-detail-purpose">
                    {selected.purpose?.trim() || "No purpose provided."}
                  </p>
                </section>

                {selected.claim_code && (
                  <section className="rd-detail-section rd-detail-card rd-claim-code-card">
                    <h3>Claim Code</h3>
                    <div className="rd-claim-code-copy-row">
                      <code className="claim-code-display">{selected.claim_code}</code>
                      <button
                        type="button"
                        className="rd-copy-button"
                        aria-label="Copy claim code"
                        onClick={() => void copyClaimCode(selected.claim_code || "")}
                      >
                        Copy
                      </button>
                    </div>
                  </section>
                )}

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
  const renderClaiming = () => (
    <section className="registrar-page">
      {heading(
        "Queue & Release",
        "Verify the student's claim code before releasing the requested documents.",
      )}
      <div className="claiming-layout">
        <div className="rd-panel" data-tour="registrar-claim-verification">
          <h3>
            Verify Claim Code
          </h3>
          <p className="rd-muted">
            Enter the claim code provided to
            the student.
          </p>
          <div className="claim-input-row">
            <input
              id="registrar-claim-code"
              name="registrar-claim-code"
              type="text"
              value={claimCode}
              onChange={(event) => {
                setClaimCode(
                  event.target.value
                    .replace(/\s/g, "")
                    .toUpperCase(),
                );
                setClaimResult(null);
                setError("");
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  verifyClaim();
                }
              }}
              placeholder="Enter claim code"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              aria-label="Claim code"
            />
            <button
              type="button"
              className="primary-button"
              disabled={!claimCode.trim()}
              onClick={verifyClaim}
            >
              Verify
            </button>
          </div>
          {claimCode.trim() && (
            <div className="claim-code-suggestions" role="listbox" aria-label="Unreleased request claim codes">
              {claimCodeSuggestions.length > 0 ? (
                claimCodeSuggestions.map((request) => (
                  <button
                    type="button"
                    className="claim-code-suggestion"
                    key={request.id}
                    onClick={() => {
                      setClaimCode(String(request.claim_code || "").toUpperCase());
                      setClaimResult(null);
                      clearFeedback();
                    }}
                  >
                    <span className="claim-code-suggestion-code">{request.claim_code}</span>
                    <span className="claim-code-suggestion-meta">
                      {request.request_id} · Student {request.student_id || "—"}
                    </span>
                  </button>
                ))
              ) : (
                <div className="claim-code-no-match">
                  No unreleased requests match this code prefix.
                </div>
              )}
            </div>
          )}
          <p className="claim-code-helper">
            Type the first few characters to find an unclaimed request, select its code, then verify it.
          </p>
        </div>
        <div className="rd-panel">
          <h3>
            Release Information
          </h3>
          {!claimResult ? (
            <div className="rd-empty">
              No claim is currently
              verified.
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
                  <span>
                    Pickup student ID
                  </span>
                  <strong>
                    {documentPickupStudentId(claimResult)}
                  </strong>
                </div>
                <div>
                  <span>
                    Status
                  </span>
                  <strong>
                    {statusLabel(
                      claimResult.status,
                    )}
                  </strong>
                </div>
                <div>
                  <span>
                    Pickup Date
                  </span>
                  <strong>
                    {claimDateText(claimResult.requested_date)}
                  </strong>
                </div>
                <div>
                  <span>
                    Pickup Period
                  </span>
                  <strong>
                    {claimResult.requested_time ||
                      "—"}
                  </strong>
                </div>
              </div>
              <div className="rd-detail-section">
                <h4>
                  Requested Document/s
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
                disabled={
                  claimResult.status !==
                  "READY_FOR_PICKUP"
                }
                onClick={releaseClaim}
              >
                Release Documents
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
  const renderSchedule = () => {
    const todayKey = today();
    const scheduleWindow = claimingScheduleWindow();
    const tomorrowDate = new Date();
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const tomorrowKey = `${tomorrowDate.getFullYear()}-${String(tomorrowDate.getMonth() + 1).padStart(2, "0")}-${String(tomorrowDate.getDate()).padStart(2, "0")}`;
    const scheduleSort = (a: ScheduleRecord, b: ScheduleRecord) => String(a.claimDate || "").localeCompare(String(b.claimDate || "")) || String(a.period || a.timeSlot || "").localeCompare(String(b.period || b.timeSlot || ""));
    const datedSchedules = schedules.filter((schedule): schedule is ScheduleRecord & { claimDate: string } => Boolean(schedule.claimDate) && String(schedule.claimDate) >= scheduleWindow.start && String(schedule.claimDate) <= scheduleWindow.end);
    const todaySchedules = datedSchedules.filter((schedule) => schedule.claimDate === todayKey).sort(scheduleSort);
    const tomorrowSchedules = datedSchedules.filter((schedule) => schedule.claimDate === tomorrowKey).sort(scheduleSort);
    const otherUpcoming = datedSchedules.filter((schedule) => schedule.claimDate > tomorrowKey).sort(scheduleSort);
    const pastSchedules = datedSchedules.filter((schedule) => schedule.claimDate < todayKey).sort((a, b) => scheduleSort(b, a));
    const groupByDate = (items: (ScheduleRecord & { claimDate: string })[]) => {
      const groups = new Map<string, (ScheduleRecord & { claimDate: string })[]>();
      items.forEach((schedule) => groups.set(schedule.claimDate, [...(groups.get(schedule.claimDate) || []), schedule]));
      return [...groups.entries()];
    };
    const renderScheduleCard = (schedule: ScheduleRecord, isPast = false) => {
      const capacity = Number(schedule.slotCapacity || 0);
      const available = Number(schedule.availableSlot ?? schedule.availableSlots ?? capacity);
      const dayAdded = isRegistrarHead
        ? Math.max(0, capacity - Number(schedule.baseCapacity || 0))
        : Number(schedule.accountAdditions?.[registrarId] || 0);
      return <div className={`schedule-item${isPast ? " is-past" : ""}`} key={schedule.id}>
        <div className="schedule-date">
          <strong>{claimDateText(schedule.claimDate)}</strong>
          <span>{schedule.period || schedule.timeSlot || "No claiming period"} {schedule.isHeadDefault ? "· Head-set base" : "· Legacy schedule"}</span>
        </div>
        <div className="schedule-capacity"><strong>{available}</strong><span>available of {capacity}</span></div>
        {schedule.isHeadDefault && <div className="schedule-capacity"><strong>{dayAdded}</strong><span>{isRegistrarHead ? "additional slots" : "added by your account"}</span></div>}
      </div>;
    };
    const renderDayGroup = (label: string, items: (ScheduleRecord & { claimDate: string })[], isPast = false) => items.length ? <section className={`schedule-day-group${isPast ? " is-past" : ""}`} key={label}>
      <h4>{label}</h4>
      <div className="schedule-day-items">{items.map((schedule) => renderScheduleCard(schedule, isPast))}</div>
    </section> : null;

    return (
    <section className="registrar-page">
      {heading(
        "Claiming Schedule",
        "Weekdays automatically start with 100 daily slots. The Head Registrar can adjust a date, and each registrar can add window capacity.",
      )}
      <div className="schedule-layout">
        <div className="rd-panel" data-tour="registrar-schedule-calendar">
          <div className="schedule-form-heading">
            <div>
              <h3>{isRegistrarHead ? "Adjust Selected Day" : "Add Window Slots"}</h3>
              <p>{isRegistrarHead ? "Every weekday has 100 default slots split across AM and PM. Change this date only when needed." : "Your added slots increase capacity for your selected window. The head-set base stays unchanged."}</p>
            </div>
          </div>
          <div className="registrar-calendar">
            <div className="registrar-calendar-heading">
              <button type="button" aria-label="Previous month" onClick={() => setScheduleCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
              <strong>{scheduleCalendarMonth.toLocaleDateString("en-PH", { month: "long", year: "numeric" })}</strong>
              <button type="button" aria-label="Next month" onClick={() => setScheduleCalendarMonth((month) => new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
            </div>
            <div className="registrar-calendar-grid registrar-calendar-weekdays">{"MTWTFSS".split("").map((day, index) => <span key={`${day}-${index}`}>{day}</span>)}</div>
            <div className="registrar-calendar-grid">
              {Array.from({ length: 42 }, (_, index) => {
                const first = new Date(scheduleCalendarMonth.getFullYear(), scheduleCalendarMonth.getMonth(), 1);
                const mondayOffset = (first.getDay() + 6) % 7;
                const date = new Date(first.getFullYear(), first.getMonth(), index - mondayOffset + 1);
                const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
                const inMonth = date.getMonth() === scheduleCalendarMonth.getMonth();
                const past = key < today();
                const weekend = date.getDay() === 0 || date.getDay() === 6;
                const disabled = past || weekend || key > scheduleWindow.end;
                return <button type="button" key={key} disabled={disabled} className={`${inMonth ? "" : "is-outside"}${disabled ? " is-disabled" : ""}${scheduleDate === key ? " is-selected" : ""}`} onClick={() => { setScheduleDate(key); if (isRegistrarHead) { const base = schedules.filter((schedule) => schedule.claimDate === key && schedule.isHeadDefault).reduce((sum, schedule) => sum + Number(schedule.baseCapacity || 0), 0); setScheduleCapacity(String(base || 100)); } }}>{date.getDate()}</button>;
              })}
            </div>
          </div>
          <div className="registrar-selected-date">
            Selected date <strong>{scheduleDate ? claimDateText(scheduleDate) : "Choose a date"}</strong>
          </div>
          {scheduleDate && <div className="registrar-daily-capacity-banner">
            {(() => {
              const baseCapacity = schedules.filter((schedule) => schedule.claimDate === scheduleDate && schedule.isHeadDefault).reduce((sum, schedule) => sum + Number(schedule.baseCapacity || 0), 0);
              return <><strong>{baseCapacity || 100} slots set for this day</strong><span>{isRegistrarHead ? "Changes apply to this date only." : "Only the Head Registrar can change the daily base capacity."}</span></>;
            })()}
          </div>}
          <div className="schedule-fields" data-tour="registrar-schedule-capacity">
            {isRegistrarHead ? <label><span>Daily Base Capacity</span><input type="number" min="2" value={scheduleCapacity} onChange={(event) => setScheduleCapacity(event.target.value)} /></label> : <>
              <label><span>Claiming Period</span><select value={scheduleTime} onChange={(event) => setScheduleTime(event.target.value)}><option value="">Choose period</option><option value="AM">Morning (AM)</option><option value="PM">Afternoon (PM)</option></select></label>
              <label><span>Additional Slots for This Window</span><input type="number" min="1" value={additionalSlotCount} onChange={(event) => setAdditionalSlotCount(event.target.value)} /></label>
            </>}
          </div>
          <button className="primary-button schedule-save-button" onClick={saveSchedule} disabled={!scheduleDate || !defaultSchedulesReady}>{isRegistrarHead ? "Save This Day's Capacity" : "Add Slots"}</button>
        </div>
        <div className="rd-panel" data-tour="registrar-schedule-list">
          <div className="section-title-row">
            <div>
              <h3>
                Available Schedules
              </h3>
              <p>Showing this month and the following week · 100 default slots each weekday</p>
            </div>
          </div>
          {!defaultSchedulesReady ? (
            <div className="rd-empty">Preparing automatic weekday schedules…</div>
          ) : schedules.length === 0 ? (
            <div className="rd-empty">
              No claiming schedules are available.
            </div>
          ) : (
            <div className="schedule-list schedule-list-grouped">
              {renderDayGroup("Today", todaySchedules)}
              {renderDayGroup("Tomorrow", tomorrowSchedules)}
              {otherUpcoming.length > 0 && <section className="schedule-day-group schedule-other-dates"><h4>Other dates</h4>{groupByDate(otherUpcoming).map(([date, items]) => renderDayGroup(claimDateText(date), items))}</section>}
              {pastSchedules.length > 0 && <section className="schedule-past-section"><h4>Past dates</h4>{groupByDate(pastSchedules).map(([date, items]) => renderDayGroup(claimDateText(date), items, true))}</section>}
            </div>
          )}
        </div>
      </div>
    </section>
  );
  };
  const renderReschedule = () => (
    <section className="registrar-page">
      {heading(
        "Rescheduling",
        "Assign or change a Registrar-managed pickup slot for requests being processed or ready for pickup.",
      )}
      <div className="rd-panel">
        <div className="rd-toolbar">
          <input
            value={search}
            onChange={(event) =>
              setSearch(event.target.value)
            }
            placeholder="Search request ID, student ID, or document"
          />
          <select
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(
                event.target.value as
                  | Status
                  | "ALL",
              )
            }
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
        <div className="reschedule-list">
          {filteredRequests
            .filter(
              (request) =>
                ["PROCESSING", "READY_FOR_PICKUP"].includes(request.status || ""),
            )
            .map((request) => (
              <div
                className="reschedule-item"
                key={request.id}
              >
                <div>
                  <strong>
                    {request.request_id}
                  </strong>
                  <span>
                    Student ID:{" "}
                    {request.student_id}
                  </span>
                  <span>
                    Current pickup schedule:{" "}
                    {claimDateText(request.requested_date)}{" "}
                    {request.requested_time ||
                      ""}
                  </span>
                  {request.reschedule_count &&
                    request.reschedule_count >
                      0 && (
                      <span>
                        Rescheduled{" "}
                        {request.reschedule_count}{" "}
                        time
                        {request.reschedule_count ===
                        1
                          ? ""
                          : "s"}
                      </span>
                    )}
                </div>
                <button
                  className="rd-small-button"
                  onClick={() => {
                    setRescheduleTarget(
                      request,
                    );
                    setRescheduleScheduleId(request.claiming_schedule_id || "");
                    clearFeedback();
                  }}
                >
                  {request.claiming_schedule_id ? "Reschedule" : "Assign schedule"}
                </button>
              </div>
            ))}
          {filteredRequests.filter((request) => ["PROCESSING", "READY_FOR_PICKUP"].includes(request.status || "")).length === 0 && (
            <div className="rd-empty">
              No requests are currently being processed or awaiting pickup.
            </div>
          )}
        </div>
      </div>
    </section>
  );
  const renderHistory = () => {
    const historyRows =
      filteredRequests.filter(
        (request) =>
          TERMINAL_STATUSES.includes(
            request.status ||
              "PENDING",
          ) ||
          Boolean(request.rescheduled_at),
      );
    return (
      <section className="registrar-page">
        {heading(
          "Transaction History",
          "Review completed, declined, cancelled, and rescheduled requests.",
        )}
        <div className="rd-toolbar">
          <input
            value={search}
            onChange={(event) =>
              setSearch(event.target.value)
            }
            placeholder="Search transaction history"
          />
          <select
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(
                event.target.value as
                  | Status
                  | "ALL",
              )
            }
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
        {requestTable(historyRows)}
      </section>
    );
  };

  const renderReports = () => (
    <section className="registrar-page">
      {heading(
        "Reports & Daily Summary",
        "Review registrar transaction activity by reporting period.",
      )}
      <div className="report-toolbar">
        <div className="report-periods">
          {(
            [
              "DAY",
              "WEEK",
              "MONTH",
              "YEAR",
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
                    : "Year"}
            </button>
          ))}
        </div>
        <button
          className="primary-button"
          onClick={exportReport}
        >
          Export CSV
        </button>
      </div>
      <div className="report-summary">
        <div className="report-summary-header">
          <div>
            <span>
              CAMPUSERVE
            </span>
            <h2>
              Registrar Transaction Report
            </h2>
            <p>
              Period:{" "}
              {reportPeriod.toLowerCase()}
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
              {reportRequests.length}
            </strong>
          </div>
          <div>
            <span>
              Pending
            </span>
            <strong>
              {
                reportRequests.filter(
                  (request) =>
                    request.status ===
                    "PENDING",
                ).length
              }
            </strong>
          </div>
          <div>
            <span>
              Processing
            </span>
            <strong>
              {
                reportRequests.filter(
                  (request) =>
                    request.status ===
                      "APPROVED" ||
                    request.status ===
                      "PROCESSING",
                ).length
              }
            </strong>
          </div>
          <div>
            <span>
              Completed
            </span>
            <strong>
              {
                reportRequests.filter(
                  (request) =>
                    request.status ===
                    "COMPLETED",
                ).length
              }
            </strong>
          </div>
          <div>
            <span>
              Ready for Claiming
            </span>
            <strong>
              {
                reportRequests.filter(
                  (request) =>
                    request.status ===
                    "READY_FOR_PICKUP",
                ).length
              }
            </strong>
          </div>
          <div>
            <span>
              Total Amount
            </span>
            <strong>
              {money(reportTotalAmount)}
            </strong>
          </div>
        </div>
        <div className="report-table-wrap">
          <table className="report-table">
            <thead>
              <tr>
                <th>Status</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {STATUSES.map((status) => (
                <tr key={status}>
                  <td>
                    {statusLabel(status)}
                  </td>
                  <td>
                    {
                      reportRequests.filter(
                        (request) =>
                          request.status ===
                          status,
                      ).length
                    }
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
      <div className="registrar-catalog-note">Price changes apply to requests submitted after the update. Existing requests keep their saved price. “Others” can remain unpriced for the Registrar to price during review.</div>
      <div className="rd-table-wrap registrar-catalog-table-wrap">
        <table className="rd-table registrar-catalog-table">
          <thead><tr><th>Document</th><th>Max per request</th><th>Max per 7 days</th><th>Max per 30 days</th><th>Price (₱)</th><th>Action</th></tr></thead>
          <tbody>{documentCatalog.map((item) => (
            <tr key={item.id}>
              <td><strong>{item.name}</strong></td>
              <td>{item.maxPerTransaction}</td>
              <td>{item.maxPer7Days ?? "No limit"}</td>
              <td>{item.maxPer30Days ?? "No limit"}</td>
              <td><label className="registrar-catalog-price"><span className="sr-only">Price for {item.name}</span><input type="number" min="0" step="0.01" value={catalogPriceDrafts[item.id] ?? ""} placeholder={item.id === "others" ? "Set during review" : "Price"} onChange={(event) => setCatalogPriceDrafts((current) => ({ ...current, [item.id]: event.target.value }))} /></label></td>
              <td><button type="button" className="rd-small-button" disabled={busyId === `catalog-${item.id}`} onClick={async () => {
                const raw = (catalogPriceDrafts[item.id] ?? "").trim();
                if (!raw && item.id !== "others") { setError(`Enter a price for ${item.name}.`); return; }
                const value = raw ? Number(raw) : null;
                if (value !== null && (!Number.isFinite(value) || value < 0)) { setError("Enter a valid price of zero or more."); return; }
                setBusyId(`catalog-${item.id}`); clearFeedback();
                try { await saveDocumentPrice(item.id, value, { id: registrarId, name: registrarName }); setNotice(`${item.name} price updated. New requests will use this price.`); }
                catch (saveError) { setError(saveError instanceof Error ? saveError.message : "Could not save this price."); }
                finally { setBusyId(""); }
              }}>{busyId === `catalog-${item.id}` ? "Saving…" : "Save price"}</button></td>
            </tr>
          ))}</tbody>
        </table>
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
        return (
          <>
            <RegistrarQueue
              registrarId={registrarId}
              registrarName={registrarName}
              isHead={isRegistrarHead}
              requests={allRequests}
              documentLabel={(requestId) => (requestDetails[requestId] || []).map(documentName).join(", ")}
            />
            {renderClaiming()}
          </>
        );
      case "schedule":
        return renderSchedule();
      case "catalog":
        return renderCatalog();
      case "reschedule":
        return renderReschedule();
      case "history":
        return renderHistory();
      case "reports":
        return renderReports();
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
            data-tour="registrar-nav-schedule"
            className={
              activePage === "schedule"
                ? "nav-item active"
                : "nav-item"
            }
            onClick={() =>
              changePage("schedule")
            }
          >
            <RegistrarNavLabel icon="calendar">Claiming Schedule</RegistrarNavLabel>
          </button>
          <button
            className={
              activePage === "reschedule"
                ? "nav-item active"
                : "nav-item"
            }
            onClick={() =>
              changePage("reschedule")
            }
          >
            <RegistrarNavLabel icon="reschedule">Rescheduling</RegistrarNavLabel>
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
            <RegistrarNavLabel icon="history">Transaction History</RegistrarNavLabel>
          </button>
          <button
            className={
              activePage === "reports"
                ? "nav-item active"
                : "nav-item"
            }
            onClick={() =>
              changePage("reports")
            }
          >
            <RegistrarNavLabel icon="reports">Reports & Daily Summary</RegistrarNavLabel>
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
            <div className="registrar-topbar-page-title"><h3>{PAGE_TITLES[activePage] || "Registrar"}</h3>{activePage !== "overview" && PAGE_DESCRIPTIONS[activePage] && <small>{PAGE_DESCRIPTIONS[activePage]}</small>}</div>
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
                onClick={() => {
                  setNotificationsOpen((current) => !current);
                  setNewRequestToast(null);
                }}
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
                  {notifications.length === 0 && lowSlotNotifications.length === 0 && unclaimedRequestNotifications.length === 0 && headReviewNotifications.length === 0 ? (
                    <div className="registrar-notifications-empty">No new notifications.</div>
                  ) : (
                    <>
                  {lowSlotNotifications.slice(0, 4).map((item) => (
                    <button key={item.id} className={`registrar-notification-item${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openScheduleAlert(item.id, item.relatedId)}>
                      <strong>{item.title}</strong><span>{item.message}</span>
                    </button>
                  ))}
                  {unclaimedRequestNotifications.slice(0, 4).map((item) => (
                    <button key={item.id} className={`registrar-notification-item${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openUnclaimedRequestNotification(item.id, item.relatedId)}>
                      <strong>{item.title}</strong><span>{item.message}</span>
                    </button>
                  ))}
                  {headReviewNotifications.slice(0, 4).map((item) => (
                    <button key={item.id} className={`registrar-notification-item${item.readBy.includes(registrarId) ? "" : " is-unread"}`} onClick={() => void openDeclineReviewNotification(item.id, item.relatedId)}>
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
                  {(notifications.length > 8 || lowSlotNotifications.length > 4 || unclaimedRequestNotifications.length > 4 || headReviewNotifications.length > 4) && <button type="button" className="registrar-notifications-view-all" onClick={() => { setNotificationsOpen(false); setActivePage("notifications"); setSelectedNotificationId(""); }}>View all notifications</button>}
                    </>
                  )}
                </div>
              )}
              {newRequestToast && (
                <div className="registrar-request-toast" role="status" aria-live="polite">
                  <div className="registrar-request-toast-mark" aria-hidden="true">!</div>
                  <div className="registrar-request-toast-copy">
                    <strong>
                      {newRequestToast.count} new request{newRequestToast.count === 1 ? "" : "s"} {newRequestToast.type === "login" ? "waiting for review" : "received"}
                    </strong>
                    <span>Open Document Requests to review {newRequestToast.count === 1 ? "it" : "them"}.</span>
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
        {renderPage()}
      </main>
      {registrarGuideSteps && (
        <StudentGuide
          steps={registrarGuideSteps}
          onClose={() => setRegistrarGuideSteps(null)}
          onNavigate={() => undefined}
          onMenu={setMenuOpen}
        />
      )}
      {approveTarget && (
        <div className="rd-modal-layer">
          <div className="rd-modal">
            <div className="rd-modal-header">
              <div>
                <span>
                  APPROVE REQUEST
                </span>
                <h2>
                  {approveTarget.request_id}
                </h2>
              </div>
              <button
                className="rd-modal-close"
                onClick={cancelBulkReview}
              >
                ×
              </button>
            </div>
            {bulkReviewAction === "approve" && <p className="rd-bulk-modal-progress">Approving selected requests · {bulkReviewTotal - bulkReviewQueue.length + 1} of {bulkReviewTotal}</p>}
            <div className="rd-approval-summary">
              <div>
                <span>Student ID</span>
                <strong>
                  {approveTarget.student_id ||
                    "—"}
                </strong>
              </div>
              <div>
                <span>Requested Document/s</span>
                <div className="rd-approval-document-prices">
                  {getRequestDocuments(approveTarget).map((detail) => {
                    const needsPrice = needsRegistrarPrice(detail);
                    const quantity = Math.max(1, Number(detail.quantity || 1));
                    const price = approvalPrices[detail.id];
                    return <label key={detail.id}>
                      <span>{documentName(detail)} · Qty {quantity}{needsPrice ? " · price required" : ""}</span>
                      {needsPrice ? <span className="rd-approval-price-input"><span>₱</span><input type="number" min="0.01" step="0.01" value={price || ""} onChange={(event) => setApprovalPrices((current) => ({ ...current, [detail.id]: event.target.value }))} placeholder="Set unit price" /></span> : <strong>{price ? money(Number(price)) : detail.subtotal != null ? money(detail.subtotal) : "Price unavailable"}</strong>}
                    </label>;
                  })}
                </div>
              </div>
              <div>
                <span>Date Submitted</span>
                <strong>
                  {dateOnly(approveTarget.submitted_at || approveTarget.created_at)}
                </strong>
              </div>
              <div>
                <span>Total Amount</span>
                <strong>{money(Number(approveTarget.total_amount || 0) + getRequestDocuments(approveTarget).filter(needsRegistrarPrice).reduce((sum, detail) => {
                  const quantity = Math.max(1, Number(detail.quantity || 1));
                  const price = approvalPrices[detail.id] !== undefined && approvalPrices[detail.id] !== "" ? Number(approvalPrices[detail.id]) : Number(detail.unit_price ?? (detail.subtotal != null ? Number(detail.subtotal) / quantity : 0));
                  return sum + (price * quantity) - Number(detail.subtotal || 0);
                }, 0))}</strong>
              </div>
            </div>
            {error && <div className="rd-alert error rd-modal-inline-error" role="alert">{error}</div>}
            <p>
              Review the request information
              before approving it. After approval, the student pays the Cashier. Registrar Staff can start processing after payment is confirmed.
            </p>
            <div className="rd-modal-actions">
              <button
                className="secondary-button"
                onClick={cancelBulkReview}
              >
                Back
              </button>
              <button
                className="primary-button"
                disabled={
                  busyId ===
                  approveTarget.id
                }
                onClick={
                  confirmApprove
                }
              >
                Confirm Approval
              </button>
            </div>
          </div>
        </div>
      )}
      {declineTarget && (
        <div className="rd-modal-layer">
          <div className="rd-modal">
            <div className="rd-modal-header">
              <div>
                <span>
                  DECLINE REQUEST
                </span>
                <h2>
                  {declineTarget.request_id}
                </h2>
              </div>
              <button
                className="rd-modal-close"
                onClick={cancelBulkReview}
              >
                ×
              </button>
            </div>
            {bulkReviewAction === "decline" && <p className="rd-bulk-modal-progress">Declining selected requests · {bulkReviewTotal - bulkReviewQueue.length + 1} of {bulkReviewTotal}</p>}
            <p>
              Review the request and enter
              the reason for declining it.
              The reason will be saved with
              the transaction record.
            </p>
            <div className="rd-approval-summary">
              <div>
                <span>Student ID</span>
                <strong>
                  {declineTarget.student_id ||
                    "—"}
                </strong>
              </div>
              <div>
                <span>Requested Document/s</span>
                <strong>
                  {getDocumentNames(
                    declineTarget,
                  )}
                </strong>
              </div>
            </div>
            <textarea
              value={declineReason}
              onChange={(event) =>
                setDeclineReason(
                  event.target.value,
                )
              }
              placeholder="Enter decline reason..."
              rows={5}
            />
            <div className="rd-modal-actions">
              <button
                className="secondary-button"
                onClick={cancelBulkReview}
              >
                Back
              </button>
              <button
                className="primary-button danger-button"
                disabled={
                  busyId ===
                  declineTarget.id
                }
                onClick={
                  submitDecline
                }
              >
                Confirm Decline
              </button>
            </div>
          </div>
        </div>
      )}
      {cancelTarget && (
        <div className="rd-modal-layer">
          <div className="rd-modal">
            <div className="rd-modal-header">
              <div>
                <span>
                  CANCEL REQUEST
                </span>
                <h2>
                  {cancelTarget.request_id}
                </h2>
              </div>
              <button
                className="rd-modal-close"
                onClick={() =>
                  setCancelTarget(null)
                }
              >
                ×
              </button>
            </div>
            <p>
              Enter the reason for
              cancelling this request.
            </p>
            <textarea
              value={cancelReason}
              onChange={(event) =>
                setCancelReason(
                  event.target.value,
                )
              }
              placeholder="Enter cancellation reason..."
              rows={5}
            />
            <div className="rd-modal-actions">
              <button
                className="secondary-button"
                onClick={() => {
                  setCancelTarget(null);
                  setCancelReason("");
                }}
              >
                Back
              </button>
              <button
                className="primary-button danger-button"
                disabled={
                  busyId ===
                  cancelTarget.id
                }
                onClick={
                  submitCancel
                }
              >
                Confirm Cancellation
              </button>
            </div>
          </div>
        </div>
      )}
      {rescheduleTarget && (
        <div className="rd-modal-layer">
          <div className="rd-modal">
            <div className="rd-modal-header">
              <div>
                <span>
                  {rescheduleTarget.claiming_schedule_id ? "CHANGE PICKUP SCHEDULE" : "ASSIGN PICKUP SCHEDULE"}
                </span>
                <h2>
                  {rescheduleTarget.request_id}
                </h2>
              </div>
              <button
                className="rd-modal-close"
                onClick={() =>
                  setRescheduleTarget(
                    null,
                  )
                }
              >
                ×
              </button>
            </div>
            <p>Choose one of the claiming dates and periods created by Registrar Staff. One available place will be reserved for this request.</p>
            <div className="modal-form-grid">
              <label className="rd-schedule-choice-label">
                <span>Student pickup date and period</span>
                <select value={rescheduleScheduleId} onChange={(event) => { setRescheduleScheduleId(event.target.value); clearFeedback(); }}>
                  <option value="">{schedules.some((schedule) => {
                    const date = String(schedule.claimDate || "");
                    return date >= today() && date <= claimingScheduleWindow().end && (Number(schedule.availableSlot ?? schedule.availableSlots ?? schedule.slotCapacity ?? 0) > 0 || schedule.id === rescheduleTarget.claiming_schedule_id);
                  }) ? "Choose a schedule" : "No available schedules in the current date window"}</option>
                  {schedules
                    .filter((schedule) => {
                      const date = String(schedule.claimDate || "");
                      const windowEnd = claimingScheduleWindow().end;
                      return date >= today() && date <= windowEnd && (Number(schedule.availableSlot ?? schedule.availableSlots ?? schedule.slotCapacity ?? 0) > 0 || schedule.id === rescheduleTarget.claiming_schedule_id);
                    })
                    .map((schedule) => (
                      <option key={schedule.id} value={schedule.id}>
                        {claimDateText(schedule.claimDate)} · {schedule.period || schedule.timeSlot} · {Number(schedule.availableSlot ?? schedule.availableSlots ?? schedule.slotCapacity ?? 0)} available
                      </option>
                    ))}
                </select>
              </label>
            </div>
            {error && <div className="rd-alert error rd-modal-inline-error" role="alert">{error}</div>}
            <div className="rd-modal-actions">
              <button
                className="secondary-button"
                onClick={() =>
                  setRescheduleTarget(
                    null,
                  )
                }
              >
                Back
              </button>
              <button
                className="primary-button"
                disabled={
                  busyId ===
                  rescheduleTarget.id
                }
                onClick={
                  submitReschedule
                }
              >
                  Save Pickup Schedule
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
