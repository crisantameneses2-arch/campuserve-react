
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  collection,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  Timestamp,
  type DocumentData,
  type QuerySnapshot,
} from "firebase/firestore";

import { db } from "../../../firebase";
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
function CashierDashboard({ account }: CashierDashboardProps) {
  const [documentRequests, setDocumentRequests] = useState<PaymentRecord[]>([]);
  const [itemReservations, setItemReservations] = useState<PaymentRecord[]>([]);
  const [paymentHistory, setPaymentHistory] = useState<PaymentRecord[]>([]);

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
  
  // Automatically synchronize cashier records with Firestore.
useEffect(() => {
  setLoading(true);
  setMessage("");

  let documentsSnapshot: QuerySnapshot<DocumentData> | null = null;
  let reservationsSnapshot: QuerySnapshot<DocumentData> | null = null;
  let accountsSnapshot: QuerySnapshot<DocumentData> | null = null;

  const updateDashboard = () => {
    // Wait until all three collections have loaded.
    if (
      !documentsSnapshot ||
      !reservationsSnapshot ||
      !accountsSnapshot
    ) {
      return;
    }

    const accountsByStudentId = new Map<string, StudentInfo>();

    accountsSnapshot.docs.forEach((accountDoc) => {
      const data = accountDoc.data() as StudentInfo;
      const studentId = String(data.student_id || "")
        .trim()
        .toUpperCase();

      if (studentId) {
        accountsByStudentId.set(studentId, data);
      }
    });

    const attachStudentInfo = (
      payment: PaymentRecord
    ): PaymentRecord => {
      const studentId = String(
        payment.student_id || payment.studentId || ""
      )
        .trim()
        .toUpperCase();

      return {
        ...payment,
        studentInfo: accountsByStudentId.get(studentId),
      };
    };

    const documents: PaymentRecord[] =
      documentsSnapshot!.docs.map((item) =>
        attachStudentInfo({
          id: item.id,
          ...item.data(),
          recordType: "Document Request",
        } as PaymentRecord)
      );

    const reservations: PaymentRecord[] =
      reservationsSnapshot!.docs.map((item) =>
        attachStudentInfo({
          id: item.id,
          ...item.data(),
          recordType: "Item Reservation",
        } as PaymentRecord)
      );

    // Approved and unpaid document requests.
    setDocumentRequests(
      documents
        .filter(
          (item) =>
            item.status?.toUpperCase() === "APPROVED" &&
            !isPaid(item)
        )
        .sort(sortByCreatedAt)
    );

    // Pending and unpaid item reservations.
    setItemReservations(
      reservations
        .filter(
          (item) =>
            item.status?.toLowerCase() === "pending" &&
            !isPaid(item)
        )
        .sort(sortByCreatedAt)
    );

    // Completed payments.
    setPaymentHistory(
      [
        ...documents.filter(isPaid),
        ...reservations.filter(isPaid),
      ].sort(sortByPaymentDate)
    );

    setLoading(false);
  };

  const handleError = (error: Error) => {
    console.error("Cashier real-time sync error:", error);
    setMessage("Unable to synchronize payment records. Please check your connection.");
    setLoading(false);
  };

  // Listen for document request changes.
  const unsubscribeDocuments = onSnapshot(
    collection(db, "document_requests"),
    (snapshot) => {
      documentsSnapshot = snapshot;
      updateDashboard();
    },
    handleError
  );

  // Listen for item reservation changes.
  const unsubscribeReservations = onSnapshot(
    collection(db, "itemReservations"),
    (snapshot) => {
      reservationsSnapshot = snapshot;
      updateDashboard();
    },
    handleError
  );

  // Listen for student account changes.
  const unsubscribeAccounts = onSnapshot(
    collection(db, "accounts"),
    (snapshot) => {
      accountsSnapshot = snapshot;
      updateDashboard();
    },
    handleError
  );

  // Stop listeners when the Cashier Dashboard unmounts.
  return () => {
    unsubscribeDocuments();
    unsubscribeReservations();
    unsubscribeAccounts();
  };
}, []);

  // Confirm payment and generate the appropriate claiming code.
  const confirmPayment = async (payment: PaymentRecord) => {
    const confirmed = window.confirm(
      `Confirm that you have received payment for this ${payment.recordType.toLowerCase()}?`
    );

    if (!confirmed) return;

    const collectionName =
      payment.recordType === "Document Request"
        ? "document_requests"
        : "itemReservations";

    const paymentRef = doc(db, collectionName, payment.id);

    setProcessingId(payment.id);
    setMessage("");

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
          `Payment confirmed successfully! Claiming code: ${result.claimingCode}`
        );
      }

    } catch (error) {
      console.error("Error confirming payment:", error);
      setMessage("Failed to confirm payment. Please try again.");
    } finally {
      setProcessingId("");
    }
  };

  const currentRecords =
    activeTab === "documents"
      ? documentRequests
      : activeTab === "reservations"
        ? itemReservations
        : paymentHistory;

  const getName = (payment: PaymentRecord) =>
    payment.fullName ||
    payment.name ||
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
          <span>Completed Payments</span>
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
            ? "No completed payments found."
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
        onClick={() => confirmPayment(payment)}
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
    </div>
  );
}

export default CashierDashboard;