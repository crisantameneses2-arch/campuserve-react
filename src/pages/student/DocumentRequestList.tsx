import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import {
  subscribeToStudentDocumentRequests,
} from "../../services/documentRequests";

interface StudentRequest {
  request_id: string;
  student_id: string;
  request_method: "OWN" | "WITH_OTHERS";
  purpose: string;
  number_of_copies: number;
  total_amount: number;
  requested_date: string;
  requested_time: string;
  status: string;
  claim_code: string | null;
}

type DocumentRequestListProps = {
  studentId: string;
  /** Opens the request's details (where it can also be cancelled). */
  onViewDetails?: (requestId: string) => void;
  /** Shown inside the dashboard: its top bar and menu replace the heading and back link. */
  embedded?: boolean;
};

export default function DocumentRequestList({
  studentId,
  onViewDetails,
  embedded = false,
}: DocumentRequestListProps) {
  const { t } = useStudentTranslation();
  const [requests, setRequests] = useState<
    StudentRequest[]
  >([]);

  const [loading, setLoading] =
    useState(true);

  const [error, setError] =
    useState("");

  useEffect(() => {
    setLoading(true);
    setError("");

    // Make sure there is a real student ID
    if (!studentId.trim()) {
      setError(
        "Your student account could not be identified."
      );
      setLoading(false);
      return;
    }

    const unsubscribe =
      subscribeToStudentDocumentRequests(
        studentId,
        (data) => {
          const converted =
            data as unknown as StudentRequest[];

          converted.sort((a, b) => {
            const dateA =
              `${a.requested_date} ${a.requested_time}`;

            const dateB =
              `${b.requested_date} ${b.requested_time}`;

            return dateB.localeCompare(dateA);
          });

          setRequests(converted);
          setLoading(false);
        }
      );

    return () => unsubscribe();
  }, [studentId]);

  return (
    <div
      style={{
        maxWidth: "800px",
        margin: "0 auto",
        padding: "24px",
      }}
    >
      {!embedded && (
        <>
          <h1 className="student-page-heading">{t("My Requests")}</h1>

          <Link to="/student">
            {t("← Student Dashboard")}
          </Link>
        </>
      )}

      {loading && (
        <p>{t("Loading your requests...")}</p>
      )}

      {error && (
        <p>{t(error)}</p>
      )}

      {!loading &&
        !error &&
        requests.length === 0 && (
          <p>
            {t("You don't have any document requests yet.")}
          </p>
        )}

      <div
        style={{
          marginTop: "20px",
        }}
      >
        {requests.map((request) => (
          <div
            key={request.request_id}
            style={{
              border: "1px solid #ddd",
              borderRadius: "8px",
              padding: "16px",
              marginBottom: "12px",
            }}
          >
            <h3>
              {request.request_id}
            </h3>

            <p>
              {t("Purpose:")}{" "} {request.purpose}
            </p>

            <p>
              {t("Schedule:")}{" "}
              {request.requested_date}
              {" • "}
              {request.requested_time}
            </p>

            <p>
              {t("Status:")}{" "}
              <strong>
                {t(request.status.charAt(0).toUpperCase() + request.status.slice(1).toLowerCase().replace(/_/g, " "))}
              </strong>
            </p>

            {request.status ===
              "READY_FOR_PICKUP" && (
              <Link
                to={`/student/requests/${request.request_id}/claim`}
              >
                <button type="button">
                  {t("View Claim Stub")}
                </button>
              </Link>
            )}

            {onViewDetails && (
              <div
                style={{
                  marginTop: "8px",
                }}
              >
                <button
                  type="button"
                  onClick={() =>
                    onViewDetails(request.request_id)
                  }
                >
                  {t("View Details")}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}