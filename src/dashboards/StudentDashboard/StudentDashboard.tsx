import { StudentLanguageContext, studentText, readStudentLanguage, saveStudentLanguage, studentLocale, useStudentTranslation, type StudentLanguage } from "./studentLanguage";
import { studentNotificationCopy } from "./studentNotificationCopy";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from "firebase/firestore";

import { auth, db } from "../../../firebase";

import CampuServeLogo from "../../components/CampuServeLogo";
import ItemStocks from "../../pages/student/ItemStocks";
import ItemReservation from "../../pages/student/ItemReservation";
import DocumentRequestWizard from "../../pages/student/DocumentRequestWizard";
import DocumentRequestList from "../../pages/student/DocumentRequestList";
import ClaimStubPage from "../../pages/student/ClaimStubPage";
import QueuePage from "../../pages/student/QueuePage";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueue } from "../../hooks/useQueue";
import { QUEUE_OFFICES, type QueueOffice } from "../../constants/queue";
import HelpCenter from "../../pages/student/HelpCenter";
import ContactSupport from "../../pages/student/ContactSupport";
import MessagesPanel from "../../components/messaging/MessagesPanel";
import DigitalReceipt, {
  type ReceiptData,
} from "../../components/receipt/DigitalReceipt";
import { useStudentUnreadMessages } from "../../components/messaging/useUnreadMessages";


import { useNotifications } from "../../hooks/useNotifications";
import {
  markAllNotificationsRead,
  markNotificationRead,
  studentAudience,
  ALL_STUDENTS_AUDIENCE,
  type AppNotification,
  API_BASE,
} from "../../services/notifications";

import OwlOfficer from "../../components/owl/OwlOfficer";

import {
  subscribeToGroupInvites,
  type GroupInvite,
} from "../../services/groupRequests";

import {
  cancelDocumentRequest,
  canStudentCancelDocumentRequest,
  subscribeToDocumentRequestDetails,
} from "../../services/documentRequests";

import {
  dayGroup,
  formatClaimDate,
  formatClaimTime,
  normalizeStatus,
  timeAgo,
  toDate,
} from "../../utils/format";

import "../../theme/studentFonts.css";
import "../../theme/studentTextSize.css";
import {
  MIN_STUDENT_TEXT_SIZE,
  readStudentTextSize,
  saveStudentTextSize,
  scaledStudentFont,
  studentTextSizeStyle,
} from "../../theme/studentTextSize";
import "./StudentDashboard.css";
import "./StudentDashboardTheme.css";
import AccountSettings from "../../pages/student/AccountSettings";
import { useApplyDarkMode } from "../../theme/darkMode";
import MyProfile from "../../pages/student/MyProfile";
import StudentGuide from "../../components/guide/StudentGuide";
import UserGuidePage from "../../components/guide/UserGuidePage";
import type { GuideStep } from "../../components/guide/guideSteps";
import { DASHBOARD_TOUR } from "../../components/guide/guideSteps";
import { canPickUpDocument } from "../../utils/documentPickup";

type StudentDashboardProps = {
  account: {
    name?: string;
    email?: string;
    student_id?: string;
    firebaseUid?: string;
    /** Set once the student answered "Want a quick tour?". */
    guide_prompt_seen_at?: unknown;
    province?: string;
    municipality?: string;
    barangay?: string;
    campus?: string;
    college?: string;
    program?: string;
    yearLevel?: string;
    section?: string;
    semester?: string;
    contactNumber?: string;
    status?: string;
  };
  introActive: boolean;
};

type DashboardPage =
  | "dashboard"
  | "request"
  | "requests"
  | "itemReservation"
  | "claimStub"
  | "queue"
  | "transactions"
  | "notifications"
  | "messages"
  | "help"
  | "guide"
  | "contact"
  | "profile"
  | "settings";
export type StudentTransaction = {
  key: string;
  id: string;
  kind: "DOCUMENT" | "ITEM";
  title: string;
  status: string;
  payment_status: string;
  date: string;
  time: string;
  claimCode: string;
  createdAt: unknown;
  details: Record<string, any>;
};

const ACTIVE_STATUSES = [
  "PENDING",
  "PAID", // item reservations ready to claim
  "APPROVED",
  "PROCESSING",
  "READY_FOR_PICKUP",
  "RESCHEDULED",
];

const PAGE_TITLES: Record<DashboardPage, string> = {
  dashboard: "Dashboard",
  request: "Document Request",
  requests: "Document requests",
  itemReservation: "Item Reservation",
  claimStub: "Claim & release",
  queue: "Queue",
  transactions: "Transaction history",
  notifications: "Notifications",
  messages: "Messages",
  help: "FAQs",
  guide: "User Guide",
  contact: "Contact support",
  profile: "My profile",
  settings: "Account settings",
};

/** How long a cancelled or declined request or reservation stays in Live tracking. */
const CANCELLED_TRACKING_MS = 24 * 60 * 60 * 1000;

/* Item reservations: Pending (pay within 24 hours) → Paid → Claimed. */
const TRACKING_STEPS = [
  "PENDING",
  "PAID",
  "CLAIMED",
];

export default function StudentDashboard({
  account,
  introActive,
}: StudentDashboardProps) {
  const studentId =
    account.student_id ||
    account.email?.split("@")[0].replace("dummytest", "") ||
    "";

  const studentName = account.name || account.email || "Student";

  /*
   * Smart queue: the office QR code opens /student/queue?checkin=REGISTRAR,
   * which App.tsx forwards here as router state. Open the Queue page and
   * let it check the student in once.
   */
  const location = useLocation();
  const navigate = useNavigate();
  const routeState = location.state as { queueCheckIn?: string; queueKey?: string; openQueue?: boolean } | null;
  const queueCheckIn = (() => {
    const office = routeState?.queueCheckIn;
    return office && office in QUEUE_OFFICES ? (office as QueueOffice) : null;
  })();
  const openQueue = Boolean(queueCheckIn || routeState?.openQueue);
  const [checkInOffice, setCheckInOffice] = useState<QueueOffice | null>(queueCheckIn);
  const [checkInKey, setCheckInKey] = useState(routeState?.queueKey || "");
  const [activePage, setActivePage] =
    useState<DashboardPage>(openQueue ? "claimStub" : "dashboard");

  useEffect(() => {
    if (queueCheckIn) {
      setCheckInOffice(queueCheckIn);
      setCheckInKey(routeState?.queueKey || "");
    }
    if (openQueue) setActivePage("claimStub");
    if (routeState?.openQueue) navigate("/student", { replace: true, state: null });
  }, [queueCheckIn, openQueue, routeState?.openQueue, routeState?.queueKey, navigate]);

  const handleCheckInHandled = useCallback(() => {
    setCheckInOffice(null);
    // Clear the router state so a reload doesn't check in again.
    navigate("/student", { replace: true, state: null });
  }, [navigate]);

  const myQueue = useQueue("REGISTRAR", studentId);

  const [language, setStudentLanguage] = useState(readStudentLanguage);
  const [textSize, setTextSize] = useState(readStudentTextSize);

  function changeTextSize(next: number) {
    setTextSize(next);
    saveStudentTextSize(next);
  }
  const t = (english: string) => studentText(language, english);

  function changeStudentLanguage(next: StudentLanguage) {
    setStudentLanguage(next);
    saveStudentLanguage(next);
  }
  const [selectedDraftRequestId, setSelectedDraftRequestId] =
    useState<string | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);

  // Laptop "full view": hides the sidebar so pages use the whole width.
  // Remembered on this device.
  const [fullView, setFullView] = useState(() => {
    try {
      return localStorage.getItem("campuserve-full-view") === "1";
    } catch {
      return false;
    }
  });

  function toggleFullView() {
    setFullView((value) => {
      try {
        localStorage.setItem("campuserve-full-view", value ? "0" : "1");
      } catch {
        // Storage unavailable: the choice lasts until the page reloads.
      }
      return !value;
    });
  }
  const [stocksOpen, setStocksOpen] = useState(false);

  const [documentTransactions, setDocumentTransactions] =
    useState<StudentTransaction[]>([]);

  const [itemTransactions, setItemTransactions] =
    useState<StudentTransaction[]>([]);

  const [documentsLoading, setDocumentsLoading] =
    useState(Boolean(studentId));

  const [itemsLoading, setItemsLoading] =
    useState(Boolean(studentId));

  const [selectedTransaction, setSelectedTransaction] =
    useState<StudentTransaction | null>(null);

  /* =========================================
     DOCUMENT REQUESTS
  ========================================= */

  useEffect(() => {
    if (!studentId) {
      setDocumentTransactions([]);
      setDocumentsLoading(false);
      return;
    }

    setDocumentsLoading(true);

    const requestsQuery = query(
      collection(db, "document_requests"),
      where("student_id", "==", studentId)
    );

    return onSnapshot(
      requestsQuery,
      (snapshot) => {
        setDocumentTransactions(
          snapshot.docs.map((document) => {
            const data = document.data();
            const claimCode = canPickUpDocument(data, studentId) ? String(data.claim_code || "") : "";

            return {
              key: `DOCUMENT-${document.id}`,
              id: String(data.request_id || document.id),
              kind: "DOCUMENT",
              title: String(data.purpose || "Document Request"),
              // Not claimed within 14 days: the Registrar shredded it.
              status: data.auto_shredded ? "SHREDDED" : String(data.status || "PENDING"),
              payment_status: String(data.payment_status || ""),

              claimCode,
              date: String(data.requested_date || ""),
              time: String(data.requested_time || ""),
              createdAt: data.created_at,

              details: { ...data, claim_code: claimCode || null },
            };
          })
        );

        setDocumentsLoading(false);
      },
      (error) => {
        console.warn("Could not load document transactions:", error);
        setDocumentTransactions([]);
        setDocumentsLoading(false);
      }
    );
  }, [studentId]);

  /* =========================================
     ITEM RESERVATIONS
  ========================================= */

  useEffect(() => {
    if (!studentId) {
      setItemTransactions([]);
      setItemsLoading(false);
      return;
    }

    setItemsLoading(true);

    const reservationsQuery = query(
      collection(db, "itemReservations"),
      where("studentId", "==", studentId)
    );

    return onSnapshot(
      reservationsQuery,
      (snapshot) => {
        setItemTransactions(
          snapshot.docs.map((document) => {
            const data = document.data();

            return {
              key: `ITEM-${document.id}`,
              id: String(data.reservationId || document.id),
              kind: "ITEM",

              title:
                Array.isArray(data.items) && data.items.length > 0
                  ? data.items
                    .map((item: any) => item.itemName)
                    .join(", ")
                  : "Item Reservation",

              status: String(data.status || "PENDING"),
              payment_status: String(data.payment_status || ""),
              claimCode: String(data.claimStubId || ""),
              date: String(data.pickupDate || ""),
              time: String(data.pickupTime || ""),
              createdAt: data.createdAt,

              details: data,
            };
          })
        );

        setItemsLoading(false);
      },
      (error) => {
        console.warn("Could not load item transactions:", error);
        setItemTransactions([]);
        setItemsLoading(false);
      }
    );
  }, [studentId]);

  /* =========================================
     COMBINED TRANSACTIONS
  ========================================= */

  // Document requests are titled by the documents requested (not the purpose),
  // everywhere on the dashboard: live tracking, history and details.
  const [documentNames, setDocumentNames] = useState<Record<string, string>>({});
  const documentRequestIds = documentTransactions
    .map((transaction) => transaction.id)
    .join("|");

  useEffect(() => {
    if (!documentRequestIds) return;

    const unsubscribers = documentRequestIds.split("|").map((requestId) =>
      subscribeToDocumentRequestDetails(requestId, (details) => {
        const names = details
          .map((detail) => {
            const type = String(detail.document_type || "");
            return type === "Others"
              ? String(detail.custom_document_name || "Other document")
              : type;
          })
          .filter(Boolean)
          .join(", ");

        setDocumentNames((previous) => ({ ...previous, [requestId]: names }));
      })
    );

    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [documentRequestIds]);

  const transactions = useMemo(
    () =>
      [
        ...documentTransactions.map((transaction) =>
          documentNames[transaction.id]
            ? { ...transaction, title: documentNames[transaction.id] }
            : transaction
        ),
        ...itemTransactions,
      ].sort(
        (a, b) => getTime(b.createdAt) - getTime(a.createdAt)
      ),
    [documentTransactions, itemTransactions, documentNames]
  );

  /* A "new" student has no requests or reservations yet; everyone else
     gets the "Welcome back!" message. */
  const isNewStudent =
    !documentsLoading && !itemsLoading && transactions.length === 0;

  /* The open details modal follows live updates (e.g. right after a cancel). */
  const liveSelectedTransaction = selectedTransaction
    ? transactions.find(
        (transaction) => transaction.key === selectedTransaction.key
      ) ?? selectedTransaction
    : null;

  const transactionsLoading =
    documentsLoading || itemsLoading;

  /* =========================================
     DIGITAL RECEIPTS
     Opens by itself the first time the student sees a payment the
     Cashier confirmed in the last 7 days; can be reopened from the
     transaction details.
  ========================================= */

  const [receiptTransaction, setReceiptTransaction] =
    useState<StudentTransaction | null>(null);

  const receiptSeenKey = `campuserve-receipts-seen-${studentId}`;

  useEffect(() => {
    if (introActive || !studentId || transactionsLoading || receiptTransaction) return;

    let seen: string[] = [];

    try {
      seen = JSON.parse(localStorage.getItem(receiptSeenKey) || "[]");
    } catch {
      seen = [];
    }

    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

    const fresh = transactions
      .filter(
        (transaction) =>
          isPaidTransaction(transaction) &&
          !seen.includes(transaction.key) &&
          // Dismissed on any device → saved on the record itself.
          !transaction.details?.receipt_seen_at &&
          !transaction.details?.receiptSeenAt &&
          getTime(transaction.details?.payment_confirmed_at) > weekAgo
      )
      .sort(
        (a, b) =>
          getTime(b.details?.payment_confirmed_at) -
          getTime(a.details?.payment_confirmed_at)
      );

    if (fresh.length > 0) setReceiptTransaction(fresh[0]);
  }, [introActive, studentId, transactions, transactionsLoading, receiptTransaction, receiptSeenKey]);

  function closeReceipt() {
    if (receiptTransaction) {
      // Remember "seen" on the request/reservation in Firestore, so the
      // receipt doesn't pop up again on the student's other devices.
      // (It can still be opened from the transaction details.)
      const docId = receiptTransaction.key.slice(
        receiptTransaction.key.indexOf("-") + 1
      );
      const isDocument = receiptTransaction.kind === "DOCUMENT";

      if (docId && !receiptTransaction.details?.receipt_seen_at && !receiptTransaction.details?.receiptSeenAt) {
        updateDoc(
          doc(db, isDocument ? "document_requests" : "itemReservations", docId),
          isDocument
            ? { receipt_seen_at: serverTimestamp() }
            : { receiptSeenAt: serverTimestamp() }
        ).catch(async (error) => {
          // The browser may not be allowed to write to the record, so let
          // the server save it (it checks the record is this student's).
          try {
            const token = await auth.currentUser?.getIdToken();

            if (!token) throw error;

            const response = await fetch(`${API_BASE}/api/mark-receipt-seen`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                kind: isDocument ? "DOCUMENT" : "ITEM",
                id: docId,
              }),
            });

            if (!response.ok) throw new Error(`HTTP ${response.status}`);
          } catch (fallbackError) {
            console.error("Could not save receipt as seen:", fallbackError);
          }
        });
      }

      try {
        const seen: string[] = JSON.parse(
          localStorage.getItem(receiptSeenKey) || "[]"
        );

        if (!seen.includes(receiptTransaction.key)) {
          localStorage.setItem(
            receiptSeenKey,
            JSON.stringify([...seen, receiptTransaction.key].slice(-200))
          );
        }
      } catch {
        // Storage unavailable: the receipt may show again next visit.
      }
    }

    setReceiptTransaction(null);
  }

  const activeTransactions = useMemo(
    () =>
      transactions.filter((transaction) =>
        ACTIVE_STATUSES.includes(
          normalizeStatus(transaction.status)
        )
      ),
    [transactions]
  );

  /* =========================================
     LIVE TRACKING TRANSACTIONS
  ========================================= */

  // Re-checked every minute so a cancelled request drops off on time.
  const [trackingNow, setTrackingNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setTrackingNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const trackingTransactions = useMemo(
    () =>
      transactions.filter((transaction) => {
        const status = normalizeStatus(transaction.status);

        if (!status) return false;

        // Received by the student: no longer tracked.
        if (status === "CLAIMED" || status === "COMPLETED") return false;

        // Cancelled, declined or expired requests and reservations stay
        // visible for 24 hours only.
        if (
          status === "CANCELLED" ||
          status === "CANCELED" ||
          status === "SHREDDED" ||
          status === "DECLINED" ||
          status === "EXPIRED"
        ) {
          const details = transaction.details ?? {};
          const endedAt = getTime(
            details.cancelled_at ?? // document requests
              details.declined_at ??
              details.cancelledAt ?? // item reservations
              details.expiredAt ?? // item reservations, unpaid 24 hours
              details.updated_at ??
              details.updatedAt
          );

          return (
            endedAt > 0 &&
            trackingNow - endedAt < CANCELLED_TRACKING_MS
          );
        }

        return true;
      }),
    [transactions, trackingNow]
  );
  // Separate live tracking transactions by type
  const documentTrackingTransactions = useMemo(
    () =>
      trackingTransactions.filter(
        (transaction) => transaction.kind === "DOCUMENT"
      ),
    [trackingTransactions]
  );

  /* paid item reservations (ready to claim at the General Office), shown
     as tickets on Claim & release; APPROVED is the older name */
  const readyItemReservations = useMemo(
    () =>
      itemTransactions.filter((transaction) =>
        ["PAID", "APPROVED", "READY_FOR_PICKUP", "READY"].includes(
          normalizeStatus(transaction.status)
        )
      ),
    [itemTransactions]
  );

  const itemTrackingTransactions = useMemo(
    () =>
      trackingTransactions.filter(
        (transaction) => transaction.kind === "ITEM"
      ),
    [trackingTransactions]
  );
  /* =========================================
     UPCOMING TRANSACTIONS
  ========================================= */

  const upcomingTransactions = useMemo(
    () =>
      [...activeTransactions]
        .filter((transaction) => Boolean(transaction.date))
        .sort((a, b) =>
          `${a.date} ${a.time}`.localeCompare(
            `${b.date} ${b.time}`
          )
        )
        .slice(0, 3),
    [activeTransactions]
  );

  /* =========================================
     NOTIFICATIONS
  ========================================= */

  const notificationAudience = studentId
    ? [
      studentAudience(studentId),
      ALL_STUDENTS_AUDIENCE,
    ]
    : null;

  const {
    items: notifications,
    unread: unreadNotifications,
    loading: notificationsLoading,
  } = useNotifications(notificationAudience, studentId);

  /* const recentNotifications = useMemo(
    () =>
      [...notifications]
        .sort(
          (a, b) =>
            getTime(b.createdAt) - getTime(a.createdAt)
        )
        .slice(0, 4),
    [notifications]
  ); */

  /* =========================================
     GROUP REQUESTS
  ========================================= */

  const [groupInvites, setGroupInvites] =
    useState<GroupInvite[]>([]);

  useEffect(() => {
    if (!studentId) {
      setGroupInvites([]);
      return;
    }

    return subscribeToGroupInvites(
      studentId,
      setGroupInvites
    );
  }, [studentId]);

  /* =========================================
     MESSAGES
  ========================================= */

  const unreadMessages = useStudentUnreadMessages(studentId);

  const pendingInvites = useMemo(
    () =>
      groupInvites.filter(
        (invite) => invite.status === "PENDING"
      ),
    [groupInvites]
  );

  /* =========================================
     NOTIFICATION CLICK
  ========================================= */

  /* Tapping a notification opens what it is about:
     - a message      → Messages, on that office's conversation
     - a group invite → Messages, on Group Requests
     - a request / reservation → its details (or the list if not found)
     - low stock      → Item Reservation */
  function openNotificationTarget(notification: AppNotification) {
    const title = String(notification.title || "");

    if (title.startsWith("Message from")) {
      const office = title.includes("General Office")
        ? "general_office"
        : "registrar";
      setOpenMessagesOffice(office);
      go("messages");
      return;
    }

    if (notification.type === "GROUP_REQUEST") {
      go("messages", { groupInvites: true });
      return;
    }

    if (notification.type === "STOCK") {
      go("itemReservation");
      return;
    }

    if (notification.relatedId) {
      const match = transactions.find(
        (transaction) =>
          transaction.id === notification.relatedId ||
          transaction.key.endsWith(`-${notification.relatedId}`)
      );

      if (match) {
        // A group request still being set up continues in the wizard.
        if (normalizeStatus(match.status) === "DRAFT") {
          setSelectedDraftRequestId(match.id);
          go("request");
          return;
        }

        setSelectedTransaction(match);
        return;
      }

      go("transactions");
    }
  }

  async function handleNotificationClick(
    notification: AppNotification
  ) {
    openNotificationTarget(notification);

    if (
      !studentId ||
      notification.readBy.includes(studentId)
    ) {
      return;
    }

    try {
      await markNotificationRead(
        notification.id,
        studentId
      );
    } catch (error) {
      console.warn(
        "Could not mark notification as read:",
        error
      );
    }
  }

  /* =========================================
     NAVIGATION
  ========================================= */

  // Set by the dashboard invitation banner so Messages opens on Group Requests.
  const [openGroupInvites, setOpenGroupInvites] = useState(false);
  // Set by a "Message from …" notification so Messages opens that office.
  const [openMessagesOffice, setOpenMessagesOffice] =
    useState<"registrar" | "general_office" | null>(null);

  /* =========================================
     USER GUIDE
     New students are asked once (on any device) whether they want a
     walkthrough. The User Guide page can start it again, or a short
     guide for one task, at any time.
  ========================================= */

  const [guideSteps, setGuideSteps] = useState<GuideStep[] | null>(null);
  const guideAskKey = `campuserve-guide-asked-${studentId}`;
  const guidePromptSeen = Boolean(account.guide_prompt_seen_at);
  const [askGuide, setAskGuide] = useState(false);

  useEffect(() => {
    if (introActive || !studentId || guidePromptSeen) return;

    try {
      if (localStorage.getItem(guideAskKey)) return;
    } catch {
      // storage unavailable: rely on the saved account flag only
    }

    const timer = window.setTimeout(() => setAskGuide(true), 900);
    return () => window.clearTimeout(timer);
  }, [guideAskKey, guidePromptSeen, introActive, studentId]);

  /** Remember the answer on this device and on the account (all devices). */
  function rememberGuideAnswer(answer: "TOUR" | "LATER") {
    setAskGuide(false);

    try {
      localStorage.setItem(guideAskKey, answer);
    } catch {
      // ignore
    }

    (async () => {
      const byUid = account.firebaseUid
        ? await getDocs(
            query(collection(db, "accounts"), where("firebaseUid", "==", account.firebaseUid))
          )
        : null;
      const snapshot =
        byUid && !byUid.empty
          ? byUid
          : await getDocs(
              query(collection(db, "accounts"), where("student_id", "==", studentId))
            );

      const accountDoc = snapshot.docs[0];
      if (!accountDoc) return;

      await updateDoc(doc(db, "accounts", accountDoc.id), {
        guide_prompt_seen_at: serverTimestamp(),
        guide_prompt_answer: answer,
      });
    })().catch((error) => console.warn("Could not save the guide answer:", error));
  }

  function go(page: DashboardPage, options?: { groupInvites?: boolean }) {
    setOpenGroupInvites(Boolean(options?.groupInvites));
    if (page !== "request") setSelectedDraftRequestId(null);
    if (page !== "messages") setOpenMessagesOffice(null);
    setMenuOpen(false);
    setActivePage(page);

    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  }

  /* =========================================
     LAYOUT
     Every page shares the same sidebar + top bar.
     All styles live in StudentDashboardTheme.css and are
     scoped under `.sdx`, so nothing leaks to other dashboards.
  ========================================= */

  useStudentBodyClass();
  useApplyDarkMode();

  // Reset inherited scroll on entry and before the intro reveals the dashboard.
  useLayoutEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [introActive]);

  const pageTitle = PAGE_TITLES[activePage];

  useEffect(() => {
    if (!menuOpen) return;

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }

    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  return (
    <StudentLanguageContext.Provider value={language}>
    <div
      lang={language}
      data-student-text-enlarged={textSize > MIN_STUDENT_TEXT_SIZE || undefined}
      style={studentTextSizeStyle(textSize)}
      className={`sdx ${menuOpen ? "sdx--menu-open" : ""} ${fullView ? "sdx--full" : ""} ${activePage === "messages" ? "sdx--messages" : ""}`}
    >
      <StudentSidebar
        activePage={activePage}
        open={menuOpen}
        pendingInvites={pendingInvites.length}
        unreadNotifications={unreadNotifications}
        unreadMessages={unreadMessages}
        onNavigate={go}
      />

      {menuOpen && (
        <button
          type="button"
          className="sdx-backdrop"
          aria-label={t("Close navigation menu")}
          onClick={() => setMenuOpen(false)}
        />
      )}

      <div className="sdx-app">
        <StudentTopbar
          title={t(pageTitle)}
          studentName={studentName}
          unreadNotifications={unreadNotifications}
          unreadMessages={unreadMessages}
          fullView={fullView}
          onToggleFullView={toggleFullView}
          menuOpen={menuOpen}
          onToggleMenu={() => setMenuOpen(!menuOpen)}
          onNavigate={go}
        />

        <main className="sdx-content">
          {activePage === "dashboard" ? (
            <div className="sdx-overview sdx-page-in">
              {/* GROUP REQUEST INVITATIONS */}

              {pendingInvites.length > 0 && (
                <button
                  className="sdx-invite"
                  type="button"
                  onClick={() => go("messages", { groupInvites: true })}
                >
                  <span className="sdx-invite__mark">
                    <Icon name="users" size={26} />
                  </span>

                  <span className="sdx-invite__body">
                    <span className="sdx-tag">{t("GROUP DOCUMENT REQUEST")}</span>
                    <strong>
                      {language === "fil"
                        ? `May ${pendingInvites.length} kang imbitasyong naghihintay ng tugon`
                        : `You have ${pendingInvites.length} invitation${pendingInvites.length === 1 ? "" : "s"} waiting`}
                    </strong>
                    <small>{t("Classmates added you to a group request. Review and respond to continue.")}</small>
                  </span>

                  <span className="sdx-invite__cta">{t("Review")} <span aria-hidden="true">↗</span>
                  </span>
                </button>
              )}

              {/* SMART QUEUE: the student's place in line */}

              {myQueue.inLine && myQueue.ticket && (
                <button
                  className="sdx-invite sdx-queue-alert"
                  type="button"
                  onClick={() => go("queue")}
                >
                  <span className="sdx-invite__mark sdx-queue-alert__number">
                    {myQueue.ticket.queue_number}
                  </span>

                  <span className="sdx-invite__body">
                    <span className="sdx-tag">{t("YOU'RE IN LINE · REGISTRAR")}</span>
                    <strong>
                      {myQueue.ticket.status === "CALLED"
                        ? t("It's your turn!")
                        : myQueue.ticket.status === "SERVING"
                          ? t("You're at the window")
                          : myQueue.ahead === 0
                            ? t("You're next!")
                            : myQueue.ahead === null
                              ? t("You're in line")
                              : studentText(language, myQueue.ahead === 1 ? "{count} person ahead of you" : "{count} people ahead of you", { count: myQueue.ahead })}
                    </strong>
                    <small>
                      {studentText(language, "Now serving: {number}", { number: myQueue.office?.now_serving || "—" })}
                    </small>
                  </span>

                  <span className="sdx-invite__cta">{t("View line")} <span aria-hidden="true">↗</span>
                  </span>
                </button>
              )}

              {/* LIVE TRACKING */}

              <div className="sdx-track-wrap">
              <div className="sdx-track-top">
                <div className="sdx-welcome">
                  {isNewStudent ? (
                    <>
                      <h2>{t("We're glad you're here!")}</h2>
                      <p>{t("Explore a more convenient way to manage your campus needs, track your requests, and stay connected with university services.")}</p>
                    </>
                  ) : (
                    <>
                      <h2>{t("Welcome back!")}</h2>
                      <p>{t("We're here to make your campus experience easier, smoother, and more convenient every step of the way.")}</p>
                    </>
                  )}
                </div>

                <OwlOfficer />
              </div>

              <section
                data-tour="tracking"
                className="sdx-track sdx-track--compact"
                aria-labelledby="sdx-track-title"
              >
                <div className="sdx-track__head">
                  <div className="sdx-track__eyebrow">
                    <span
                      className="sdx-track__live"
                      aria-hidden="true"
                    />
                    <h2 id="sdx-track-title">{t("Live tracking")}</h2>
                  </div>
                </div>

                <TrackingCarousel
                  loading={transactionsLoading}
                  documentTransactions={documentTrackingTransactions}
                  itemTransactions={itemTrackingTransactions}
                  onSelect={setSelectedTransaction}
                />
              </section>
              </div>

              {/* STUDENT SERVICES */}

              <section className="sdx-section" aria-labelledby="sdx-services-title">
                <div className="sdx-heading">
                  <span className="sdx-tag">{t("Student services")}</span>
                  <h2 id="sdx-services-title">{t("Your campus experience starts here.")}</h2>
                </div>

                <div className="sdx-services" data-tour="services">
                  <ServiceCard
                    tone="blue"
                    art="document"
                    eyebrow={t("Registrar")}
                    title={t("Document Request")}
                    text={t("Request certificates, records, and other school documents.")}
                    action={t("Start request")}
                    onClick={() => go("request")}
                  />

                  <ServiceCard
                    tone="green"
                    art="bag"
                    eyebrow={t("Campus items")}
                    title={t("Item Reservation")}
                    text={t("Browse university uniforms, PE gear, and ID laces.")}
                    action={t("Browse items")}
                    onClick={() => go("itemReservation")}
                  />

                  <ServiceCard
                    tone="sun"
                    art="ticket"
                    eyebrow={t("Pick-up")}
                    title={t("Claim and Release")}
                    text={t("Open your claim stub to see when and where to pick up.")}
                    action={t("Open claim stub")}
                    onClick={() => go("claimStub")}
                  />
                </div>
              </section>

              {/* BOTTOM PANELS */}

              <div className="sdx-bottom">
                <section className="sdx-panel sdx-compact">
                  <span className="sdx-tag">{t("READY FOR YOU")}</span>
                  <h3>{t("Upcoming pick-up")}</h3>
                  <p className="sdx-panel-note">{t("Claiming dates are set by the Registrar.")}</p>

                  {transactionsLoading ? (
                    <DashboardLoading />
                  ) : upcomingTransactions.length === 0 ? (
                    <EmptyWidget
                      icon="calendar"
                      title={t("Nothing scheduled yet")}
                      text={t("Approved requests with a claiming date will appear here.")}
                    />
                  ) : (
                    <div className="sdx-events">
                      {upcomingTransactions.map((transaction) => (
                        <button
                          className="sdx-event"
                          type="button"
                          key={transaction.key}
                          onClick={() =>
                            setSelectedTransaction(transaction)
                          }
                        >
                          <span className="sdx-date-box">
                            <strong>
                              {getDayNumber(transaction.date)}
                            </strong>
                            <small>
                              {getMonthName(transaction.date, language).toLocaleUpperCase(language)}
                            </small>
                          </span>

                          <span className="sdx-event__copy">
                            <strong>{transaction.title}</strong>
                            <small>
                              {formatClaimTime(transaction.time)} ·{" "}
                              {t(getKindLabel(transaction.kind))}
                            </small>
                          </span>

                          <StatusBadge
                            status={normalizeStatus(transaction.status)}
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                <section className="sdx-panel sdx-compact">
                  <span className="sdx-tag">{t("RECENT ACTIVITY")}</span>
                  <h3>{t("Latest transactions")}</h3>

                  {transactionsLoading ? (
                    <DashboardLoading />
                  ) : transactions.length === 0 ? (
                    <EmptyWidget
                      icon="clock"
                      title={t("No transactions yet")}
                      text={t("Your requests and reservations will appear here.")}
                    />
                  ) : (
                    <div className="sdx-activity">
                      {transactions.slice(0, 4).map((transaction) => (
                        <TransactionRow
                          key={transaction.key}
                          transaction={transaction}
                          onSelect={setSelectedTransaction}
                          compact
                        />
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          ) : (
            <div className="sdx-subpage sdx-page-in" key={activePage}>
              {activePage === "request" && (
                <DocumentRequestWizard
                  studentId={studentId}
                  studentName={studentName}
                  draftRequestId={selectedDraftRequestId}
                  onBackToDashboard={() => go("dashboard")}
                />
              )}

              {activePage === "requests" && (
                <DocumentRequestList
                  studentId={studentId}
                  embedded
                  onViewDetails={(requestId) => {
                    const match = documentTransactions.find(
                      (transaction) => transaction.id === requestId
                    );
                    if (match) setSelectedTransaction(match);
                  }}
                />
              )}

              {activePage === "itemReservation" && (
                <ItemReservation
                  studentId={studentId}
                  account={account}
                  onBack={() => go("dashboard")}
                />
              )}

              {activePage === "claimStub" && (
                // Claim & Release holds the Registrar queue too: a document's stub
                // opens with Scan QR code, or the student's number once in line.
                <ClaimStubPage
                  studentId={studentId}
                  readyItems={readyItemReservations}
                  onBack={() => go("dashboard")}
                  queueActive={myQueue.inLine || checkInOffice !== null}
                  renderQueue={(requestId) => (
                    <QueuePage
                      compact
                      requestId={requestId}
                      studentId={studentId}
                      studentName={studentName}
                      checkInOffice={checkInOffice}
                      checkInKey={checkInKey}
                      onCheckInHandled={handleCheckInHandled}
                    />
                  )}
                />
              )}

              {activePage === "queue" && (
                // Live tracking only. Scan QR code and leaving the line are
                // on a document's claim stub in Claim & Release.
                <QueuePage
                  trackOnly
                  studentId={studentId}
                  studentName={studentName}
                  checkInOffice={null}
                  checkInKey=""
                  onCheckInHandled={handleCheckInHandled}
                  onOpenClaimStub={() => go("claimStub")}
                />
              )}

              {activePage === "transactions" && (
                <TransactionHistory
                  transactions={transactions}
                  loading={transactionsLoading}
                  onSelect={setSelectedTransaction}
                />
              )}

              {activePage === "notifications" && (
                <NotificationPage
                  notifications={notifications}
                  loading={notificationsLoading}
                  studentId={studentId}
                  onNotificationClick={handleNotificationClick}
                  onReadAll={() =>
                    markAllNotificationsRead(notifications, studentId).catch(
                      (error) =>
                        console.warn("Could not mark all as read:", error)
                    )
                  }
                />
              )}

              {activePage === "messages" && (
                <MessagesPanel
                  mode="student"
                  studentId={studentId}
                  studentName={studentName}
                  openGroupInvites={openGroupInvites}
                  openOffice={openMessagesOffice}
                  key={`msx-${openMessagesOffice || ""}-${openGroupInvites ? "g" : ""}`}
                  onContinueDraft={(requestId) => {
                    setSelectedDraftRequestId(requestId);
                    go("request");
                  }}
                />
              )}

              {activePage === "guide" && (
                <UserGuidePage onStart={(topic) => setGuideSteps(topic.steps)} />
              )}

              {activePage === "help" && <HelpCenter />}

              {activePage === "contact" && <ContactSupport />}

              {activePage === "profile" && (
                <MyProfile
                  account={account}
                  stats={{
                    documents: documentTransactions.length,
                    items: itemTransactions.length,
                    readyToClaim: transactions.filter((transaction) =>
                      ["READY_FOR_PICKUP", "READY"].includes(
                        normalizeStatus(transaction.status)
                      )
                    ).length,
                  }}
                  onNavigate={(page) => go(page)}
                />
              )}

              {activePage === "settings" && (
                <AccountSettings
                  studentLanguage={language}
                  onStudentLanguageChange={changeStudentLanguage}
                  textSize={textSize}
                  onTextSizeChange={changeTextSize}
                />
              )}
            </div>
          )}
        </main>
      </div>

      {/* STOCK MODAL */}

      {stocksOpen && (
        <div
          className="sdx-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setStocksOpen(false);
            }
          }}
        >
          <div
            className="sdx-modal"
            role="dialog"
            aria-modal="true"
          >
            <div className="sdx-modal__header">
              <div>
                <span className="sdx-tag">{t("LIVE INVENTORY")}</span>
                <h2>{t("Item Stocks")}</h2>
              </div>

              <button
                type="button"
                className="sdx-modal__close"
                onClick={() => setStocksOpen(false)}
                aria-label={t("Close inventory")}
              >
                ×
              </button>
            </div>

            <ItemStocks />
          </div>
        </div>
      )}

      {liveSelectedTransaction && (
        <TransactionDetailsModal
          key={liveSelectedTransaction.key}
          transaction={liveSelectedTransaction}
          studentId={studentId}
          onClose={() => setSelectedTransaction(null)}
          onViewReceipt={
            isPaidTransaction(liveSelectedTransaction)
              ? () => {
                  setReceiptTransaction(liveSelectedTransaction);
                  setSelectedTransaction(null);
                }
              : undefined
          }
        />
      )}

      {!introActive && receiptTransaction && (
        <DigitalReceipt
          receipt={toReceipt(receiptTransaction, studentName, studentId)}
          onClose={closeReceipt}
        />
      )}

      {/* First visit: offer the walkthrough (not over a receipt). */}
      {!introActive && askGuide && !receiptTransaction && !guideSteps && (
        <div className="sgd-ask" role="dialog" aria-modal="true" aria-labelledby="sgd-ask-title">
          <div className="sgd-ask__card">
            <CampuServeLogo className="sgd-ask__logo" />
            <h2 id="sgd-ask-title">
              {t("Welcome")}{account.name ? `, ${account.name.trim().split(" ")[0]}` : ""}!
            </h2>
            <p>
              {t("Want a quick walkthrough of your dashboard? We'll show you where to request documents, reserve items, and track everything.")}
            </p>

            <div className="sgd-ask__actions">
              <button
                type="button"
                className="sgd-btn sgd-btn--primary"
                autoFocus
                onClick={() => {
                  rememberGuideAnswer("TOUR");
                  go("dashboard");
                  setGuideSteps(DASHBOARD_TOUR);
                }}
              >
                {t("Yes, show me around")}
              </button>
              <button
                type="button"
                className="sgd-btn sgd-btn--ghost"
                onClick={() => rememberGuideAnswer("LATER")}
              >
                {t("No thanks")}
              </button>
            </div>

            <p className="sgd-ask__note">
              {language === "fil"
                ? t("You can open it any time from User Guide in the menu.")
                : <>{t("You can open it any time from")}{" "} <b>{t("User Guide")}</b> {" "}{t("in the menu.")}</>}
            </p>
          </div>
        </div>
      )}

      {guideSteps && (
        <StudentGuide
          steps={guideSteps}
          onClose={() => setGuideSteps(null)}
          onNavigate={(page) => {
            if (page !== activePage) go(page);
          }}
          onMenu={setMenuOpen}
        />
      )}
    </div>
    </StudentLanguageContext.Provider>
  );
}

/* =========================================
   PAGE TITLES (top bar)
========================================= */

/*
 * index.css turns <body> into a centered flex container, which would
 * shrink this full-width layout. While the student dashboard is mounted
 * we switch the body back to block flow; the class is removed on unmount,
 * so the other dashboards keep their current behaviour.
 */
function useStudentBodyClass() {
  useEffect(() => {
    document.body.classList.add("sdx-body");

    return () => {
      document.body.classList.remove("sdx-body");
    };
  }, []);
}

/* =========================================
   SIDEBAR
========================================= */

type NavItem = {
  page: DashboardPage;
  label: string;
  icon: string;
  also?: DashboardPage[];
};

const NAV_SECTIONS: { title: string; items: NavItem[] }[] = [
  {
    title: "MAIN",
    items: [
      { page: "dashboard", label: "Dashboard", icon: "grid" },
      {
        page: "request",
        label: "Document Requests",
        icon: "file",
        also: ["requests"],
      },
      { page: "itemReservation", label: "Item Reservations", icon: "bag" },
      { page: "claimStub", label: "Claim & Release", icon: "ticket" },
      { page: "queue", label: "Queue", icon: "queue" },
      { page: "transactions", label: "Transaction History", icon: "clock" },
    ],
  },
  {
    title: "INFORMATION & SUPPORT",
    items: [
      { page: "messages", label: "Messages", icon: "chat" },
      { page: "notifications", label: "Notifications", icon: "bell" },
      { page: "guide", label: "User Guide", icon: "compass" },
      { page: "help", label: "FAQs", icon: "help" },
      { page: "contact", label: "Contact Support", icon: "support" },
    ],
  },
  {
    title: "ACCOUNT",
    items: [
      { page: "profile", label: "My Profile", icon: "user" },
      { page: "settings", label: "Account Settings", icon: "sliders" },
    ],
  },
];

function StudentSidebar({
  activePage,
  open,
  pendingInvites,
  unreadNotifications,
  unreadMessages,
  onNavigate,
}: {
  activePage: DashboardPage;
  open: boolean;
  pendingInvites: number;
  unreadNotifications: number;
  unreadMessages: number;
  onNavigate: (page: DashboardPage) => void;
}) {
  const { t } = useStudentTranslation();
  const navRef = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  type PillBox = { top: number; height: number; left: number; width: number };
  const [pill, setPill] = useState<PillBox | null>(null);
  const shownPill = useRef<PillBox | null>(null);

  // Measure where the active item sits; the pill is drawn there.
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;

    const measure = () => {
      const active = nav.querySelector<HTMLElement>(".sdx-link.is-active");
      setPill((previous) => {
        if (!active) return null;
        const next = {
          top: active.offsetTop,
          height: active.offsetHeight,
          left: active.offsetLeft,
          width: active.offsetWidth,
        };
        return previous
          && previous.top === next.top && previous.height === next.height
          && previous.left === next.left && previous.width === next.width
          ? previous
          : next;
      });
    };

    measure();
    const observer = new ResizeObserver(measure);
    nav.querySelectorAll(".sdx-link").forEach((link) => observer.observe(link));
    return () => observer.disconnect();
  }, [activePage]);

  // Moving to another item: the leading edge reaches the new item first and
  // the trailing edge catches up, so the pill stretches and then settles.
  useLayoutEffect(() => {
    const element = pillRef.current;
    const from = shownPill.current;
    shownPill.current = pill;
    if (!element || !from || !pill || from.top === pill.top) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const fromBottom = from.top + from.height;
    const toBottom = pill.top + pill.height;
    const down = pill.top > from.top;
    const stretchTop = down ? from.top + (pill.top - from.top) * 0.18 : pill.top;
    const stretchBottom = down ? toBottom : fromBottom + (toBottom - fromBottom) * 0.18;

    element.animate(
      [
        { top: `${from.top}px`, height: `${from.height}px`, easing: "cubic-bezier(0.55, 0, 0.35, 1)" },
        {
          top: `${stretchTop}px`,
          height: `${stretchBottom - stretchTop}px`,
          offset: 0.45,
          easing: "cubic-bezier(0.2, 0.8, 0.25, 1)",
        },
        { top: `${pill.top}px`, height: `${pill.height}px` },
      ],
      { duration: 440 }
    );
  }, [pill]);

  let itemIndex = 0;

  return (
    <aside
      className={`sdx-side ${open ? "is-open" : ""}`}
      aria-label={t("Student navigation")}
    >
      <button
        type="button"
        className="sdx-brand"
        onClick={() => onNavigate("dashboard")}
      >
        <CampuServeLogo className="sdx-logo" />

        <span className="sdx-brand__text">
          <strong>CampuServe</strong>
          <small>{t("STUDENT WORKSPACE")}</small>
        </span>
      </button>

      <nav
        ref={navRef}
        className={`sdx-nav${pill ? " has-pill" : ""}`}
        aria-label={t("Student workspace navigation")}
      >
        {pill && (
          <span
            ref={pillRef}
            className="sdx-nav__pill"
            style={{ top: pill.top, height: pill.height, left: pill.left, width: pill.width }}
            aria-hidden="true"
          />
        )}
        {NAV_SECTIONS.map((section) => (
          <div className="sdx-nav__group" key={section.title}>
            <div className="sdx-kicker" style={{ "--i": itemIndex++ } as CSSProperties}>{t(section.title)}</div>

            {section.items.map((item) => {
              const active =
                activePage === item.page ||
                Boolean(item.also?.includes(activePage));

              const showMark =
                (item.page === "messages" &&
                  (unreadMessages > 0 || pendingInvites > 0)) ||
                (item.page === "notifications" &&
                  unreadNotifications > 0);

              return (
                <button
                  key={item.page}
                  type="button"
                  className={`sdx-link ${active ? "is-active" : ""}`}
                  style={{ "--i": itemIndex++ } as CSSProperties}
                  data-tour={`nav-${item.page}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => onNavigate(item.page)}
                >
                  <span className="sdx-link__icon" aria-hidden="true">
                    <Icon name={item.icon} size={18} />
                  </span>

                  <span className="sdx-link__label">{t(item.label)}</span>

                  {showMark && (
                    <i className="sdx-link__mark" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="sdx-side-foot">
        <strong>{t("Less waiting.")}<br />{t("More doing.")}</strong>
        <p>{t("All the little campus things, in one lovely place.")}</p>
        <small>PSU · LINGAYEN</small>
      </div>
    </aside>
  );
}

/* =========================================
   TOP BAR
========================================= */

function MobileServiceTitle({ title }: { title: string }) {
  if (title !== "Document Request" && title !== "Item Reservation") return title;
  const [first, second] = title.split(" ");
  return <>{first}{" "}<span className="sdx-mobile-title-break">{second}</span></>;
}

function StudentTopbar({
  title,
  studentName,
  unreadNotifications,
  unreadMessages,
  fullView,
  onToggleFullView,
  menuOpen,
  onToggleMenu,
  onNavigate,
}: {
  title: string;
  studentName: string;
  unreadNotifications: number;
  unreadMessages: number;
  fullView: boolean;
  onToggleFullView: () => void;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onNavigate: (page: DashboardPage) => void;
}) {
  const { language, t } = useStudentTranslation();
  return (
    <header className="sdx-topbar">
      <div className="sdx-topbar__left">
        <button
          type="button"
          className="sdx-menu-btn"
          data-tour="menu"
          onClick={onToggleMenu}
          aria-label={t("Open navigation")}
          aria-expanded={menuOpen}
        >
          <Icon name="menu" size={18} />
        </button>

        <button
          type="button"
          className="sdx-full-btn"
          onClick={onToggleFullView}
          aria-pressed={fullView}
          aria-label={fullView ? t("Show the menu") : t("Full view (hide the menu)")}
          title={fullView ? t("Show the menu") : t("Full view")}
        >
          <Icon name="menu" size={18} />
        </button>

        <div className="sdx-topbar__title">
          <strong key={title} className="sdx-title-in"><MobileServiceTitle title={title} /></strong>
        </div>
      </div>

      <div className="sdx-top-actions">
        <button
          type="button"
          className="sdx-bell sdx-bell--chat"
          data-tour="chat"
          onClick={() => onNavigate("messages")}
          aria-label={
            unreadMessages > 0
              ? `${t("Open messages")} (${unreadMessages} ${language === "fil" ? "ang hindi pa nababasa" : "unread"})`
              : t("Open messages")
          }
        >
          <Icon name="chat" size={19} />

          {unreadMessages > 0 && (
            <span className="sdx-bell__count">
              {unreadMessages > 9 ? "9+" : unreadMessages}
            </span>
          )}
        </button>

        <button
          type="button"
          className="sdx-bell"
          data-tour="bell"
          onClick={() => onNavigate("notifications")}
          aria-label={
            unreadNotifications > 0
              ? `${t("Open notifications")} (${unreadNotifications} ${language === "fil" ? "ang hindi pa nababasa" : "unread"})`
              : t("Open notifications")
          }
        >
          <Icon name="bell" size={19} />

          {unreadNotifications > 0 && (
            <span className="sdx-bell__count">
              {unreadNotifications > 9 ? "9+" : unreadNotifications}
            </span>
          )}
        </button>

        <button
          type="button"
          className="sdx-account"
          data-tour="account"
          onClick={() => onNavigate("profile")}
          aria-label={t("Open my profile")}
          title={t("My profile")}
        >
          <span className="sdx-avatar">{getInitials(studentName)}</span>
        </button>
      </div>
    </header>
  );
}

/* =========================================
   LIVE TRACKING BOX + CAROUSEL
========================================= */

const PHONE_TRACKING_QUERY = "(max-width: 600px)";

/*
 * Phone stack: both cards live in one 3D space (the grid has the
 * perspective). The card behind is pushed back, hinged on its top edge
 * and tipped so its bottom edge leans away, like a card lying behind the
 * front one. Tipping it makes it look shorter, so it is moved down by
 * exactly the amount that leaves BACK_PEEK px of it showing. Because the
 * browser sorts the cards by real depth, a swap never pops: the new card
 * rises from behind while the old one tips back.
 */
const BACK_TILT_DEG = 36;
const BACK_PERSPECTIVE = 640;
const BACK_DEPTH = 44;
const BACK_PEEK = 82;

function backCardShift(height: number) {
  const tilt = (BACK_TILT_DEG * Math.PI) / 180;
  // where the bottom edge lands after the tilt, measured from the hinge
  // (the perspective is centred on the hinge)
  const bottom =
    (height * Math.cos(tilt) * BACK_PERSPECTIVE) /
    (BACK_PERSPECTIVE + BACK_DEPTH + height * Math.sin(tilt));
  return Math.round(height + BACK_PEEK - bottom);
}

function TrackingCarousel({
  loading,
  documentTransactions,
  itemTransactions,
  onSelect,
}: {
  loading: boolean;
  documentTransactions: StudentTransaction[];
  itemTransactions: StudentTransaction[];
  onSelect: (transaction: StudentTransaction) => void;
}) {
  const { t } = useStudentTranslation();
  const [isPhone, setIsPhone] = useState(() => window.matchMedia(PHONE_TRACKING_QUERY).matches);
  const [active, setActive] = useState<"document" | "item">("document");
  const touchStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const didSwipe = useRef(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const [backShift, setBackShift] = useState<number | null>(null);

  // Both cards share one grid cell, so they are always the same height.
  // Re-measure whenever that changes (another request slides in, text size).
  useLayoutEffect(() => {
    const card = gridRef.current?.querySelector<HTMLElement>(":scope > section");
    if (!card) return;
    const measure = () => setBackShift(backCardShift(card.offsetHeight));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(card);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const phone = window.matchMedia(PHONE_TRACKING_QUERY);
    const sync = () => setIsPhone(phone.matches);
    sync();
    phone.addEventListener("change", sync);
    return () => phone.removeEventListener("change", sync);
  }, []);

  const documentTitle = t("Document requests");
  const itemTitle = t("Item reservations");
  const nextCategory = active === "document" ? "item" : "document";

  return (
    <div
      ref={gridRef}
      className="sdx-track__grid"
      style={{
        "--track-tilt": `${-BACK_TILT_DEG}deg`,
        "--track-persp": `${BACK_PERSPECTIVE}px`,
        "--track-depth": `${BACK_DEPTH}px`,
        "--track-peek": `${BACK_PEEK}px`,
        ...(backShift !== null ? { "--track-back-y": `${backShift}px` } : {}),
      } as CSSProperties}
      onPointerDown={(event) => {
        if (!event.isPrimary) return;
        didSwipe.current = false;
        if (isPhone && event.pointerType === "touch") {
          touchStart.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }
      }}
      onPointerUp={(event) => {
        const start = touchStart.current;
        if (!start || start.id !== event.pointerId) return;
        touchStart.current = null;
        const dx = Math.abs(event.clientX - start.x);
        const dy = Math.abs(event.clientY - start.y);
        if (isPhone && dy >= 45 && dy > dx) {
          didSwipe.current = true;
          setActive(nextCategory);
        }
      }}
      onPointerCancel={(event) => {
        if (touchStart.current?.id === event.pointerId) touchStart.current = null;
      }}
      onClickCapture={(event) => {
        if (didSwipe.current && event.detail > 0) {
          event.stopPropagation();
          didSwipe.current = false;
        }
      }}
    >
      <TrackingBox
        variant="document"
        title={documentTitle}
        loading={loading}
        transactions={documentTransactions}
        emptyTitle={t("No active document requests")}
        emptyText={t("Requests you submit will be tracked here.")}
        covered={isPhone && active !== "document"}
        onSelect={onSelect}
      />

      <TrackingBox
        variant="item"
        title={itemTitle}
        loading={loading}
        transactions={itemTransactions}
        emptyTitle={t("No active item reservations")}
        emptyText={t("Reservations you make will be tracked here.")}
        covered={isPhone && active !== "item"}
        onSelect={onSelect}
      />

      <button
        className={`sdx-track-box sdx-track-box--${nextCategory} sdx-track-preview`}
        type="button"
        onClick={() => setActive(nextCategory)}
      >
        <span className="sdx-track-preview__label">
          {nextCategory === "item" ? itemTitle : documentTitle}
        </span>
        <Icon name="chevron-up" size={17} />
      </button>
    </div>
  );
}

function TrackingBox({
  variant,
  title,
  loading,
  transactions,
  emptyTitle,
  emptyText,
  covered,
  onSelect,
}: {
  variant: "document" | "item";
  title: string;
  loading: boolean;
  transactions: StudentTransaction[];
  emptyTitle: string;
  emptyText: string;
  covered: boolean;
  onSelect: (transaction: StudentTransaction) => void;
}) {
  const { language, t } = useStudentTranslation();
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const count = transactions.length;
  const safeIndex = count === 0 ? 0 : Math.min(activeIndex, count - 1);
  const current = transactions[safeIndex];

  // Which way the new card slides in from.
  const [direction, setDirection] = useState<"next" | "prev">("next");

  // The card that is sliding out while the new one slides in. It starts
  // from wherever the finger left it, so a swipe flows straight on.
  const [outgoing, setOutgoing] = useState<{
    transaction: StudentTransaction;
    dir: "next" | "prev";
    fromX: number;
    index: number;
    id: number;
  } | null>(null);
  const outgoingTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(outgoingTimer.current), []);

  // Swipe: the card follows the finger, then slides to the next or
  // previous one (or springs back if the swipe was too short).
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const pointer = useRef<{ id: number; x: number; y: number; horizontal: boolean | null } | null>(null);
  const swiped = useRef(false);

  // Moves to another card: the current one slides out one way while the
  // new one slides in from the other side.
  const goTo = useCallback(
    (index: number, dir: "next" | "prev", fromX = 0) => {
      const leaving = transactions[safeIndex];
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      if (leaving && index !== safeIndex && !reduceMotion) {
        window.clearTimeout(outgoingTimer.current);
        setOutgoing({ transaction: leaving, dir, fromX, index: safeIndex, id: Date.now() });
        outgoingTimer.current = window.setTimeout(() => setOutgoing(null), 650);
      }

      setDirection(dir);
      setActiveIndex(index);
    },
    [transactions, safeIndex]
  );

  // Automatically rotate every 5 seconds (paused on hover / focus / drag).
  useEffect(() => {
    if (count <= 1 || paused || dragging || covered) return;

    const timer = window.setInterval(() => {
      goTo((safeIndex + 1) % count, "next");
    }, 5000);

    return () => {
      window.clearInterval(timer);
    };
  }, [count, paused, dragging, covered, goTo, safeIndex]);

  // Reset when the number of tracked transactions changes.
  useEffect(() => {
    setActiveIndex(0);
  }, [count]);

  function previous(fromX = 0) {
    if (safeIndex === 0) return;
    goTo(safeIndex - 1, "prev", fromX);
  }

  function next(fromX = 0) {
    if (safeIndex >= count - 1) return;
    goTo(safeIndex + 1, "next", fromX);
  }

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (count <= 1 || (event.pointerType === "mouse" && event.button !== 0)) return;
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: null };
    swiped.current = false;
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const start = pointer.current;
    if (!start || start.id !== event.pointerId) return;

    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;

    // Decide once whether this is a sideways swipe or a page scroll.
    if (start.horizontal === null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      start.horizontal = Math.abs(dx) > Math.abs(dy);
      if (start.horizontal) {
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }
    }

    if (!start.horizontal) return;

    // Resist at the ends, where there is nothing to swipe to.
    const atEdge = (dx > 0 && safeIndex === 0) || (dx < 0 && safeIndex === count - 1);
    setDragX(atEdge ? dx * 0.25 : dx);
  }

  function onPointerEnd(event: React.PointerEvent<HTMLDivElement>) {
    const start = pointer.current;
    if (!start || start.id !== event.pointerId) return;
    pointer.current = null;

    if (start.horizontal) {
      const dx = event.clientX - start.x;
      swiped.current = Math.abs(dx) > 8; // a drag is not a click
      if (dx <= -45) next(dragX);
      else if (dx >= 45) previous(dragX);
    }

    setDragging(false);
    setDragX(0);
  }

  return (
    <section
      className={`sdx-track-box sdx-track-box--${variant}${covered ? " is-covered" : ""}`}
      aria-label={title}
      aria-hidden={covered || undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") previous();
        if (event.key === "ArrowRight") next();
      }}
    >
      <div className="sdx-box-head">
        <strong>{title}</strong>
        <span>{loading ? "…" : `${count} ${language === "fil" ? "kasalukuyan" : "active"}`}</span>
      </div>

      {loading ? (
        <DashboardLoading />
      ) : !current ? (
        <div className="sdx-track-empty">
          <span className="sdx-track-empty__icon">
            <Icon name={variant === "document" ? "file" : "bag"} size={22} />
          </span>

          <div>
            <strong>{emptyTitle}</strong>
            <p>{emptyText}</p>
          </div>
        </div>
      ) : (
        <>
          <div className="sdx-track-viewport">
            {outgoing && outgoing.transaction.key !== current.key && (
              <div
                key={`out-${outgoing.id}`}
                className={`sdx-track-slide is-leaving is-to-${outgoing.dir}`}
                style={{ "--slide-from": `${outgoing.fromX}px` } as CSSProperties}
                aria-hidden="true"
              >
                <TrackingContent
                  transaction={outgoing.transaction}
                  position={{ index: outgoing.index + 1, count }}
                />
              </div>
            )}

            <div
              className={`sdx-track-slide is-from-${direction} ${dragging ? "is-dragging" : ""}`}
              data-tour={covered ? undefined : "tracking-card"}
              role="button"
              tabIndex={covered ? -1 : 0}
              key={current.key}
              style={dragX ? { transform: `translateX(${dragX}px)` } : undefined}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              onClick={() => {
                if (swiped.current) {
                  swiped.current = false;
                  return;
                }
                onSelect(current);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(current);
                }
              }}
              aria-label={`${t("View details for")} ${current.title}`}
            >
              <TrackingContent
                transaction={current}
                position={{ index: safeIndex + 1, count }}
              />
            </div>
          </div>

          {/* Swipe (or drag, or use the arrow keys) to move between cards;
              the card itself opens the details. */}
        </>
      )}
    </section>
  );
}

function TrackingContent({
  transaction,
  position,
}: {
  transaction: StudentTransaction;
  position?: { index: number; count: number };
}) {
  const { language, t } = useStudentTranslation();
  const status = normalizeStatus(transaction.status);
  const paymentStatus = normalizeStatus(transaction.payment_status);

  const isDocument = transaction.kind === "DOCUMENT";

  const showClaimingDetails =
    status === "APPROVED" ||
    status === "CLAIMED" ||
    status === "READY_FOR_PICKUP" ||
    (!isDocument && status === "PAID");

  // Separate tracking steps
  const documentSteps = [
    "NEW REQUEST",
    "APPROVED",
    "PAID",
    "IN PROCESSING",
    "READY FOR PICKUP",
  ];

  // Keep the existing inventory tracking steps
  const itemSteps = TRACKING_STEPS;

  const currentSteps = isDocument ? documentSteps : itemSteps;

  let activeIndex = 0;

  if (isDocument) {
    // DOCUMENT TRACKING

    if (
      status === "READY_FOR_PICKUP" ||
      status === "CLAIMED" ||
      status === "COMPLETED"
    ) {
      activeIndex = 4;
    } else if (status === "PROCESSING") {
      activeIndex = 3;
    } else if (
      status === "APPROVED" &&
      paymentStatus === "PAID"
    ) {
      activeIndex = 2;
    } else if (status === "APPROVED") {
      activeIndex = 1;
    } else if (status === "PENDING") {
      activeIndex = 0;
    }
  } else {
    // ITEM RESERVATION TRACKING: Pending → Paid → Claimed
    // (UNPAID and APPROVED are older names for Pending and Paid.)

    if (
      status === "CLAIMED" ||
      status === "COMPLETED"
    ) {
      activeIndex = 2;
    } else if (
      status === "PAID" ||
      status === "APPROVED" ||
      status === "PROCESSING" ||
      status === "READY_FOR_PICKUP" ||
      status === "RESCHEDULED"
    ) {
      activeIndex = 1;
    } else {
      activeIndex = 0;
    }
  }

  const isFinished = status === "CLAIMED" || status === "COMPLETED";
  const isStopped = STOPPED_STATUSES.includes(status);

  // Friendly names for the stage pictures.
  const stageLabel = (step: string) => STAGE_LABELS[step] ?? toTitle(step);

  let previousLabel = activeIndex > 0
    ? stageLabel(currentSteps[activeIndex - 1])
    : "Submitted";
  let currentLabel = stageLabel(currentSteps[activeIndex]);
  let nextLabel: string | null = currentSteps[activeIndex + 1]
    ? stageLabel(currentSteps[activeIndex + 1])
    : isDocument
      ? "Claimed"
      : null;

  if (isFinished) {
    previousLabel = stageLabel(currentSteps[currentSteps.length - 1]);
    currentLabel = "Claimed";
    nextLabel = null;
  }

  if (isStopped) {
    previousLabel = "Submitted";
    currentLabel = toTitle(status.replace(/_/g, " "));
    nextLabel = null;
  }

  const currentStage: StageKey = isStopped
    ? "stopped"
    : isFinished
      ? "claimed"
      : stageKey(currentSteps[activeIndex]);

  const schedule = transaction.date
    ? `${formatClaimDate(transaction.date, language === "fil" ? "fil-PH" : "en-PH")}${transaction.time ? ` · ${formatClaimTime(transaction.time)}` : ""}`
    : "";

  const lastUpdate = latestUpdateTime(transaction);

  return (
    <div className={`sdx-tl ${isStopped ? "is-stopped" : ""}`}>
      {/* HEADER — item name tab + position counter */}

      <div className="sdx-tl__head">
        <div className="sdx-tl__tab">
          <span className="sdx-row-eyebrow">
            {t(isDocument ? "DOCUMENT" : "ITEM")} · {transaction.id}
          </span>
          <h3 title={transaction.title}>{transaction.title}</h3>
        </div>

        {position && position.count > 1 && (
          <span
            className="sdx-tl__count"
            aria-label={`${position.index} ${language === "fil" ? "sa" : "of"} ${position.count}`}
          >
            {position.index}/{position.count}
          </span>
        )}
      </div>

      {/* STAGE — previous · CURRENT (animated) · next */}

      <div
        className="sdx-tl__stage"
        role="img"
        aria-label={language === "fil"
          ? `Katayuan: ${t(currentLabel)}. Hakbang ${activeIndex + 1} sa ${currentSteps.length}.`
          : `Status: ${currentLabel}. Step ${activeIndex + 1} of ${currentSteps.length}.`}
      >
        <div className="sdx-tl__side is-prev" aria-hidden="true">
          <span className="sdx-tl__mini">
            <StageArt stage={stageKey(previousLabel)} />
          </span>
          <small>{t(previousLabel)}</small>
        </div>

        <div className="sdx-tl__now" aria-hidden="true">
          <span className={`sdx-tl__hero is-${currentStage}`} key={currentStage}>
            <StageArt stage={currentStage} animated />
          </span>
          <strong>{t(currentLabel)}</strong>
        </div>

        <div
          className={`sdx-tl__side is-next ${nextLabel ? "" : "is-empty"}`}
          aria-hidden="true"
        >
          {nextLabel ? (
            <>
              <span className="sdx-tl__mini">
                <StageArt stage={stageKey(nextLabel)} />
              </span>
              <small>{t(nextLabel)}</small>
            </>
          ) : (
            <>
              <span className="sdx-tl__mini sdx-tl__mini--flag">
                <StageArt stage="claimed" />
              </span>
              <small>{isStopped ? "—" : t("Finished")}</small>
            </>
          )}
        </div>
      </div>

      {/* When this request last changed. */}
      {lastUpdate > 0 && <LastUpdated time={lastUpdate} />}

      {/* Claiming details appear only once staff have set them. */}

      {showClaimingDetails && (schedule || transaction.claimCode) && (
        <p className="sdx-tl__claim">
          {schedule && <span>{schedule}</span>}
          {transaction.claimCode && (
            <span>
              {t("Code")} <b>{transaction.claimCode}</b>
            </span>
          )}
        </p>
      )}
    </div>
  );
}

/* =========================================
   TRACKING STAGES (pictures + wording)
========================================= */

type StageKey =
  | "submitted"
  | "pending"
  | "approved"
  | "unpaid"
  | "paid"
  | "processing"
  | "ready"
  | "claimed"
  | "stopped";

const STOPPED_STATUSES = [
  "REJECTED",
  "DECLINED",
  "CANCELLED",
  "CANCELED",
  "SHREDDED",
  "EXPIRED",
];

const STAGE_LABELS: Record<string, string> = {
  "NEW REQUEST": "Pending",
  PENDING: "Pending",
  APPROVED: "Approved",
  PAID: "Paid",
  UNPAID: "Unpaid",
  "IN PROCESSING": "Processing",
  "READY FOR PICKUP": "Ready for pickup",
  CLAIMED: "Claimed",
};

function stageKey(label: string): StageKey {
  const value = label.toUpperCase();

  if (value.includes("SUBMIT")) return "submitted";
  if (value.includes("UNPAID")) return "unpaid";
  if (value.includes("PAID")) return "paid";
  if (value.includes("APPROV")) return "approved";
  if (value.includes("PROCESS")) return "processing";
  if (value.includes("READY")) return "ready";
  if (value.includes("CLAIM") || value.includes("FINISH")) return "claimed";
  if (STOPPED_STATUSES.some((status) => value.includes(status))) {
    return "stopped";
  }

  return "pending";
}

/* Stage icons: flat illustrated objects with soft gradients, each with its
   own short loop on the current stage (`animated`).
   submitted · pending · approved · unpaid · paid · processing · ready ·
   claimed · cancelled */

const GEAR_PATH =
  "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z";

/* Gradient stops per part (top-left → bottom-right). */
const PAINT = {
  pinkWing: ["#ff8cc6", "#ffcbe6"],
  pinkWingBack: ["#f56fb3", "#ffb3d9"],
  blueFold: ["#3352f5", "#7d93ff"],
  wood: ["#6a4a3e", "#a17a68"],
  glass: ["#a9d4ff", "#e6f3ff"],
  sand: ["#f58a07", "#ffc24d"],
  folder: ["#f39a12", "#ffcc5c"],
  paper: ["#f3f7ff", "#ffffff"],
  ring: ["#4f6676", "#7d95a5"],
  disc: ["#e8edf2", "#f7f9fb"],
  check: ["#1fa952", "#7fe08f"],
  cross: ["#e83a4b", "#ff8597"],
  wallet: ["#f0336d", "#ff7aa5"],
  walletFlap: ["#b81f53", "#e34c7d"],
  bills: ["#12a34a", "#6fe08c"],
  warn: ["#ffb300", "#ffe066"],
  printer: ["#17b6e0", "#7fe3f8"],
  receipt: ["#ffd96a", "#fff4cc"],
  gearBig: ["#1fc8e3", "#8eeefa"],
  gearSmall: ["#5422f0", "#9b6bff"],
  box: ["#f4a90f", "#ffd65c"],
  tape: ["#e2730a", "#f7a134"],
  badge: ["#3346c4", "#6b7ef0"],
  boxSide: ["#d9650a", "#f59a2c"],
} as const;

type Paint = keyof typeof PAINT;

function StageArt({
  stage,
  animated = false,
}: {
  stage: StageKey;
  animated?: boolean;
}) {
  const uid = useId().replace(/:/g, "");
  const a = animated ? " sdx-anim" : "";
  const used = new Set<Paint>();
  const paint = (name: Paint) => {
    used.add(name);
    return `url(#${uid}-${name})`;
  };
  const round = {
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
  };

  // Shared parts
  const documentStack = (
    <>
      <rect x="11" y="12" width="28" height="36" rx="2.5" transform="rotate(-9 25 30)" fill={paint("folder")} />
      <rect x="17" y="10" width="27" height="36" rx="2.5" transform="rotate(-4 30 28)" fill={paint("paper")} />
      <g transform="rotate(-4 30 28)">
        <rect x="21" y="15" width="14" height="3" rx="1.5" fill="#4f7cf0" />
        <rect x="21" y="21" width="18" height="1.8" rx=".9" fill="#a9c0fb" />
        <rect x="21" y="25" width="16" height="1.8" rx=".9" fill="#a9c0fb" />
        <rect x="21" y="29" width="18" height="1.8" rx=".9" fill="#a9c0fb" />
        <rect x="21" y="33" width="12" height="1.8" rx=".9" fill="#a9c0fb" />
      </g>
    </>
  );

  const box = (
    <>
      <rect x="10" y="16" width="34" height="30" rx="2.5" fill={paint("box")} />
      <rect x="21" y="16" width="11" height="8" fill={paint("tape")} />
      <rect className={`sdx-a-flap${a}`} x="40" y="16" width="4" height="30" fill="#e2730a" opacity=".75" />
    </>
  );

  const ringBadge = (inner: JSX.Element) => (
    <>
      <circle cx="45" cy="45" r="12.5" fill={paint("ring")} />
      <circle cx="45" cy="45" r="9.5" fill={paint("disc")} />
      {inner}
    </>
  );

  const art = (() => {
    switch (stage) {
      case "submitted":
        return (
          <g className={`sdx-a-float${a}`}>
            <path d="M6 30 55 13 25 38Z" fill={paint("pinkWingBack")} />
            <path d="M55 13 21 38 26 52 32 46Z" fill={paint("blueFold")} />
            <path d="M55 13 38 53 28 42Z" fill={paint("pinkWing")} />
          </g>
        );

      case "pending": {
        // Like the reference hourglass: rest → small tilt → quick flip →
        // sand drains in falling dots (top triangle shrinks, bottom mound
        // grows) → rest. The glass is symmetric, so after the flip the
        // group snaps back to 0° with the sand swapped, which looks the same.
        const glass = "M22 15h20c0 9.5-7 11.5-7 17s7 7.5 7 17H22c0-9.5 7-11.5 7-17s-7-7.5-7-17Z";
        return (
          <g className={`sdx-a-hg${a}`}>
            <defs>
              <clipPath id={`${uid}-clip-glass`}>
                <path d={glass} />
              </clipPath>
            </defs>
            <path d={glass} fill={paint("glass")} />
            <g clipPath={`url(#${uid}-clip-glass)`}>
              {animated && (
                <path
                  className="sdx-a-hg-top sdx-anim"
                  d="M23 17.5h18L32 31.2Z"
                  fill={paint("sand")}
                />
              )}
              <path
                className={`sdx-a-hg-bottom${a}`}
                d="M23.6 49.5c1.6-6.2 5.4-11.4 8.4-12.6 3 1.2 6.8 6.4 8.4 12.6Z"
                fill={paint("sand")}
              />
              {animated && (
                <g className="sdx-a-hg-stream sdx-anim">
                  <g className="sdx-a-hg-drip sdx-anim">
                    <circle cx="32" cy="29" r="1.05" fill="#f58a07" />
                    <circle cx="32" cy="33" r="1.05" fill="#f58a07" />
                    <circle cx="32" cy="37" r="1.05" fill="#f58a07" />
                    <circle cx="32" cy="41" r="1.05" fill="#f58a07" />
                  </g>
                </g>
              )}
            </g>
            <path d="M25.3 18.5c.3 4.8 2.4 7.6 4.3 9.6" stroke="#fff" strokeWidth="1.7" opacity=".85" {...round} />
            <rect x="17" y="9" width="30" height="5" rx="2.2" fill={paint("wood")} />
            <rect x="20" y="13.5" width="24" height="2.5" rx="1" fill="#5a3d33" />
            <rect x="20" y="48" width="24" height="2.5" rx="1" fill="#5a3d33" />
            <rect x="17" y="50" width="30" height="5" rx="2.2" fill={paint("wood")} />
          </g>
        );
      }

      case "approved":
        return (
          <>
            {documentStack}
            {ringBadge(
              <g className={`sdx-a-badge${a}`}>
                <circle cx="45" cy="45" r="9.5" fill={paint("check")} />
                <path d="m40.6 45.2 3.2 3.2 5.8-6.4" stroke="#fff" strokeWidth="2.8" {...round} />
              </g>
            )}
          </>
        );

      case "unpaid":
        return (
          <>
            <g className={`sdx-a-sway${a}`}>
              <g transform="rotate(-18 34 36)">
                <rect x="20" y="16" width="26" height="12" rx="2" fill="#0e8a3e" />
                <rect x="22" y="13" width="24" height="12" rx="2" fill={paint("bills")} />
                <rect x="16" y="22" width="34" height="28" rx="5" fill={paint("wallet")} />
                <rect x="40" y="30" width="12" height="11" rx="3.5" fill={paint("walletFlap")} />
                <circle cx="46" cy="35.5" r="1.7" fill="#ffd37a" />
              </g>
            </g>
            <g className={`sdx-a-pop${a}`}>
              <path d="M17 16.5 29.5 38.5h-25Z" fill={paint("warn")} stroke="#ec4d1d" strokeWidth="2.6" strokeLinejoin="round" />
              <rect x="15.9" y="23.5" width="2.4" height="8.2" rx="1.2" fill="#2b2b2b" />
              <circle cx="17.1" cy="34.6" r="1.5" fill="#2b2b2b" />
            </g>
          </>
        );

      case "paid":
        return (
          <>
            <defs>
              <clipPath id={`${uid}-slot`}>
                <rect x="0" y="17" width="64" height="47" />
              </clipPath>
            </defs>
            <g clipPath={`url(#${uid}-slot)`}>
              <g className={`sdx-a-print${a}`}>
                <path
                  d="M17 14h30v33l-3.75 2.6-3.75-2.6-3.75 2.6-3.75-2.6-3.75 2.6-3.75-2.6-3.75 2.6-3.75-2.6Z"
                  fill={paint("receipt")}
                />
                <rect x="21" y="23" width="16" height="1.8" rx=".9" fill="#fff" />
                <rect x="21" y="27.5" width="16" height="1.8" rx=".9" fill="#fff" />
                <rect x="21" y="32" width="16" height="1.8" rx=".9" fill="#fff" />
                <rect x="39.5" y="23" width="3.5" height="1.8" rx=".9" fill="#fff" />
                <rect x="39.5" y="27.5" width="3.5" height="1.8" rx=".9" fill="#fff" />
                <rect x="39.5" y="32" width="3.5" height="1.8" rx=".9" fill="#fff" />
                <rect x="21" y="39" width="22" height="1.8" rx=".9" fill="#fff" />
              </g>
            </g>
            <rect x="11" y="11" width="42" height="7" rx="3.5" fill={paint("printer")} />
            <rect x="15" y="15.5" width="34" height="2.2" rx="1.1" fill="#0b86a8" />
          </>
        );

      case "processing":
        return (
          <>
            {/* Gear outline from Lucide "settings" (ISC licence), filled. */}
            <g className={`sdx-a-spin${a}`} style={{ transformOrigin: "25px 40px" }}>
              <path transform="translate(7 22) scale(1.5)" d={GEAR_PATH} fill={paint("gearBig")} />
              <circle cx="25" cy="40" r="8.6" fill="#a7f2fb" opacity=".7" />
              <path d="M25 40v-6.2M25 40l5.4 3.1M25 40l-5.4 3.1" stroke="#0fb3d1" strokeWidth="3" {...round} />
              <circle cx="25" cy="40" r="3.4" fill="#0fb3d1" />
            </g>
            <g className={`sdx-a-spin-rev${a}`} style={{ transformOrigin: "45px 20px" }}>
              <path transform="translate(34 9) scale(0.917)" d={GEAR_PATH} fill={paint("gearSmall")} />
              <circle cx="45" cy="20" r="4.6" fill="#2c0fb5" />
            </g>
          </>
        );

      case "ready":
        // Parcel with a "pick up" badge: the box dips and turns to show its
        // side, while the arrow shoots out of the badge and slides back in.
        return (
          <>
            <defs>
              <clipPath id={`${uid}-clip-badge`}>
                <circle cx="45" cy="45" r="12" />
              </clipPath>
            </defs>
            <g className={`sdx-a-parcel${a}`}>
              <g className={`sdx-a-front${a}`}>
                <rect x="9" y="13" width="35" height="33" fill={paint("box")} />
                <rect x="20" y="13" width="13" height="8.5" fill={paint("tape")} />
              </g>
              <rect className={`sdx-a-side${a}`} x="36" y="13" width="8" height="33" fill={paint("boxSide")} />
            </g>
            <circle cx="45" cy="45" r="12" fill={paint("badge")} />
            <g clipPath={`url(#${uid}-clip-badge)`}>
              <path
                className={`sdx-a-dart${a}`}
                d="M40.6 39.6 48.5 41 46.2 43 50.6 48.2 48.8 49.8 44.4 44.6 42.3 46.6Z"
                fill="#fff"
              />
            </g>
          </>
        );

      case "claimed":
        return (
          <>
            {box}
            {ringBadge(
              <g className={`sdx-a-badge${a}`}>
                <circle cx="45" cy="45" r="9.5" fill={paint("check")} />
                <path d="m40.6 45.2 3.2 3.2 5.8-6.4" stroke="#fff" strokeWidth="2.8" {...round} />
              </g>
            )}
          </>
        );

      case "stopped":
        return (
          <>
            {documentStack}
            <g className={`sdx-a-shake${a}`}>
              {ringBadge(
                <>
                  <circle cx="45" cy="45" r="9.5" fill={paint("cross")} />
                  <path d="m41.2 41.2 7.6 7.6M48.8 41.2l-7.6 7.6" stroke="#fff" strokeWidth="2.8" {...round} />
                </>
              )}
            </g>
          </>
        );
    }
  })();

  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={`sdx-stage-icon is-${stage}`}>
      <defs>
        {[...used].map((name) => (
          <linearGradient key={name} id={`${uid}-${name}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={PAINT[name][0]} />
            <stop offset="1" stopColor={PAINT[name][1]} />
          </linearGradient>
        ))}
      </defs>
      {art}
    </svg>
  );
}

/* =========================================
   SERVICE CARD (illustrated)
========================================= */

type ServiceTone = "blue" | "green" | "sun";
type ServiceArtName = "document" | "bag" | "ticket";

function ServiceCard({
  tone,
  art,
  eyebrow,
  title,
  text,
  action,
  onClick,
}: {
  tone: ServiceTone;
  art: ServiceArtName;
  eyebrow: string;
  title: string;
  text: string;
  action: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`sdx-service sdx-service--${tone}`}
      data-tour={`service-${art}`}
      onClick={onClick}
    >
      <span className="sdx-service__copy">
        <small className="sdx-service__eyebrow">{eyebrow}</small>
        <strong><MobileServiceTitle title={title} /></strong>
        <span className="sdx-service__description">{text}</span>

        <span className="sdx-service__chip">
          {action}
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        </span>
      </span>

      <span className="sdx-service__art" aria-hidden="true">
        <ServiceArt name={art} tone={tone} />
      </span>
    </button>
  );
}

/**
 * Tones for each card's illustration: every shape is drawn in tints of
 * the card's own colour, so the icon reads as frosted glass on the card.
 *   hi   – almost white, the brightest face
 *   lt   – light tint
 *   mid  – mid tint
 *   deep – the card's darkest shade, for lines and details
 */
const SERVICE_ART_TONES: Record<
  ServiceTone,
  { hi: string; lt: string; mid: string; deep: string }
> = {
  blue: { hi: "#F4F9FE", lt: "#C6DEF3", mid: "#8DBBE3", deep: "#245782" },
  green: { hi: "#F2FAF6", lt: "#C4E8D5", mid: "#86C9A6", deep: "#1F6146" },
  sun: { hi: "#FFFBEF", lt: "#FBE6B0", mid: "#EDC66A", deep: "#7D5A14" },
};

/**
 * Service card illustrations: a folder of documents, shopping bags and a
 * claim ticket, in soft gradients of the card's colour.
 */
function ServiceArt({ name, tone }: { name: ServiceArtName; tone: ServiceTone }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const g = (key: string) => `${uid}-${key}`;
  const url = (key: string) => `url(#${g(key)})`;
  const c = SERVICE_ART_TONES[tone];

  const defs = (
    <defs>
      <linearGradient id={g("hi")} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={c.hi} />
        <stop offset="1" stopColor={c.lt} />
      </linearGradient>
      <linearGradient id={g("mid")} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor={c.lt} />
        <stop offset="1" stopColor={c.mid} />
      </linearGradient>
      <linearGradient id={g("glass")} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#FFFFFF" stopOpacity=".95" />
        <stop offset="1" stopColor={c.lt} stopOpacity=".7" />
      </linearGradient>
    </defs>
  );

  if (name === "document") {
    return (
      <svg fill="none" viewBox="0 0 160 160" aria-hidden="true">
        {defs}

        {/* back of the folder */}
        <path
          d="M18 46a9 9 0 0 1 9-9h34l10 11h62a9 9 0 0 1 9 9v76a9 9 0 0 1-9 9H27a9 9 0 0 1-9-9Z"
          fill={url("mid")}
        />

        {/* papers */}
        <g transform="rotate(-9 64 64)">
          <rect x="36" y="18" width="58" height="78" rx="7" fill={c.lt} />
          <path d="M47 36h30M47 47h36M47 58h24" stroke={c.mid} strokeWidth="4" strokeLinecap="round" />
        </g>
        <g transform="rotate(6 100 62)">
          <path d="M70 14h42l14 14v68a7 7 0 0 1-7 7H70a7 7 0 0 1-7-7V21a7 7 0 0 1 7-7Z" fill={url("hi")} />
          <path d="M112 14v14h14Z" fill={c.mid} />
          <rect x="74" y="27" width="22" height="8" rx="4" fill={c.deep} opacity=".85" />
          <path d="M74 48h40M74 59h30M74 70h40" stroke={c.mid} strokeWidth="4" strokeLinecap="round" />
        </g>

        {/* front of the folder: frosted */}
        <path
          d="M12 80a8 8 0 0 1 8-9h122a8 8 0 0 1 8 9l-7 54a9 9 0 0 1-9 8H28a9 9 0 0 1-9-8Z"
          fill={url("glass")}
        />
        <rect x="34" y="86" width="34" height="8" rx="4" fill={c.deep} opacity=".55" />
      </svg>
    );
  }

  if (name === "bag") {
    return (
      <svg fill="none" viewBox="0 0 160 160" aria-hidden="true">
        {defs}

        {/* back bag */}
        <path d="M38 48v-9a17 17 0 0 1 34 0v9" stroke={c.lt} strokeWidth="5.5" strokeLinecap="round" />
        <path d="M22 47h62l-3 86H19Z" fill={url("mid")} />
        <circle cx="38" cy="56" r="3.2" fill={c.deep} opacity=".55" />
        <circle cx="72" cy="56" r="3.2" fill={c.deep} opacity=".55" />

        {/* front bag: frosted */}
        <path d="M82 72v-11a19 19 0 0 1 38 0v11" stroke={c.hi} strokeWidth="5.5" strokeLinecap="round" />
        <path d="M64 70h72l7 72H57Z" fill={url("glass")} />
        <circle cx="82" cy="80" r="3.4" fill={c.deep} />
        <circle cx="120" cy="80" r="3.4" fill={c.deep} />
        <rect x="80" y="104" width="40" height="8" rx="4" fill={c.deep} opacity=".55" />
      </svg>
    );
  }

  return (
    <svg fill="none" viewBox="0 0 160 160" aria-hidden="true">
      {defs}

      <g transform="rotate(-24 80 80)">
        {/* soft edge under the ticket, for a little thickness */}
        <path
          d="M23 56H51a7 7 0 0 0 14 0H137a9 9 0 0 1 9 9V103a9 9 0 0 1-9 9H65a7 7 0 0 0-14 0H23a9 9 0 0 1-9-9V65a9 9 0 0 1 9-9Z"
          fill={c.mid}
          opacity=".55"
        />
        {/* ticket body, notched where the stub tears off */}
        <path
          d="M23 52H51a7 7 0 0 0 14 0H137a9 9 0 0 1 9 9V99a9 9 0 0 1-9 9H65a7 7 0 0 0-14 0H23a9 9 0 0 1-9-9V61a9 9 0 0 1 9-9Z"
          fill={url("mid")}
        />

        {/* stub panel, with cut-in corners */}
        <path
          d="M27 60H45a5 5 0 0 0 5 5V95a5 5 0 0 0-5 5H27a5 5 0 0 0-5-5V65a5 5 0 0 0 5-5Z"
          fill={url("glass")}
        />
        <rect x="34" y="69" width="4" height="22" rx="2" fill={c.deep} opacity=".4" />

        {/* tear line */}
        <path d="M58 63v34" stroke={c.hi} strokeWidth="2.5" strokeDasharray="3 4" strokeLinecap="round" />

        {/* main panel, with cut-in corners */}
        <path
          d="M72 60H132a6 6 0 0 0 6 6V94a6 6 0 0 0-6 6H72a6 6 0 0 0-6-6V66a6 6 0 0 0 6-6Z"
          fill={url("hi")}
        />
        <rect x="78" y="76" width="26" height="8" rx="4" fill={c.deep} opacity=".7" />

        {/* barcode, kept to a few bars */}
        <g fill={c.deep} opacity=".55">
          <rect x="114" y="71" width="3" height="18" rx="1" />
          <rect x="120" y="71" width="3" height="18" rx="1" />
          <rect x="126" y="71" width="3" height="18" rx="1" />
        </g>
      </g>
    </svg>
  );
}

/* =========================================
   TRANSACTION ROW
========================================= */

function TransactionRow({
  transaction,
  onSelect,
  compact = false,
}: {
  transaction: StudentTransaction;
  onSelect: (transaction: StudentTransaction) => void;
  compact?: boolean;
}) {
  const { t } = useStudentTranslation();
  const status = normalizeStatus(transaction.status);

  return (
    <div
      className={`sdx-tx-row ${compact ? "sdx-tx-row--compact" : ""}`}
      role="button"
      tabIndex={0}
      onClick={() => onSelect(transaction)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(transaction);
        }
      }}
      aria-label={`${t("View details for")} ${transaction.title}`}
    >
      <span className="sdx-tx-row__icon">
        <Icon
          name={transaction.kind === "DOCUMENT" ? "file" : "bag"}
          size={17}
        />
      </span>

      <span className="sdx-tx-row__main">
        <strong>{transaction.title}</strong>

        <small>
          {t(getKindLabel(transaction.kind))} · ID {transaction.id}
          {!compact && transaction.claimCode
            ? ` · Claiming code: ${transaction.claimCode}`
            : ""}
        </small>
      </span>

      {!compact && (
        <span className="sdx-tx-row__date">
          {transaction.date
            ? formatClaimDate(transaction.date)
            : timeAgo(transaction.createdAt)}
        </span>
      )}

      <StatusBadge status={status} />
    </div>
  );
}

/* =========================================
   TRANSACTION HISTORY
========================================= */

type TxTypeFilter = "ALL" | "DOCUMENT" | "ITEM";

const transactionDateGroups = ["Today", "Yesterday", "This Week", "This Month", "Earlier"] as const;

function groupTransactionHistory(transactions: StudentTransaction[]) {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const groups = new Map<(typeof transactionDateGroups)[number], StudentTransaction[]>();

  for (const transaction of transactions) {
    const date = toDate(transaction.createdAt);
    let label: (typeof transactionDateGroups)[number] = date ? dayGroup(date) : "Earlier";
    if (label === "Earlier" && date && date >= monthStart) label = "This Month";

    const group = groups.get(label) ?? [];
    group.push(transaction);
    groups.set(label, group);
  }

  return transactionDateGroups.flatMap((label) => {
    const items = groups.get(label);
    return items ? [{ label, items }] : [];
  });
}

/* Status filters. Each one matches the status badge shown on the row. */
const TX_STATUS_FILTERS: { key: string; label: string; matches: string[] }[] = [
  { key: "PENDING", label: "Pending", matches: ["PENDING", "DRAFT"] },
  { key: "APPROVED", label: "Approved", matches: ["APPROVED", "RESCHEDULED"] },
  { key: "UNPAID", label: "Unpaid", matches: ["UNPAID", "FOR_PAYMENT"] },
  { key: "PAID", label: "Paid", matches: ["PAID"] },
  { key: "PROCESSING", label: "Processing", matches: ["PROCESSING"] },
  { key: "READY_FOR_PICKUP", label: "Ready for Pickup", matches: ["READY_FOR_PICKUP", "READY"] },
  { key: "CLAIMED", label: "Claimed", matches: ["CLAIMED", "COMPLETED", "RELEASED"] },
  { key: "CANCELLED", label: "Cancelled", matches: ["CANCELLED", "EXPIRED", "SHREDDED"] },
  { key: "DECLINED", label: "Declined", matches: ["DECLINED", "REJECTED"] },
];

function TransactionHistory({
  transactions,
  loading,
  onSelect,
}: {
  transactions: StudentTransaction[];
  loading: boolean;
  onSelect: (transaction: StudentTransaction) => void;
}) {
  const { language, t } = useStudentTranslation();
  const [typeFilter, setTypeFilter] = useState<TxTypeFilter>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  // The status chips sit on one line; swipe (touch / trackpad) or drag
  // with a mouse to see the rest. Fades show which side has more.
  const statusRow = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const drag = useRef<{ x: number; scroll: number; moved: boolean } | null>(null);

  function updateEdges() {
    const el = statusRow.current;
    if (!el) return;
    setEdges({
      left: el.scrollLeft > 2,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2,
    });
  }

  useEffect(() => {
    updateEdges();
    window.addEventListener("resize", updateEdges);
    return () => window.removeEventListener("resize", updateEdges);
  }, [transactions.length, loading]);

  const ofType = useMemo(
    () =>
      typeFilter === "ALL"
        ? transactions
        : transactions.filter((transaction) => transaction.kind === typeFilter),
    [transactions, typeFilter]
  );

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const filter of TX_STATUS_FILTERS) {
      counts[filter.key] = ofType.filter((transaction) =>
        filter.matches.includes(normalizeStatus(transaction.status))
      ).length;
    }
    return counts;
  }, [ofType]);

  const visible = useMemo(() => {
    if (statusFilter === "ALL") return ofType;
    const filter = TX_STATUS_FILTERS.find((item) => item.key === statusFilter);
    if (!filter) return ofType;
    return ofType.filter((transaction) =>
      filter.matches.includes(normalizeStatus(transaction.status))
    );
  }, [ofType, statusFilter]);

  const typeCounts = {
    ALL: transactions.length,
    DOCUMENT: transactions.filter((transaction) => transaction.kind === "DOCUMENT").length,
    ITEM: transactions.filter((transaction) => transaction.kind === "ITEM").length,
  };

  const activeStatusLabel =
    TX_STATUS_FILTERS.find((item) => item.key === statusFilter)?.label || "";

  return (
    <>
      <section className="sdx-panel">
        {!loading && transactions.length > 0 && (
          <div className="sdx-txf" role="group" aria-label={t("Filter transactions")}>
            <div className="sdx-txf__types" role="tablist" aria-label={t("Type")}>
              {(
                [
                  ["ALL", "All transactions", "grid"],
                  ["DOCUMENT", "Document requests", "file"],
                  ["ITEM", "Item reservations", "bag"],
                ] as const
              ).map(([key, label, icon]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={typeFilter === key}
                  className={`sdx-txf__type ${typeFilter === key ? "is-on" : ""}`}
                  onClick={() => setTypeFilter(key)}
                  aria-label={`${t(label)} (${typeCounts[key]})`}
                  title={`${t(label)} (${typeCounts[key]})`}
                >
                  <Icon name={icon} size={17} />
                </button>
              ))}
            </div>

            <div
              ref={statusRow}
              className={`sdx-txf__statuses ${edges.left ? "has-left" : ""} ${edges.right ? "has-right" : ""}`}
              aria-label={t("Status")}
              onScroll={updateEdges}
              onPointerDown={(event) => {
                if (event.pointerType !== "mouse" || event.button !== 0) return;
                drag.current = { x: event.clientX, scroll: event.currentTarget.scrollLeft, moved: false };
              }}
              onPointerMove={(event) => {
                const d = drag.current;
                if (!d) return;
                const dx = event.clientX - d.x;
                if (Math.abs(dx) > 4) d.moved = true;
                event.currentTarget.scrollLeft = d.scroll - dx;
              }}
              onPointerUp={() => {
                // Let the click through only if the mouse didn't drag.
                const d = drag.current;
                drag.current = null;
                if (d?.moved) {
                  const block = (e: MouseEvent) => { e.stopPropagation(); e.preventDefault(); };
                  window.addEventListener("click", block, { capture: true, once: true });
                  setTimeout(() => window.removeEventListener("click", block, { capture: true }), 0);
                }
              }}
              onPointerLeave={() => { drag.current = null; }}
            >
              <button
                type="button"
                className={`sdx-txf__chip ${statusFilter === "ALL" ? "is-on" : ""}`}
                aria-pressed={statusFilter === "ALL"}
                onClick={() => setStatusFilter("ALL")}
              >
                {t("All")}
              </button>

              {TX_STATUS_FILTERS.map((filter) => (
                <button
                  key={filter.key}
                  type="button"
                  className={`sdx-txf__chip sdx-txf__chip--${filter.key.toLowerCase()} ${
                    statusFilter === filter.key ? "is-on" : ""
                  } ${statusCounts[filter.key] === 0 ? "is-empty" : ""}`}
                  aria-pressed={statusFilter === filter.key}
                  onClick={() =>
                    setStatusFilter((current) =>
                      current === filter.key ? "ALL" : filter.key
                    )
                  }
                >
                  {t(filter.label)}
                  <span className="sdx-txf__count">{statusCounts[filter.key]}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {loading ? (
          <DashboardLoading />
        ) : transactions.length === 0 ? (
          <EmptyWidget
            icon="clock"
            title={t("No transactions yet")}
            text={t("Your requests and reservations will appear here.")}
          />
        ) : visible.length === 0 ? (
          <div className="sdx-txf__empty">
            <strong>
              {language === "fil"
                ? t("No transactions match these filters.")
                : `No ${activeStatusLabel ? `${activeStatusLabel.toLowerCase()} ` : ""}${typeFilter === "DOCUMENT"
                    ? "document requests"
                    : typeFilter === "ITEM" ? "item reservations" : "transactions"}`}
            </strong>
            <button
              type="button"
              onClick={() => {
                setTypeFilter("ALL");
                setStatusFilter("ALL");
              }}
            >
              {t("Clear filters")}
            </button>
          </div>
        ) : (
          <div className="sdx-activity" data-tour="tx-list">
            {groupTransactionHistory(visible).map(({ label, items }) => (
              <section className="sdx-history__group" key={label}>
                <h2 className="sdx-nt__day">
                  <span>{t(label)}</span>
                  <small>{items.length}</small>
                </h2>
                {items.map((transaction) => (
                  <TransactionRow
                    key={transaction.key}
                    transaction={transaction}
                    onSelect={onSelect}
                  />
                ))}
              </section>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

/* =========================================
   TRANSACTION DETAILS MODAL
========================================= */

function TransactionDetailsModal({
  transaction,
  studentId,
  onClose,
  onViewReceipt,
}: {
  transaction: StudentTransaction;
  studentId: string;
  onClose: () => void;
  onViewReceipt?: () => void;
}) {
  const { language, t } = useStudentTranslation();
  const details = transaction.details || {};
  const isDocument = transaction.kind === "DOCUMENT";

  /* ---- Cancel (document requests, only while not yet paid) ---- */
  const canCancel =
    isDocument &&
    canStudentCancelDocumentRequest({
      status: transaction.status,
      payment_status: transaction.payment_status,
    });
  const isAlreadyPaid =
    isDocument && normalizeStatus(transaction.payment_status) === "PAID";
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState("");
  const [cancelDone, setCancelDone] = useState(false);

  async function handleConfirmCancel() {
    setCancelBusy(true);
    setCancelError("");
    try {
      await cancelDocumentRequest(transaction.id, studentId, cancelReason);
      setCancelDone(true);
      setConfirmingCancel(false);
    } catch (error) {
      setCancelError(
        error instanceof Error
          ? error.message
          : "Could not cancel the request. Please try again."
      );
    } finally {
      setCancelBusy(false);
    }
  }
  const items = Array.isArray(details.items) ? details.items : [];

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }

    window.addEventListener("keydown", handleEscape);

    return () => {
      window.removeEventListener("keydown", handleEscape);
    };
  }, [onClose]);

  const overlayStyle: CSSProperties = {
    position: "fixed",
    inset: 0,
    zIndex: 9999,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "20px",
    background: "rgba(17, 46, 37, 0.52)",
  };

  const panelStyle: CSSProperties = {
    width: "min(680px, 100%)",
    maxHeight: "90vh",
    overflowY: "auto",
    background: "#ffffff",
    color: "#243f24",
    borderRadius: "22px",
    padding: "26px",
    border: "1px solid #dce8de",
    boxShadow: "0 25px 85px rgba(10, 37, 28, 0.27)",
  };

  const sectionStyle: CSSProperties = {
    marginTop: "20px",
    paddingTop: "16px",
    borderTop: "1px solid #e4ece4",
  };

  const gridStyle: CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
    gap: "14px",
  };

  function Detail({
    label,
    value,
  }: {
    label: string;
    value: unknown;
  }) {
    if (value === undefined || value === null || value === "") {
      return null;
    }

    return (
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            fontSize: scaledStudentFont(12),
            color: "#7a9282",
            marginBottom: "5px",
          }}
        >
          {label}
        </div>

        <div
          style={{
            fontSize: scaledStudentFont(14),
            fontWeight: 600,
            overflowWrap: "anywhere",
          }}
        >
          {String(value)}
        </div>
      </div>
    );
  }

  function DateDetail({
    label,
    value,
  }: {
    label: string;
    value: unknown;
  }) {
    const formatted = formatTransactionDate(value, studentLocale(language));

    if (!formatted) return null;

    return <Detail label={label} value={formatted} />;
  }

  return (
    <div
      style={overlayStyle}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="transaction-details-title"
        style={panelStyle}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            gap: "16px",
            alignItems: "flex-start",
          }}
        >
          <div>
            <div
              style={{
                color: "#6f8b7a",
                fontSize: scaledStudentFont(11),
                fontWeight: 700,
                letterSpacing: "1px",
              }}
            >
              {t(isDocument ? "DOCUMENT REQUEST" : "ITEM RESERVATION")}
            </div>

            <h2
              id="transaction-details-title"
              style={{ margin: "6px 0", fontSize: scaledStudentFont(22) }}
            >
              {t("Transaction Details")}
            </h2>

            <div style={{ color: "#6f8b7a", fontSize: scaledStudentFont(13) }}>
              {t("Transaction ID:")}{" "} {transaction.id}
            </div>
          </div>

          <button
            type="button"
            aria-label={t("Close transaction details")}
            onClick={onClose}
            style={{
              border: 0,
              background: "#eef6f0",
              color: "#2e602e",
              borderRadius: "50%",
              width: "36px",
              height: "36px",
              fontSize: scaledStudentFont(23),
              cursor: "pointer",
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
              lineHeight: 1,
            }}
          >
            ×
          </button>
        </div>

        <div
          style={{
            marginTop: "16px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <StatusBadge
            status={normalizeStatus(transaction.status)}
            large
          />

          {onViewReceipt && (
            <button
              type="button"
              onClick={onViewReceipt}
              style={{
                border: "1px solid #c9dce8",
                background: "#eef6fb",
                color: "#1e6896",
                borderRadius: "10px",
                padding: "8px 14px",
                fontSize: scaledStudentFont(13),
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {t("🧾 View receipt")}
            </button>
          )}
        </div>

        {/* CANCEL REQUEST — only while not yet paid */}

        {cancelDone && (
          <div
            role="status"
            style={{
              marginTop: "16px",
              padding: "12px 14px",
              borderRadius: "12px",
              background: "#eef6f0",
              border: "1px solid #cfe3d4",
              color: "#2e602e",
              fontSize: scaledStudentFont(13),
              fontWeight: 600,
            }}
          >
            {t("Your request has been cancelled.")}
          </div>
        )}

        {canCancel && !cancelDone && (
          <div
            style={{
              marginTop: "16px",
              padding: "14px",
              borderRadius: "14px",
              background: "#fff7f6",
              border: "1px solid #f3d6d2",
            }}
          >
            {!confirmingCancel ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "12px",
                  flexWrap: "wrap",
                }}
              >
                <div style={{ fontSize: scaledStudentFont(13), color: "#7a4a44" }}>
                  {t("You can still cancel this request because it hasn't been paid yet.")}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmingCancel(true);
                    setCancelError("");
                  }}
                  style={{
                    border: "1px solid #e3a9a1",
                    background: "#ffffff",
                    color: "#b2382b",
                    borderRadius: "10px",
                    padding: "8px 14px",
                    fontSize: scaledStudentFont(13),
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {t("Cancel request")}
                </button>
              </div>
            ) : (
              <div style={{ display: "grid", gap: "10px" }}>
                <div
                  style={{
                    fontSize: scaledStudentFont(14),
                    fontWeight: 700,
                    color: "#7a2a20",
                  }}
                >
                  {t("Cancel this request?")}
                </div>
                <div style={{ fontSize: scaledStudentFont(13), color: "#7a4a44" }}>
                  {t("This can't be undone. You'll need to submit a new request if you change your mind.")}
                </div>
                <label
                  style={{
                    display: "grid",
                    gap: "6px",
                    fontSize: scaledStudentFont(12),
                    color: "#7a4a44",
                  }}
                >
                  {t("Reason (optional)")}
                  <textarea
                    value={cancelReason}
                    onChange={(event) => setCancelReason(event.target.value)}
                    rows={2}
                    maxLength={300}
                    placeholder={t("e.g. I no longer need this document")}
                    style={{
                      font: "inherit",
                      fontSize: scaledStudentFont(13),
                      padding: "8px 10px",
                      borderRadius: "10px",
                      border: "1px solid #e3c4bf",
                      resize: "vertical",
                    }}
                  />
                </label>
                {cancelError && (
                  <div
                    role="alert"
                    style={{
                      fontSize: scaledStudentFont(13),
                      color: "#b2382b",
                      fontWeight: 600,
                    }}
                  >
                    {t(cancelError)}
                  </div>
                )}
                <div
                  style={{
                    display: "flex",
                    gap: "8px",
                    justifyContent: "flex-end",
                    flexWrap: "wrap",
                  }}
                >
                  <button
                    type="button"
                    disabled={cancelBusy}
                    onClick={() => {
                      setConfirmingCancel(false);
                      setCancelError("");
                    }}
                    style={{
                      border: "1px solid #d5e1d8",
                      background: "#ffffff",
                      color: "#2e602e",
                      borderRadius: "10px",
                      padding: "8px 14px",
                      fontSize: scaledStudentFont(13),
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    {t("Keep request")}
                  </button>
                  <button
                    type="button"
                    disabled={cancelBusy}
                    onClick={handleConfirmCancel}
                    style={{
                      border: 0,
                      background: "#b2382b",
                      color: "#ffffff",
                      borderRadius: "10px",
                      padding: "8px 14px",
                      fontSize: scaledStudentFont(13),
                      fontWeight: 700,
                      cursor: cancelBusy ? "wait" : "pointer",
                      opacity: cancelBusy ? 0.7 : 1,
                    }}
                  >
                    {cancelBusy ? t("Cancelling…") : t("Yes, cancel it")}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {isAlreadyPaid &&
          !cancelDone &&
          ["APPROVED", "PROCESSING", "READY_FOR_PICKUP", "RESCHEDULED"].includes(
            normalizeStatus(transaction.status)
          ) && (
            <div
              style={{
                marginTop: "12px",
                fontSize: scaledStudentFont(12),
                color: "#6f8b7a",
              }}
            >
              {t("This request is already paid, so it can no longer be cancelled. For concerns, message the Registrar Office.")}
            </div>
          )}

        {/* GENERAL INFORMATION */}

        <div style={sectionStyle}>
          <h3 style={{ margin: "0 0 14px", fontSize: scaledStudentFont(15) }}>
            {t("Transaction Information")}
          </h3>

          <div style={gridStyle}>
            <Detail
              label={t("Description")}
              value={transaction.title}
            />

            <Detail
              label={t("Transaction Type")}
              value={t(getKindLabel(transaction.kind))}
            />

            <Detail
              label={t("Student ID")}
              value={
                isDocument
                  ? details.student_id
                  : details.studentId
              }
            />

            <DateDetail
              label={t("Date Created")}
              value={
                isDocument
                  ? details.created_at
                  : details.createdAt
              }
            />

            <DateDetail
              label={t("Last Updated")}
              value={
                isDocument
                  ? details.updated_at
                  : details.updatedAt
              }
            />
          </div>
        </div>

        {/* DOCUMENT REQUEST DETAILS */}

        {isDocument ? (
          <>
            <div style={sectionStyle}>
              <h3 style={{ margin: "0 0 14px", fontSize: scaledStudentFont(15) }}>
                {t("Request Details")}
              </h3>

              <div style={gridStyle}>
                <Detail
                  label={t("Purpose")}
                  value={details.purpose}
                />

                <Detail
                  label={t("Number of Copies")}
                  value={details.number_of_copies}
                />

                <Detail
                  label={t("Request Method")}
                  value={details.request_method}
                />

                <Detail
                  label={t("Requested Date")}
                  value={details.requested_date}
                />

                <Detail
                  label={t("Requested Time")}
                  value={details.requested_time}
                />

                <Detail
                  label={t("Total Amount")}
                  value={
                    details.total_amount != null
                      ? `₱${Number(details.total_amount).toFixed(2)}`
                      : null
                  }
                />



                <Detail
                  label={t("Payment Stub Code")}
                  value={details.payment_stub_code}
                />

                <Detail
                  label={t("Claim Code")}
                  value={details.claim_code}
                />
              </div>
            </div>

            <div style={sectionStyle}>
              <h3 style={{ margin: "0 0 14px", fontSize: scaledStudentFont(15) }}>
                {t("Processing Information")}
              </h3>

              <div style={gridStyle}>
                <DateDetail
                  label={t("Submitted At")}
                  value={details.submitted_at}
                />

                <DateDetail
                  label={t("Payment Confirmed At")}
                  value={details.payment_confirmed_at}
                />

                <Detail
                  label={t("Payment Confirmed By")}
                  value={details.payment_confirmed_by}
                />

                <DateDetail
                  label={t("Approved At")}
                  value={details.approved_at}
                />

                <Detail
                  label={t("Approved By")}
                  value={
                    details.approved_by_name ||
                    details.approved_by
                  }
                />

                <DateDetail
                  label={t("Processing Started At")}
                  value={details.processing_started_at}
                />

                <Detail
                  label={t("Processing Started By")}
                  value={
                    details.processing_started_by_name ||
                    details.processing_started_by
                  }
                />

                <DateDetail
                  label={t("Ready for Pickup At")}
                  value={details.ready_for_pickup_at}
                />

                <Detail
                  label={t("Ready for Pickup By")}
                  value={
                    details.ready_for_pickup_by_name ||
                    details.ready_for_pickup_by
                  }
                />
              </div>
            </div>
          </>
        ) : (
          <>
            {/* ITEM RESERVATION DETAILS */}

            <div style={sectionStyle}>
              <h3 style={{ margin: "0 0 14px", fontSize: scaledStudentFont(15) }}>
                {t("Reservation Details")}
              </h3>

              <div style={gridStyle}>
                <Detail
                  label={t("Full Name")}
                  value={details.fullName}
                />

                <Detail
                  label={t("Mobile Number")}
                  value={details.mobileNumber}
                />

                <Detail
                  label={t("Program")}
                  value={details.program}
                />

                <Detail
                  label={t("Pickup Date")}
                  value={details.pickupDate}
                />

                <Detail
                  label={t("Claim Stub ID")}
                  value={details.claimStubId}
                />

                <Detail
                  label={t("Total Amount")}
                  value={
                    details.totalAmount != null
                      ? `₱${Number(details.totalAmount).toFixed(2)}`
                      : null
                  }
                />

                <DateDetail
                  label={t("Payment Confirmed At")}
                  value={details.payment_confirmed_at}
                />

                <Detail
                  label={t("Payment Confirmed By")}
                  value={details.payment_confirmed_by}
                />

                <DateDetail
                  label={t("Claimed At")}
                  value={details.claimedAt}
                />
              </div>
            </div>

            {/* RESERVED ITEMS */}

            {items.length > 0 && (
              <div style={sectionStyle}>
                <h3 style={{ margin: "0 0 14px", fontSize: scaledStudentFont(15) }}>
                  {t("Reserved Items")}
                </h3>

                <div style={{ display: "grid", gap: "10px" }}>
                  {items.map((item: any, index: number) => (
                    <div
                      key={`${item.inventoryId || item.itemName || "item"}-${index}`}
                      style={{
                        padding: "13px",
                        border: "1px solid #e1eae2",
                        borderRadius: "10px",
                      }}
                    >
                      <strong
                        style={{
                          display: "block",
                          marginBottom: "8px",
                        }}
                      >
                        {item.itemName || t("Reserved Item")}
                      </strong>

                      <div style={gridStyle}>
                        <Detail
                          label={t("Size")}
                          value={item.size}
                        />

                        <Detail
                          label={t("Quantity")}
                          value={item.quantity}
                        />

                        <Detail
                          label={t("Unit Price")}
                          value={
                            item.price != null
                              ? `₱${Number(item.price).toFixed(2)}`
                              : null
                          }
                        />

                        <Detail
                          label="Subtotal"
                          value={
                            item.subtotal != null
                              ? `₱${Number(item.subtotal).toFixed(2)}`
                              : null
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            marginTop: "24px",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              border: 0,
              borderRadius: "11px",
              padding: "11px 20px",
              background: "linear-gradient(125deg, #2e602e, #42a76f)",
              color: "white",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {t("Close")}
          </button>
        </div>
      </section>
    </div>
  );
}

/* =========================================
   DATE FORMATTER
========================================= */

function formatTransactionDate(value: unknown, locale = "en-PH"): string {
  if (value === undefined || value === null || value === "") {
    return "";
  }

  let date: Date;

  const timestamp = value as {
    toDate?: () => Date;
    seconds?: number;
  };

  if (value instanceof Date) {
    date = value;
  } else if (typeof timestamp?.toDate === "function") {
    date = timestamp.toDate();
  } else if (typeof timestamp?.seconds === "number") {
    date = new Date(timestamp.seconds * 1000);
  } else {
    date = new Date(value as string | number);
  }

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return date.toLocaleString(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/* =========================================
   NOTIFICATION PAGE
========================================= */

function NotificationPage({
  notifications,
  loading,
  studentId,
  onNotificationClick,
  onReadAll,
}: {
  notifications: AppNotification[];
  loading: boolean;
  studentId: string;
  onNotificationClick: (
    notification: AppNotification
  ) => Promise<void>;
  onReadAll: () => void;
}) {
  const { language, t } = useStudentTranslation();
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "unread">("all");

  const isUnread = (notification: AppNotification) =>
    !notification.readBy.includes(studentId);

  const unreadCount = notifications.filter(isUnread).length;
  const visible =
    filter === "unread" ? notifications.filter(isUnread) : notifications;
  const groups = groupNotifications(visible);

  return (
    <>
      <section className="sdx-panel sdx-nt">
        {loading ? (
          <DashboardLoading />
        ) : notifications.length === 0 ? (
          <EmptyWidget
            icon="bell"
            title={t("You're all caught up")}
            text={t("New updates will appear here.")}
          />
        ) : (
          <>
            <div className="sdx-nt__bar">
              <div className="sdx-nt__tabs" role="tablist" aria-label={t("Filter notifications")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter === "all"}
                  className={filter === "all" ? "is-active" : ""}
                  onClick={() => setFilter("all")}
                >
                  {t("All")}{" "} <span>{notifications.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter === "unread"}
                  className={filter === "unread" ? "is-active" : ""}
                  onClick={() => setFilter("unread")}
                >
                  {t("Unread")}{" "} <span>{unreadCount}</span>
                </button>
              </div>

              <button
                type="button"
                className="sdx-nt__readall"
                onClick={onReadAll}
                disabled={unreadCount === 0}
              >
                <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                  <path
                    d="m2 12 5 5L18 6m-6 11 1 1L22 9"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {t("Read All")}
              </button>
            </div>

            {groups.length === 0 ? (
              <div className="sdx-nt__empty">
                <Icon name="bell" size={22} />
                <strong>{t("No unread notifications")}</strong>
                <span>{t("You've read everything. Nice!")}</span>
              </div>
            ) : (
              groups.map((group) => (
                <div className="sdx-nt__group" key={group.label}>
                  <h2 className="sdx-nt__day">
                    <span>{t(group.label)}</span>
                    <small>{group.items.length}</small>
                  </h2>

                  <ul className="sdx-nt__list">
                    {group.items.map((notification) => {
                      const unread = isUnread(notification);
                      const open = openId === notification.id;
                      const look = notificationLook(notification);
                      const copy = studentNotificationCopy(notification, language);

                      return (
                        <li key={notification.id}>
                          <button
                            type="button"
                            className={`sdx-nt__item tone-${look.tone} ${unread ? "is-unread" : ""} ${open ? "is-open" : ""}`}
                            aria-expanded={open}
                            onClick={() => {
                              setOpenId(open ? null : notification.id);
                              void onNotificationClick(notification);
                            }}
                          >
                            <span className="sdx-nt__icon" aria-hidden="true">
                              <Icon name={look.icon} size={17} />
                            </span>

                            <span className="sdx-nt__body">
                              <span className="sdx-nt__head">
                                <strong>{copy.title}</strong>
                                <small>
                                  {notificationTime(notification.createdAt, group.label, language)}
                                </small>
                              </span>
                              <span className="sdx-nt__text">
                                {copy.message}
                              </span>
                            </span>

                            <span className="sdx-nt__side" aria-hidden="true">
                              {unread && <span className="sdx-nt__dot" />}
                              <svg
                                className="sdx-nt__chevron"
                                viewBox="0 0 24 24"
                                width="16"
                                height="16"
                              >
                                <path
                                  d="m6 9 6 6 6-6"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))
            )}
          </>
        )}
      </section>
    </>
  );
}

/* Icon and colour for each kind of notification. */
function notificationLook(notification: AppNotification): {
  icon: string;
  tone: "blue" | "green" | "sun" | "red" | "sky";
} {
  switch (notification.type) {
    case "CANCELLED":
      return { icon: "ticket", tone: "red" };
    case "RESCHEDULED":
      return { icon: "calendar", tone: "sun" };
    case "REMINDER":
      return { icon: "clock", tone: "sun" };
    case "GROUP_REQUEST":
    case "GROUP_RESPONSE":
      return { icon: "users", tone: "green" };
    case "STOCK":
      return { icon: "bag", tone: "sky" };
    case "STATUS":
    case "SUBMITTED":
      return notification.kind === "ITEM"
        ? { icon: "bag", tone: "blue" }
        : { icon: "file", tone: "blue" };
    default:
      return { icon: "bell", tone: "blue" };
  }
}

type NotificationGroupLabel = "Today" | "Yesterday" | "This Week" | "Earlier";

/* Sort newest first, then split into Today / Yesterday / This Week / Earlier. */
function groupNotifications(items: AppNotification[]) {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  const day = 24 * 60 * 60 * 1000;

  const order: NotificationGroupLabel[] = ["Today", "Yesterday", "This Week", "Earlier"];
  const buckets = new Map<NotificationGroupLabel, AppNotification[]>();

  [...items]
    .sort(
      (a, b) =>
        (toDate(b.createdAt)?.getTime() ?? Date.now()) -
        (toDate(a.createdAt)?.getTime() ?? Date.now())
    )
    .forEach((item) => {
      // A just-written notification has no server time yet: treat it as now.
      const time = toDate(item.createdAt)?.getTime() ?? Date.now();
      const label: NotificationGroupLabel =
        time >= today
          ? "Today"
          : time >= today - day
            ? "Yesterday"
            : time >= today - 6 * day
              ? "This Week"
              : "Earlier";

      buckets.set(label, [...(buckets.get(label) ?? []), item]);
    });

  return order
    .filter((label) => buckets.has(label))
    .map((label) => ({ label, items: buckets.get(label)! }));
}

/* "11 minutes ago" today, "Yesterday, 2:14pm", then "Wednesday, 12:21pm" / "Nov 3, 9:05am". */
function notificationTime(value: unknown, group: NotificationGroupLabel, language: StudentLanguage) {
  const date = toDate(value);
  const locale = studentLocale(language);

  if (group === "Today" || !date) {
    return language === "en" ? timeAgo(value) : formatFilipinoRelative(date?.getTime() ?? Date.now(), Date.now());
  }

  const time = date
    .toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    .replace(/\s/g, "")
    .toLowerCase();

  if (group === "Yesterday") return `${studentText(language, "Yesterday")}, ${time}`;

  if (group === "This Week") {
    return `${date.toLocaleDateString(locale, { weekday: "long" })}, ${time}`;
  }

  return `${date.toLocaleDateString(locale, { month: "short", day: "numeric" })}, ${time}`;
}

/* =========================================
   EMPTY WIDGET
========================================= */

function EmptyWidget({
  icon,
  title,
  text,
}: {
  icon: string;
  title: string;
  text: string;
}) {
  return (
    <div className="sdx-empty">
      <span className="sdx-empty__icon">
        <Icon name={icon} size={20} />
      </span>

      <span>
        <strong>{title}</strong>
        <small>{text}</small>
      </span>
    </div>
  );
}

/* =========================================
   LOADING
========================================= */

function DashboardLoading() {
  const { t } = useStudentTranslation();
  return (
    <div className="sdx-loading" role="status">
      <span className="sdx-spinner" />
      <span>{t("Loading...")}</span>
    </div>
  );
}

/* =========================================
   STATUS BADGE
========================================= */

const GREEN_STATUSES = [
  "APPROVED",
  "PAID",
  "READY_FOR_PICKUP",
  "CLAIMED",
  "COMPLETED",
];

const BLUE_STATUSES = ["PROCESSING", "RESCHEDULED"];

const RED_STATUSES = [
  "REJECTED",
  "DECLINED",
  "CANCELLED",
  "CANCELED",
  "SHREDDED",
  "EXPIRED",
  "FAILED",
];

function StatusBadge({
  status,
  large = false,
}: {
  status: string;
  large?: boolean;
}) {
  const { t } = useStudentTranslation();
  const tone = GREEN_STATUSES.includes(status)
    ? "green"
    : BLUE_STATUSES.includes(status)
      ? "blue"
      : RED_STATUSES.includes(status)
        ? "red"
        : "sun";

  return (
    <span
      className={`sdx-badge sdx-badge--${tone} ${large ? "sdx-badge--large" : ""}`}
    >
      {t(toTitle(status.replace(/_/g, " ")))}
    </span>
  );
}

/* =========================================
   HELPERS
========================================= */

/* A payment counts once the Cashier confirmed it. */
function isPaidTransaction(transaction: StudentTransaction): boolean {
  const details = transaction.details || {};

  return (
    normalizeStatus(transaction.payment_status) === "PAID" ||
    Boolean(details.payment_confirmed_at) ||
    (transaction.kind === "ITEM" &&
      normalizeStatus(transaction.status) === "PAID")
  );
}

function toReceipt(
  transaction: StudentTransaction,
  studentName: string,
  studentId: string
): ReceiptData {
  const details = transaction.details || {};
  const items = Array.isArray(details.items) ? details.items : [];

  return {
    kind: transaction.kind,
    receiptNumber: String(
      details.receipt_number ||
        details.payment_stub_code ||
        details.paymentCode ||
        ""
    ),
    referenceId: transaction.id,
    requestId:
      transaction.kind === "DOCUMENT"
        ? String(details.request_id || transaction.id)
        : undefined,
    paidAt: details.payment_confirmed_at,
    amount: Number(
      details.amount_paid ?? details.total_amount ?? details.totalAmount ?? 0
    ),
    cashierName: details.payment_confirmed_by_name
      ? String(details.payment_confirmed_by_name)
      : undefined,
    paymentStubCode: String(
      details.payment_stub_code || details.paymentCode || ""
    ) || undefined,
    claimCode: transaction.claimCode || undefined,
    studentName,
    studentId,
    hostId: details.student_id ? String(details.student_id) : undefined,
    requestMethod: details.request_method ? String(details.request_method) : undefined,
    lines:
      transaction.kind === "ITEM"
        ? items.map((item: any) => {
            const quantity = Number(item.quantity || 1);
            const price = Number(item.price || 0);

            return {
              label: String(item.itemName || "Item"),
              detail: `${item.size ? `Size ${item.size} · ` : ""}${quantity} × ₱${price.toFixed(2)}`,
              amount: quantity * price,
            };
          })
        : undefined,
  };
}

function getKindLabel(kind: StudentTransaction["kind"]) {
  return kind === "DOCUMENT"
    ? "Document Request"
    : "Item Reservation";
}

/* Latest change on a request / reservation: the newest of every
   timestamp staff or the student may have set on it. (Some status
   changes don't touch updated_at, so we look at all of them.) */
const UPDATE_TIME_FIELDS = [
  "updated_at",
  "updatedAt",
  "created_at",
  "createdAt",
  "submitted_at",
  "approved_at",
  "approvedAt",
  "payment_confirmed_at",
  "processing_started_at",
  "ready_for_pickup_at",
  "claiming_schedule_assigned_at",
  "rescheduled_at",
  "claimedAt",
  "claimed_at",
  "cancelled_at",
  "cancelledAt",
  "declined_at",
];

function latestUpdateTime(transaction: StudentTransaction): number {
  const details = transaction.details || {};
  let latest = getTime(transaction.createdAt);

  for (const field of UPDATE_TIME_FIELDS) {
    latest = Math.max(latest, getTime(details[field]));
  }

  return latest;
}

function formatRelative(time: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function formatFilipinoRelative(time: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  if (minutes < 1) return studentText("fil", "just now");
  if (minutes < 60) return `${minutes} minuto ang nakalipas`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} oras ang nakalipas`;
  return `${Math.floor(minutes / 1440)} araw ang nakalipas`;
}

/** Refresh the relative update time every minute. */
function LastUpdated({ time }: { time: number }) {
  const { language, t } = useStudentTranslation();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const date = new Date(time);
  const relative = language === "fil" ? formatFilipinoRelative(time, now) : formatRelative(time, now);

  return (
    <p className="sdx-tl__updated">
      <Icon name="clock" size={15} />
      <span>{t("Latest update:")}</span>
      <time dateTime={date.toISOString()}>
        {relative}
      </time>
    </p>
  );
}

function getTime(value: unknown): number {
  if (!value) return 0;

  const firebaseValue = value as {
    toDate?: () => Date;
    seconds?: number;
  };

  if (typeof firebaseValue.toDate === "function") {
    return firebaseValue.toDate().getTime();
  }

  if (typeof firebaseValue.seconds === "number") {
    return firebaseValue.seconds * 1000;
  }

  const date = new Date(value as string | number);

  return Number.isNaN(date.getTime())
    ? 0
    : date.getTime();
}

function toTitle(value: string): string {
  const lower = value.toLowerCase();

  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function getInitials(name: string): string {
  const clean = name.includes("@") ? name.split("@")[0] : name;

  const parts = clean
    .split(/[\s._-]+/)
    .filter(Boolean);

  if (parts.length === 0) return "ST";

  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }

  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getDayNumber(date: string): string {
  if (!date) return "—";

  const parsed = new Date(`${date}T00:00:00`);

  return Number.isNaN(parsed.getTime())
    ? "—"
    : String(parsed.getDate());
}

function getMonthName(date: string, language: StudentLanguage): string {
  if (!date) return "";

  const parsed = new Date(`${date}T00:00:00`);

  return Number.isNaN(parsed.getTime())
    ? ""
    : parsed.toLocaleDateString(language === "fil" ? "fil-PH" : "en-US", {
      month: "short",
    });
}

/* =========================================
   ICONS
========================================= */

/*
 * Layered flat icons: a solid front shape, a lighter shape tucked behind
 * it (same colour, lower opacity) and small white details, so every
 * icon reads as two overlapping pieces. Colour comes from currentColor.
 */
function Icon({
  name,
  size = 20,
}: {
  name: string;
  size?: number;
}) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "currentColor",
    stroke: "none",
    "aria-hidden": true as const,
  };

  /* the lighter back layer */
  const soft = { opacity: 0.42 };
  /* white details drawn on top */
  const white = {
    fill: "none",
    stroke: "#fff",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  /* thick solid strokes for the line-only icons */
  const bold = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  switch (name) {
    case "compass":
      return (
        <svg {...common}>
          <circle {...soft} cx="12" cy="12" r="9.5" />
          <path d="M16.6 7.4 13.9 13.9 7.4 16.6l2.7-6.5z" />
          <circle cx="12" cy="12" r="1.3" fill="#fff" />
        </svg>
      );

    case "menu":
      return (
        <svg {...common}>
          <path {...bold} d="M4.5 6.5h15M4.5 17.5h15" />
          <path {...bold} {...soft} d="M4.5 12h10" />
        </svg>
      );

    case "chevron-up":
      return (
        <svg {...common}>
          <path {...bold} d="m6.5 15 5.5-5.5 5.5 5.5" />
        </svg>
      );

    case "bell":
      return (
        <svg {...common}>
          <circle {...soft} cx="12" cy="19" r="3" />
          <path d="M12 2.8a1.4 1.4 0 0 1 1.4 1.4v.4a6 6 0 0 1 4.6 5.8v4l1.7 2.1a.9.9 0 0 1-.7 1.5H5a.9.9 0 0 1-.7-1.5L6 14.4v-4a6 6 0 0 1 4.6-5.8v-.4A1.4 1.4 0 0 1 12 2.8z" />
          <path {...white} d="M9 10.2a3 3 0 0 1 2-2.6" />
        </svg>
      );

    case "file":
      return (
        <svg {...common}>
          <rect {...soft} x="7.5" y="2" width="13" height="16.5" rx="2.6" />
          <rect x="3.5" y="5.5" width="13" height="16.5" rx="2.6" />
          <path {...white} d="M7 11h6M7 14.5h6M7 18h3.5" />
        </svg>
      );

    case "bag":
      return (
        <svg {...common}>
          <path
            {...soft}
            fill="none"
            stroke="currentColor"
            strokeWidth={2.6}
            strokeLinecap="round"
            d="M8.5 9V6.8a3.5 3.5 0 0 1 7 0V9"
          />
          <path d="M6.2 8h11.6a1.5 1.5 0 0 1 1.5 1.4l.8 9.6a2.8 2.8 0 0 1-2.8 3H6.7a2.8 2.8 0 0 1-2.8-3l.8-9.6A1.5 1.5 0 0 1 6.2 8z" />
          <path {...white} d="M9.2 12.5a2.8 2.8 0 0 0 5.6 0" />
        </svg>
      );

    case "ticket":
      return (
        <svg {...common}>
          <path {...soft} d="M15.6 5H19a2.5 2.5 0 0 1 2.5 2.5v2a2.5 2.5 0 0 0 0 5v2A2.5 2.5 0 0 1 19 19h-3.4z" />
          <path d="M5 5h9v14H5a2.5 2.5 0 0 1-2.5-2.5v-2a2.5 2.5 0 0 0 0-5v-2A2.5 2.5 0 0 1 5 5z" />
          <path {...white} d="m8.25 9.6.7 1.5 1.6.2-1.2 1.1.3 1.6-1.4-.8-1.4.8.3-1.6-1.2-1.1 1.6-.2z" strokeWidth={1.2} fill="#fff" />
        </svg>
      );

    case "calendar":
      return (
        <svg {...common}>
          <rect {...soft} x="3" y="4.5" width="18" height="17" rx="3.2" />
          <path d="M6.2 4.5h11.6A3.2 3.2 0 0 1 21 7.7V10H3V7.7a3.2 3.2 0 0 1 3.2-3.2z" />
          <rect x="6.6" y="2" width="2.4" height="5" rx="1.2" />
          <rect x="15" y="2" width="2.4" height="5" rx="1.2" />
          <rect x="6.5" y="13.2" width="4" height="4" rx="1.2" />
        </svg>
      );

    case "queue":
      return (
        <svg {...common}>
          <rect {...soft} x="3" y="13.5" width="18" height="7.5" rx="2.6" />
          <rect x="3" y="3" width="18" height="8" rx="2.6" />
          <path {...white} d="M7 7h3.5M13.5 7h3.5" />
        </svg>
      );

    case "clock":
      return (
        <svg {...common}>
          <rect {...soft} x="10" y="10" width="12" height="12" rx="3.2" />
          <circle cx="10.5" cy="10.5" r="8" />
          <path {...white} d="M10.5 6.6v4l2.6 1.6" />
        </svg>
      );

    case "users":
      return (
        <svg {...common}>
          <circle {...soft} cx="16.5" cy="7.6" r="3.2" />
          <path {...soft} d="M16.5 12.6a6 6 0 0 1 6 6v.9a1.3 1.3 0 0 1-1.3 1.3h-4.4z" />
          <circle cx="9" cy="8" r="3.8" />
          <path d="M9 13.2a7 7 0 0 1 7 7v.2a1.3 1.3 0 0 1-1.3 1.3H3.3A1.3 1.3 0 0 1 2 20.4v-.2a7 7 0 0 1 7-7z" />
        </svg>
      );

    case "grid":
      return (
        <svg {...common}>
          <rect {...soft} x="5" y="9" width="14" height="12.5" rx="2.6" />
          <path d="M11.2 3.1a1.3 1.3 0 0 1 1.6 0l7.9 6.4a1 1 0 0 1-.6 1.8H3.9a1 1 0 0 1-.6-1.8z" />
          <rect x="9.8" y="14.5" width="4.4" height="7" rx="1.6" />
          <circle cx="12" cy="8" r="1.1" fill="#fff" />
        </svg>
      );

    case "help":
      return (
        <svg {...common}>
          <rect {...soft} x="9" y="2" width="13" height="13" rx="3.4" />
          <circle cx="10" cy="14" r="8" />
          <path {...white} strokeWidth={2} d="M7.9 12.2a2.2 2.2 0 0 1 4.2.7c0 1.3-2.1 1.5-2.1 2.9" />
          <circle cx="10" cy="18.4" r="1.05" fill="#fff" />
        </svg>
      );

    case "chat":
      return (
        <svg {...common}>
          <path {...soft} d="M16.5 10.5a5.5 5.5 0 0 1 4.6 8.5l.8 2.6-2.8-.8a5.5 5.5 0 1 1-2.6-10.3z" />
          <path d="M10 2.5a7.5 7.5 0 1 1-3.9 13.9l-3.6 1.1 1.1-3.5A7.5 7.5 0 0 1 10 2.5z" />
          <path {...white} d="M7 9h6M7 12.2h3.8" />
        </svg>
      );

    case "support":
      return (
        <svg {...common}>
          <path
            {...soft}
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            d="M4 12.5V11a8 8 0 0 1 16 0v1.5"
          />
          <rect {...soft} x="1.8" y="11" width="4" height="7.5" rx="2" />
          <rect {...soft} x="18.2" y="11" width="4" height="7.5" rx="2" />
          <rect x="5" y="7.5" width="14" height="14" rx="4" />
          <path {...white} d="M7.8 14.5h2l1.3-2.4 1.8 4.8 1.3-2.4h2" />
        </svg>
      );

    case "user":
      return (
        <svg {...common}>
          <path {...soft} d="M12 12.5a7.8 7.8 0 0 1 7.8 7.8v.2a1.5 1.5 0 0 1-1.5 1.5H5.7a1.5 1.5 0 0 1-1.5-1.5v-.2a7.8 7.8 0 0 1 7.8-7.8z" />
          <circle cx="12" cy="8.2" r="4.6" />
          <path {...white} d="M10.2 9.4a2.3 2.3 0 0 0 3.6 0" />
        </svg>
      );

    case "sliders":
      return (
        <svg {...common}>
          <rect {...soft} x="2.5" y="5.6" width="19" height="2.8" rx="1.4" />
          <rect {...soft} x="2.5" y="15.6" width="19" height="2.8" rx="1.4" />
          <circle cx="9" cy="7" r="3.6" />
          <circle cx="15" cy="17" r="3.6" />
          <circle cx="9" cy="7" r="1.2" fill="#fff" />
          <circle cx="15" cy="17" r="1.2" fill="#fff" />
        </svg>
      );

    case "activity":
      return (
        <svg {...common}>
          <rect {...soft} x="2.5" y="2.5" width="19" height="19" rx="5" />
          <path {...bold} strokeWidth={2.4} d="M5.5 12h2.8l2-4.5 3.4 9 2-4.5h2.8" />
        </svg>
      );

    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
        </svg>
      );
  }
}
/* function DefaultProfilePicture({ size = 36 }: { size?: number }) {
  return (
    <div
      className="header-profile-placeholder"
      style={{ width: size, height: size }}
      aria-label="Default profile picture"
    >
      <svg
        viewBox="0 0 40 40"
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <circle cx="20" cy="20" r="20" fill="#E5E7EB" />
        <circle cx="20" cy="14" r="7" fill="#9CA3AF" />
        <path
          d="M7 35C7 27.82 12.82 22 20 22C27.18 22 33 27.82 33 35"
          fill="#9CA3AF"
        />
      </svg>
    </div>
  );
} */
