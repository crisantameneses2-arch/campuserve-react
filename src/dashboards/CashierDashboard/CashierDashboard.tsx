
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
   *   - document requests that are APPROVED (waiting for payment);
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
        query(collection(db, "document_requests"), where("status", "==", "APPROVED")),
        (snapshot) => {
          approvedDocs = snapshot;
          update();
        },
        handleError
      ),
      onSnapshot(
        query(
          collection(db, "itemReservations"),
          where("status", "in", ["Pending", "PENDING", "pending"])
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
   * Confirm payment and generate the claiming code.
   *
   * The row leaves the unpaid list as soon as the cashier confirms; the
   * database write finishes in the background. If it fails, the row
   * comes back with an error message.
   */
  const confirmPayment = async (payment: PaymentRecord) => {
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

        const updates: Record<string, any> = {
          payment_confirmed_at: serverTimestamp(),
          payment_confirmed_by: account.firebaseUid || "",
          // Shown on the student's digital receipt.
          payment_confirmed_by_name: account.name || account.email || "Cashier",
          receipt_number: currentData.receipt_number || generateCode("OR"),
          amount_paid: Number(
            currentData.total_amount ?? currentData.totalAmount ?? 0
          ),
        };

        let claimingCode = "";

        if (payment.recordType === "Document Request") {
          // Keep the document request status as APPROVED.
          // Only update its separate payment_status field.
          updates.payment_status = "PAID";
        } else {
          // Item reservations retain their existing payment behavior.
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
          `This transaction is already paid. Claiming code: ${result.claimingCode || "Not available"
          }`
        );
      } else {
        setMessage(
          result.claimingCode
            ? `Payment confirmed successfully! Claiming code: ${result.claimingCode}`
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
      setMessage(`Failed to confirm the payment for ${getName(payment)}. Please try again.`);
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