
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
  type DocumentData,
  type DocumentReference,
  type QuerySnapshot,
} from "firebase/firestore";

import { db } from "../../../firebase";
import {
  GroupBadge,
  GroupParticipantList,
  isGroupRequest,
  useGroupParticipants,
} from "../../components/group/GroupParticipants";
import "./CashierDashboard.css";
import { manilaDateKey } from "../../services/dailyRequestCapacity";
import { useDetailsFor } from "../../services/detailLookup";

type CashierDashboardProps = {
  account: {
    name?: string;
    email?: string;
    firebaseUid?: string;
  };
};

type StudentInfo = {
  firstName?: string;
  middleName?: string;
  lastName?: string;
  suffix?: string;
  email?: string;
  student_id?: string;
  contactNumber?: string;
  campus?: string;
  college?: string;
  program?: string;
  yearLevel?: string;
  section?: string;
  semester?: string;
};

type PaymentRecord = {
  id: string;
  recordType: "Document Request" | "Item Reservation";

  request_id?: string;
  reservationId?: string;
  /** "WITH_OTHERS" for a group document request. */
  request_method?: string;

  payment_stub_code?: string;
  paymentCode?: string;
  payment_status?: string;

  claim_code?: string;
  claimStubId?: string;

  student_id?: string;
  studentId?: string;
  fullName?: string;
  name?: string;

  total_amount?: number;
  totalAmount?: number;

  status?: string;

  created_at?: Timestamp | Date | null;
createdAt?: Timestamp | Date | null;
payment_confirmed_at?: Timestamp | Date | null;
updated_at?: Timestamp | Date | null;
updatedAt?: Timestamp | Date | null;

  studentInfo?: StudentInfo;
};

type DocumentDetailRecord = {
  id: string;
  request_id?: string;
  document_type?: string;
  custom_document_name?: string | null;
  quantity?: number;
  unit_price?: number | null;
  subtotal?: number | null;
};

const generateCode = (prefix: string) => {
  const characters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const randomValues = new Uint32Array(6);

  crypto.getRandomValues(randomValues);

  const suffix = Array.from(
    randomValues,
    (value) => characters[value % characters.length]
  ).join("");

  return `${prefix}-${Date.now()}-${suffix}`;
};
const getDateValue = (
  date?: Timestamp | Date | null
): number => {
  if (!date) return 0;

  if (date instanceof Timestamp) {
    return date.toMillis();
  }

  if (date instanceof Date) {
    return date.getTime();
  }

  return 0;
};

// Format Firestore timestamps for the cashier dashboard.
const formatDateTime = (date?: Timestamp | Date | null): string => {
  const milliseconds = getDateValue(date);

  if (!milliseconds) return "—";

  return new Date(milliseconds).toLocaleString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
};

// Oldest created first
const sortByCreatedAt = (
  a: PaymentRecord,
  b: PaymentRecord
) => {
  const dateA = getDateValue(a.created_at || a.createdAt);
  const dateB = getDateValue(b.created_at || b.createdAt);

  if (!dateA && !dateB) return 0;
  if (!dateA) return 1;
  if (!dateB) return -1;

  return dateA - dateB;
};

// Newest payment first
const sortByPaymentDate = (
  a: PaymentRecord,
  b: PaymentRecord
) => {
  const dateA = getDateValue(a.payment_confirmed_at);
  const dateB = getDateValue(b.payment_confirmed_at);

  if (!dateA && !dateB) return 0;
  if (!dateA) return 1;
  if (!dateB) return -1;

  return dateB - dateA;
};
const DAY_MS = 24 * 60 * 60 * 1000;
/** Payment History shows payments confirmed in this many days. */
const HISTORY_DAYS = 30;

const nextWeekdayKey = (dateKey: string, offset: number) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + offset));
  return {
    key: `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`,
    weekday: date.getUTCDay(),
  };
};

const studentIdOf = (payment: PaymentRecord) =>
  String(payment.student_id || payment.studentId || "").trim();

const recordKey = (payment: PaymentRecord) => `${payment.recordType}-${payment.id}`;

const withStudentInfo = (
  payment: PaymentRecord,
  accounts: Map<string, StudentInfo>
): PaymentRecord => ({
  ...payment,
  studentInfo: accounts.get(studentIdOf(payment).toUpperCase()),
});

function CashierDashboard({ account }: CashierDashboardProps) {
  // Raw records from Firestore; student details are attached below.
  const [unpaidDocuments, setUnpaidDocuments] = useState<PaymentRecord[]>([]);
  const [unpaidReservations, setUnpaidReservations] = useState<PaymentRecord[]>([]);
  const [paidRecords, setPaidRecords] = useState<PaymentRecord[]>([]);

  /* Student accounts, keyed by upper-case student ID. Only the students
     in the lists are loaded, once each, instead of every account. */
  const [accounts, setAccounts] = useState<Map<string, StudentInfo>>(new Map());
  const requestedAccounts = useRef(new Set<string>());

  /* Payments confirmed on this screen. Their rows leave the unpaid list
     at once, without waiting for the database to answer. */
  const [confirmedKeys, setConfirmedKeys] = useState<Set<string>>(new Set());

  /* The payment waiting for the cashier's confirmation in the dialog. */
  const [confirmTarget, setConfirmTarget] = useState<PaymentRecord | null>(null);
  const [otherPrices, setOtherPrices] = useState<Record<string, string>>({});

  const [activeTab, setActiveTab] = useState<
    "documents" | "reservations" | "history"
  >("documents");

  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState("");
  const [message, setMessage] = useState("");

  const [selectedPayment, setSelectedPayment] =
  useState<PaymentRecord | null>(null);

  const isPaid = (payment: PaymentRecord) =>
    payment.recordType === "Document Request"
      ? payment.payment_status?.toUpperCase() === "PAID"
      : payment.status?.toUpperCase() === "PAID";
  
  /*
   * Live sync. Each listener asks only for the records this screen
   * shows, not whole collections, so the screen stays fast as records
   * pile up and many students submit at once:
   *   - document requests that are submitted (waiting for payment);
   *   - item reservations that are Pending (waiting for payment);
   *   - anything paid in the last HISTORY_DAYS days (Payment History).
   */
  useEffect(() => {
    setLoading(true);
    setMessage("");

    const historySince = Timestamp.fromMillis(Date.now() - HISTORY_DAYS * DAY_MS);

    let approvedDocs: QuerySnapshot<DocumentData> | null = null;
    let pendingReservations: QuerySnapshot<DocumentData> | null = null;
    let paidDocs: QuerySnapshot<DocumentData> | null = null;
    let paidReservations: QuerySnapshot<DocumentData> | null = null;

    const toRecords = (
      snapshot: QuerySnapshot<DocumentData>,
      recordType: PaymentRecord["recordType"]
    ) =>
      snapshot.docs.map(
        (item) => ({ id: item.id, ...item.data(), recordType }) as PaymentRecord
      );

    const update = () => {
      if (!approvedDocs || !pendingReservations || !paidDocs || !paidReservations) {
        return;
      }

      setUnpaidDocuments(
        toRecords(approvedDocs, "Document Request")
          .filter((item) => !isPaid(item))
          .sort(sortByCreatedAt)
      );

      setUnpaidReservations(
        toRecords(pendingReservations, "Item Reservation")
          .filter((item) => !isPaid(item))
          .sort(sortByCreatedAt)
      );

      setPaidRecords(
        [
          ...toRecords(paidDocs, "Document Request"),
          ...toRecords(paidReservations, "Item Reservation"),
        ]
          .filter(isPaid)
          .sort(sortByPaymentDate)
      );

      setLoading(false);
    };

    const handleError = (error: Error) => {
      console.error("Cashier real-time sync error:", error);
      setMessage("Unable to synchronize payment records. Please check your connection.");
      setLoading(false);
    };

    const unsubscribers = [
      onSnapshot(
        query(
          collection(db, "document_requests"),
          where("status", "in", ["PENDING", "APPROVED"]),
        ),
        (snapshot) => {
          approvedDocs = snapshot;
          update();
        },
        handleError
      ),
      onSnapshot(
        query(
          collection(db, "itemReservations"),
          // Reservations go straight to Pending; "Unpaid" is the older
          // name for the same stage, kept so those can still be paid.
          where("status", "in", [
            "Pending",
            "PENDING",
            "pending",
            "Unpaid",
            "UNPAID",
            "unpaid",
          ])
        ),
        (snapshot) => {
          pendingReservations = snapshot;
          update();
        },
        handleError
      ),
      onSnapshot(
        query(
          collection(db, "document_requests"),
          where("payment_confirmed_at", ">=", historySince)
        ),
        (snapshot) => {
          paidDocs = snapshot;
          update();
        },
        handleError
      ),
      onSnapshot(
        query(
          collection(db, "itemReservations"),
          where("payment_confirmed_at", ">=", historySince)
        ),
        (snapshot) => {
          paidReservations = snapshot;
          update();
        },
        handleError
      ),
    ];

    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, []);

  /* Load the accounts of students in the lists that aren't loaded yet. */
  useEffect(() => {
    const ids = [
      ...new Set(
        [...unpaidDocuments, ...unpaidReservations, ...paidRecords]
          .map(studentIdOf)
          .filter((id) => id && !requestedAccounts.current.has(id.toUpperCase()))
      ),
    ];
    if (ids.length === 0) return;
    ids.forEach((id) => requestedAccounts.current.add(id.toUpperCase()));

    // Stored IDs may differ in letter case, so ask for both spellings.
    const lookups = [...new Set(ids.flatMap((id) => [id, id.toUpperCase()]))];
    const batches: string[][] = [];
    for (let index = 0; index < lookups.length; index += 30) {
      batches.push(lookups.slice(index, index + 30));
    }

    void Promise.all(
      batches.map((batch) =>
        getDocs(query(collection(db, "accounts"), where("student_id", "in", batch)))
      )
    )
      .then((snapshots) => {
        setAccounts((current) => {
          const next = new Map(current);
          snapshots.forEach((snapshot) =>
            snapshot.docs.forEach((accountDoc) => {
              const data = accountDoc.data() as StudentInfo;
              const key = String(data.student_id || "").trim().toUpperCase();
              if (key) next.set(key, data);
            })
          );
          return next;
        });
      })
      .catch((error) => {
        console.warn("Could not load student details:", error);
        // Allow another try the next time the lists change.
        ids.forEach((id) => requestedAccounts.current.delete(id.toUpperCase()));
      });
  }, [unpaidDocuments, unpaidReservations, paidRecords]);

  const documentRequests = useMemo(
    () =>
      unpaidDocuments
        .filter((payment) => !confirmedKeys.has(recordKey(payment)))
        .map((payment) => withStudentInfo(payment, accounts)),
    [unpaidDocuments, confirmedKeys, accounts]
  );

  const itemReservations = useMemo(
    () =>
      unpaidReservations
        .filter((payment) => !confirmedKeys.has(recordKey(payment)))
        .map((payment) => withStudentInfo(payment, accounts)),
    [unpaidReservations, confirmedKeys, accounts]
  );

  const paymentHistory = useMemo(
    () => paidRecords.map((payment) => withStudentInfo(payment, accounts)),
    [paidRecords, accounts]
  );

  const documentDetails = useDetailsFor(
    "document_request_details",
    "request_id",
    [...unpaidDocuments, ...paidRecords]
      .filter((payment) => payment.recordType === "Document Request")
      .map((payment) => payment.request_id || payment.id),
  ) as Record<string, DocumentDetailRecord[]>;

  const unpricedOtherDetails = (payment: PaymentRecord) =>
    (documentDetails[payment.request_id || payment.id] || []).filter(
      (detail) => detail.document_type === "Others" && detail.unit_price == null,
    );

  /* Host + accepted classmates of each group document request. */
  const groupParticipants = useGroupParticipants(
    [...unpaidDocuments, ...paidRecords]
      .filter((payment) => payment.recordType === "Document Request")
      .map((payment) => ({
        requestId: payment.request_id || payment.id,
        hostId: studentIdOf(payment),
        method: payment.request_method,
      }))
  );
  const groupOf = (payment: PaymentRecord) =>
    payment.recordType === "Document Request" && isGroupRequest(payment.request_method)
      ? groupParticipants[payment.request_id || payment.id] ?? []
      : null;

  /*
   * Confirm payment and move a document request directly into the
   * processing queue with the next available automatic claiming slot.
   */
  const confirmPayment = async (payment: PaymentRecord) => {
    const invalidPrice = unpricedOtherDetails(payment).find((detail) => {
      const raw = (otherPrices[detail.id] || "").trim();
      const price = Number(raw);
      return !raw || !Number.isFinite(price) || price < 0;
    });
    if (invalidPrice) {
      setMessage(`Enter a valid price for ${invalidPrice.custom_document_name || "the other document"}.`);
      return;
    }

    setConfirmTarget(null);

    const key = recordKey(payment);
    const collectionName =
      payment.recordType === "Document Request"
        ? "document_requests"
        : "itemReservations";

    const paymentRef = doc(db, collectionName, payment.id);

    setConfirmedKeys((current) => new Set(current).add(key));
    setProcessingId(payment.id);
    setMessage(`Payment for ${getName(payment)} marked as completed. Saving…`);

    try {
      const result = await runTransaction(db, async (transaction) => {
        const paymentSnapshot = await transaction.get(paymentRef);

        if (!paymentSnapshot.exists()) {
          throw new Error("Payment record was not found.");
        }

        const currentData = paymentSnapshot.data();

        // Check whether payment has already been confirmed.
        const alreadyPaid =
          payment.recordType === "Document Request"
            ? currentData.payment_status?.toUpperCase() === "PAID"
            : currentData.status?.toUpperCase() === "PAID";

        if (alreadyPaid) {
          return {
            alreadyPaid: true,
            claimingCode:
              payment.recordType === "Document Request"
                ? currentData.claim_code || ""
                : currentData.claimStubId || "",
          };
        }

        const details = payment.recordType === "Document Request"
          ? (documentDetails[payment.request_id || payment.id] || [])
          : [];
        const unpricedDetails = details.filter(
          (detail) => detail.document_type === "Others" && detail.unit_price == null,
        );
        const pricedDetails = await Promise.all(
          unpricedDetails.map(async (detail) => {
            const raw = (otherPrices[detail.id] || "").trim();
            const price = Number(raw);
            if (!raw || !Number.isFinite(price) || price < 0) {
              throw new Error(`Enter a valid price for ${detail.custom_document_name || "the other document"}.`);
            }
            const detailRef = doc(db, "document_request_details", detail.id);
            const snapshot = await transaction.get(detailRef);
            if (!snapshot.exists()) throw new Error("A document detail could not be found.");
            const saved = snapshot.data();
            if (saved.unit_price != null) return null;
            const quantity = Number(saved.quantity || detail.quantity || 1);
            transaction.update(detailRef, {
              unit_price: price,
              subtotal: price * quantity,
              priced_by: account.firebaseUid || "",
              priced_by_name: account.name || account.email || "Cashier",
              priced_at: serverTimestamp(),
            });
            return price * quantity;
          }),
        );
        const pricedSubtotal = pricedDetails.reduce<number>((total, value) => total + (value ?? 0), 0);
        const existingSubtotal = details
          .filter((detail) => detail.unit_price != null)
          .reduce((total, detail) => total + Number(detail.subtotal ?? Number(detail.unit_price || 0) * Number(detail.quantity || 1)), 0);
        const totalAmount = existingSubtotal + pricedSubtotal;

        const updates: Record<string, unknown> = {
          payment_confirmed_at: serverTimestamp(),
          payment_confirmed_by: account.firebaseUid || "",
          // Shown on the student's digital receipt.
          payment_confirmed_by_name: account.name || account.email || "Cashier",
          receipt_number: currentData.receipt_number || generateCode("OR"),
          amount_paid: Number(
            payment.recordType === "Document Request"
              ? totalAmount
              : currentData.total_amount ?? currentData.totalAmount ?? 0
          ),
        };

        let claimingCode = "";

        if (payment.recordType === "Document Request") {
          const currentStatus = String(currentData.status || "").toUpperCase();
          if (!["PENDING", "APPROVED"].includes(currentStatus)) {
            throw new Error("This document request is no longer awaiting payment.");
          }

          let selectedSchedule:
            | { ref: DocumentReference; date: string; period: "AM" | "PM"; available: number }
            | undefined;
          const todayKey = manilaDateKey();
          for (let offset = 0; offset < 60 && !selectedSchedule; offset += 1) {
            const candidate = nextWeekdayKey(todayKey, offset);
            if (candidate.weekday === 0 || candidate.weekday === 6) continue;

            const refs = (["AM", "PM"] as const).map((period) =>
              doc(db, "claimingSchedules", `${candidate.key}_${period}`),
            );
            const snapshots = await Promise.all(
              refs.map((scheduleRef) => transaction.get(scheduleRef)),
            );
            const availableIndex = snapshots.findIndex((snapshot) => {
              if (!snapshot.exists()) return false;
              const data = snapshot.data();
              return Number(
                data.availableSlot ??
                  data.availableSlots ??
                  data.slotCapacity ??
                  0,
              ) > 0;
            });
            if (availableIndex < 0) continue;

            const schedule = snapshots[availableIndex];
            const data = schedule.data()!;
            const available = Number(
              data.availableSlot ??
                data.availableSlots ??
                data.slotCapacity ??
                0,
            );
            selectedSchedule = {
              ref: schedule.ref,
              date: candidate.key,
              period: availableIndex === 0 ? "AM" : "PM",
              available,
            };
          }

          if (!selectedSchedule) {
            throw new Error("No claiming slots are available. Ask the Registrar to add capacity before confirming this payment.");
          }

          transaction.update(selectedSchedule.ref, {
            availableSlot: selectedSchedule.available - 1,
            availableSlots: selectedSchedule.available - 1,
            updatedAt: serverTimestamp(),
          });
          updates.requested_date = selectedSchedule.date;
          updates.requested_time = selectedSchedule.period;
          updates.claiming_schedule_id = selectedSchedule.ref.id;
          updates.claiming_schedule_assigned_at = serverTimestamp();
          updates.claiming_schedule_assigned_by = "system:automatic";
          updates.claiming_schedule_assigned_by_name = "Automatic schedule";

          updates.payment_status = "PAID";
          updates.total_amount = totalAmount;
          updates.status = "PROCESSING";
          updates.processing_started_at = serverTimestamp();
          updates.processing_started_by = account.firebaseUid || "";
          updates.processing_started_by_name =
            account.name || account.email || "Cashier";
        } else {
          // Only a reservation still holding its stock can be paid: one
          // that expired (24 hours unpaid) or was cancelled has given the
          // stock back.
          const currentStatus = String(currentData.status || "").toLowerCase();
          if (
            !["pending", "unpaid"].includes(currentStatus) ||
            currentData.stockReserved === false
          ) {
            throw new Error(
              `This reservation is no longer awaiting payment (status: ${currentData.status || "unknown"}).`
            );
          }

          updates.status = "PAID";

          claimingCode =
            currentData.claimStubId || generateCode("CS");

          updates.claimStubId = claimingCode;
        }

        transaction.update(paymentRef, updates);

        return {
          alreadyPaid: false,
          claimingCode,
        };
      });

      if (result.alreadyPaid) {
        setMessage(
          `This transaction is already paid.${result.claimingCode ? ` Claiming code: ${result.claimingCode}` : ""
          }`
        );
      } else {
        setMessage(
          result.claimingCode
            ? `Payment confirmed successfully! Claiming code: ${result.claimingCode}`
            : payment.recordType === "Document Request"
              ? "Payment confirmed. The request is now in the processing queue."
              : "Payment confirmed successfully!"
        );
      }

    } catch (error) {
      console.error("Error confirming payment:", error);
      // Put the row back so the cashier can try again.
      setConfirmedKeys((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
      setMessage(
        `Failed to confirm the payment for ${getName(payment)}: ${
          error instanceof Error ? error.message : "Unknown error."
        }`,
      );
    } finally {
      setProcessingId((current) => (current === payment.id ? "" : current));
    }
  };

  /* Escape closes the confirmation dialog. */
  useEffect(() => {
    if (!confirmTarget) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setConfirmTarget(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmTarget]);

  const currentRecords =
    activeTab === "documents"
      ? documentRequests
      : activeTab === "reservations"
        ? itemReservations
        : paymentHistory;

  const getName = (payment: PaymentRecord) =>
    payment.fullName ||
    payment.name ||
    [payment.studentInfo?.firstName, payment.studentInfo?.lastName].filter(Boolean).join(" ") ||
    payment.student_id ||
    payment.studentId ||
    "Unknown";

  const getReference = (payment: PaymentRecord) =>
    payment.payment_stub_code ||
    payment.paymentCode ||
    payment.request_id ||
    payment.reservationId ||
    payment.id;

  const getClaimingCode = (payment: PaymentRecord) =>
    payment.recordType === "Document Request"
      ? payment.claim_code
      : payment.claimStubId;

  const getAmount = (payment: PaymentRecord) =>
    Number(payment.total_amount ?? payment.totalAmount ?? 0);

  return (
    <div className="cashier-dashboard">
      <div className="cashier-header">
        <div>
          <h1>Cashier Dashboard</h1>
          <p>Welcome, {account.name || account.email || "Cashier"}!</p>
        </div>

        <div className="cashier-live-status">
  <span className="cashier-live-dot"></span>
  Live Sync
</div>
      </div>

      {/* Summary Cards */}
      <div className="cashier-summary">
        <button
          type="button"
          className={`cashier-summary-card ${activeTab === "documents" ? "selected" : ""}`}
          onClick={() => setActiveTab("documents")}
        >
          <span>Unpaid Document Requests</span>
          <strong>{documentRequests.length}</strong>
        </button>

        <button
          type="button"
          className={`cashier-summary-card ${activeTab === "reservations" ? "selected" : ""}`}
          onClick={() => setActiveTab("reservations")}
        >
          <span>Unpaid Item Reservations</span>
          <strong>{itemReservations.length}</strong>
        </button>

        <button
          type="button"
          className={`cashier-summary-card ${activeTab === "history" ? "selected" : ""}`}
          onClick={() => setActiveTab("history")}
        >
          <span>Completed Payments (last {HISTORY_DAYS} days)</span>
          <strong>{paymentHistory.length}</strong>
        </button>
      </div>

      {/* Dashboard Tabs */}
      <div className="cashier-tabs">
        <button
          className={activeTab === "documents" ? "active" : ""}
          onClick={() => setActiveTab("documents")}
        >
          Document Requests
        </button>

        <button
          className={activeTab === "reservations" ? "active" : ""}
          onClick={() => setActiveTab("reservations")}
        >
          Item Reservations
        </button>

        <button
          className={activeTab === "history" ? "active" : ""}
          onClick={() => setActiveTab("history")}
        >
          Payment History
        </button>
      </div>

      {message && <p className="cashier-message">{message}</p>}

      {/* Payment Records */}
      {loading ? (
        <p>Loading payment records...</p>
      ) : currentRecords.length === 0 ? (
        <p>
          {activeTab === "history"
            ? `No payments completed in the last ${HISTORY_DAYS} days.`
            : "No approved unpaid transactions found."}
        </p>
      ) : (
        <div className="cashier-table-container">
          <table className="cashier-table">
            <thead>
              <tr>
                <th>Name / Student ID</th>
<th>Payment Reference</th>
<th>Amount</th>
<th>Payment Status</th>
<th>Date Submitted</th>
<th>Date Paid</th>
<th>Last Updated</th>

                {activeTab === "history" && <th>Claiming Code</th>}
                {activeTab === "history" && <th>Transaction Type</th>}
                <th>Action</th>
              </tr>
            </thead>

            <tbody>
              {currentRecords.map((payment) => (
                <tr key={`${payment.recordType}-${payment.id}`}>
                  <td>
                    {getName(payment)}
                    {(payment.student_id || payment.studentId) && (
                      <>
                        <br />
                        <small>
                          {payment.student_id || payment.studentId}
                        </small>
                      </>
                    )}
                    {groupOf(payment) && (
                      <>
                        <br />
                        <GroupBadge participants={groupParticipants[payment.request_id || payment.id]} />
                      </>
                    )}
                  </td>

                  <td>{getReference(payment)}</td>

                  <td>
                    ₱
                    {getAmount(payment).toLocaleString("en-PH", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </td>

                  <td>{payment.status || "UNPAID"}</td>

                  <td>
  {formatDateTime(payment.created_at || payment.createdAt)}
</td>

<td>
  {formatDateTime(payment.payment_confirmed_at)}
</td>

<td>
  {formatDateTime(payment.updated_at || payment.updatedAt)}
</td>

                  {activeTab === "history" && (
                    <td>{getClaimingCode(payment) || "Not available"}</td>
                  )}

                  {activeTab === "history" && (
                    <td>{payment.recordType}</td>
                  )}

                  <td>
  <div className="cashier-action-buttons">
    <button
      type="button"
      className="cashier-view-button"
      onClick={() => setSelectedPayment(payment)}
    >
      View
    </button>

    {activeTab !== "history" && (
      <button
        type="button"
        disabled={processingId === payment.id}
        onClick={() => setConfirmTarget(payment)}
      >
        {processingId === payment.id
          ? "Processing..."
          : "Payment Completed"}
      </button>
    )}
  </div>
</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
            )}

      {selectedPayment &&
        createPortal(
          <div
            className="cashier-modal-backdrop"
            onClick={() => setSelectedPayment(null)}
          >
            <div
              className="cashier-student-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="cashier-student-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="cashier-modal-header">
                <div>
                  <h2 id="cashier-student-title">
                    Student Information
                  </h2>
                  <p>
                    {selectedPayment.recordType}
                  </p>
                </div>

                <button
                  type="button"
                  className="cashier-modal-close"
                  aria-label="Close"
                  onClick={() => setSelectedPayment(null)}
                >
                  ×
                </button>
              </div>

              {(() => {
                const student = selectedPayment.studentInfo;
                const fullName = [
                  student?.firstName,
                  student?.middleName,
                  student?.lastName,
                  student?.suffix,
                ]
                  .filter(Boolean)
                  .join(" ");

                const displayName =
                  fullName ||
                  selectedPayment.fullName ||
                  selectedPayment.name ||
                  "Unknown Student";

                const studentId =
                  student?.student_id ||
                  selectedPayment.student_id ||
                  selectedPayment.studentId ||
                  "Not available";

                const details = [
                  ["Full Name", displayName],
                  ["Student ID", studentId],
                  ["Email", student?.email || "Not available"],
                  ["Contact Number", student?.contactNumber || "Not available"],
                  ["Campus", student?.campus || "Not available"],
                  ["College", student?.college || "Not available"],
                  ["Program", student?.program || "Not available"],
                  ["Year Level", student?.yearLevel || "Not available"],
                  ["Section", student?.section || "Not available"],
                  ["Semester", student?.semester || "Not available"],
                ];

                return (
                  <dl className="cashier-student-facts">
                    {details.map(([label, value]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                );
              })()}

              {groupOf(selectedPayment) && (
                <div className="cashier-student-transaction">
                  <h3>Group Participants</h3>
                  <p>
                    This is a group request. The student above is the host; the payment
                    covers everyone listed.
                  </p>
                  <GroupParticipantList
                    participants={groupParticipants[selectedPayment.request_id || selectedPayment.id]}
                  />
                </div>
              )}

              <div className="cashier-student-transaction">
                <h3>Transaction Information</h3>
                <p>
                  <strong>Reference:</strong>{" "}
                  {getReference(selectedPayment)}
                </p>
                <p>
                  <strong>Transaction Type:</strong>{" "}
                  {selectedPayment.recordType}
                </p>
                <p>
                  <strong>Amount:</strong>{" "}
                  ₱
                  {getAmount(selectedPayment).toLocaleString("en-PH", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </p>
                <p>
  <strong>Date Submitted:</strong>{" "}
  {formatDateTime(
    selectedPayment.created_at || selectedPayment.createdAt
  )}
</p>

<p>
  <strong>Date Paid:</strong>{" "}
  {formatDateTime(selectedPayment.payment_confirmed_at)}
</p>

<p>
  <strong>Last Updated:</strong>{" "}
  {formatDateTime(
    selectedPayment.updated_at || selectedPayment.updatedAt
  )}
</p>
              </div>
            </div>
          </div>,
          document.body
        )}

      {confirmTarget &&
        createPortal(
          <div
            className="cashier-modal-backdrop"
            onClick={() => setConfirmTarget(null)}
          >
            <div
              className="cashier-student-modal cashier-confirm-modal"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="cashier-confirm-title"
              aria-describedby="cashier-confirm-text"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="cashier-modal-header">
                <div>
                  <h2 id="cashier-confirm-title">Confirm payment</h2>
                  <p>{confirmTarget.recordType}</p>
                </div>
              </div>

              <p id="cashier-confirm-text" className="cashier-confirm-text">
                Confirm that you received{" "}
                <strong>
                  ₱
                  {getAmount(confirmTarget).toLocaleString("en-PH", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </strong>{" "}
                from <strong>{getName(confirmTarget)}</strong> for{" "}
                <strong>{getReference(confirmTarget)}</strong>?
              </p>

              {groupOf(confirmTarget) && (
                <div className="cashier-confirm-group">
                  <p>Group request — this payment covers:</p>
                  <GroupParticipantList
                    compact
                    participants={groupParticipants[confirmTarget.request_id || confirmTarget.id]}
                  />
                </div>
              )}

              {unpricedOtherDetails(confirmTarget).length > 0 && (
                <div className="cashier-other-pricing">
                  <h3>Set the price for other documents</h3>
                  {unpricedOtherDetails(confirmTarget).map((detail) => (
                    <label key={detail.id}>
                      <span>{detail.custom_document_name || "Other document"} · Qty {detail.quantity || 1}</span>
                      <span className="cashier-price-input">
                        <b>₱</b>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={otherPrices[detail.id] || ""}
                          onChange={(event) => setOtherPrices((current) => ({ ...current, [detail.id]: event.target.value }))}
                          placeholder="Enter price"
                          autoFocus={unpricedOtherDetails(confirmTarget)[0]?.id === detail.id}
                        />
                      </span>
                    </label>
                  ))}
                </div>
              )}

              <div className="cashier-confirm-actions">
                <button
                  type="button"
                  className="cashier-view-button"
                  onClick={() => setConfirmTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="cashier-confirm-primary"
                  onClick={() => void confirmPayment(confirmTarget)}
                  disabled={unpricedOtherDetails(confirmTarget).some((detail) => {
                    const raw = (otherPrices[detail.id] || "").trim();
                    const price = Number(raw);
                    return !raw || !Number.isFinite(price) || price < 0;
                  })}
                  autoFocus
                >
                  Payment received
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

export default CashierDashboard;