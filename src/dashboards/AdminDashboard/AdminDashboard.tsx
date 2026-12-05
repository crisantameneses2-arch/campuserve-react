
import "./AdminDashboard.css";

import { useEffect, useState } from "react";

import {
  collection,
  getDocs,
} from "firebase/firestore";

import { signOut } from "firebase/auth";
import { auth, db } from "../../../firebase";

import CampuServeLogo from "../../components/CampuServeLogo";
import UserAccounts from "./UserAccounts";
import RolesPermissions from "./RolesPermissions";
import { fetchPermissionsForRole } from "../../services/roles";
import DocumentRequests from "./DocumentRequests";
import ItemReservations from "./ItemReservations";
import ReportsAnalytics from "./ReportsAnalytics";
import ActivityLogs from "./ActivityLogs";
import SystemSettings from "./SystemSettings";

type RecordData = {
  id: string;
  [key: string]: unknown;
};

type AdminAccount = {
  email?: string;
  name?: string;
  role?: string;
  status?: string;
  firebaseUid?: string;
  student_id?: string;
};

type AdminDashboardProps = {
  account: AdminAccount;
};

function getAdminInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) return "AD";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();

  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function AdminDashboard({
  account,
}: AdminDashboardProps) {
  /* =====================================================
     STATE
  ===================================================== */

  const [selectedCollection, setSelectedCollection] =
    useState("");

  const [showDeletedAccounts, setShowDeletedAccounts] =
    useState(false);

  const [records, setRecords] =
    useState<RecordData[]>([]);

  const [loading, setLoading] =
    useState(false);

  const [error, setError] =
    useState("");

  
  /*
    Controls which admin page is currently displayed.
  */
  const [currentPage, setCurrentPage] =
    useState("dashboard");

  /*
    Pages this account's role may open. `null` means "not loaded yet
    or unknown", which shows everything so nobody gets locked out.
  */
  const [allowedPages, setAllowedPages] =
    useState<string[] | null>(null);

  const [permissionsVersion, setPermissionsVersion] =
    useState(0);

  const can = (page: string) =>
    allowedPages === null || allowedPages.includes(page);

  const isProfilePage = currentPage === "profile";

  useEffect(() => {
    let cancelled = false;

    fetchPermissionsForRole(account.role || "admin")
      .then((permissions) => {
        if (!cancelled) setAllowedPages(permissions);
      })
      .catch((error) => {
        console.error("Error loading permissions:", error);
        if (!cancelled) setAllowedPages(null);
      });

    return () => {
      cancelled = true;
    };
  }, [account.role, permissionsVersion]);

  // If the current page is no longer allowed, go back to the dashboard.
 useEffect(() => {
  if (
    allowedPages !== null &&
    !allowedPages.includes(currentPage) &&
    !isProfilePage
  ) {
    setCurrentPage("dashboard");
  }
}, [allowedPages, currentPage, isProfilePage]);

  const [dashboardStats, setDashboardStats] = useState({
    totalStudents: 0,
    pendingRequests: 0,
    activeReservations: 0,
    systemAlerts: 0,
  });

  const [statsLoading, setStatsLoading] =
    useState(false);

  /* =====================================================
     LOG OUT
  ===================================================== */

  const handleLogout = async () => {
    try {
      await signOut(auth);
      window.location.reload();
    } catch (error) {
      console.error("Error logging out:", error);
    }
  };

  /* =====================================================
     LOAD DASHBOARD STATISTICS
  ===================================================== */

  const loadDashboardStats = async () => {
    setStatsLoading(true);

    try {
      // ==============================
      // TOTAL STUDENTS
      // ==============================

      const accountsSnapshot = await getDocs(
        collection(db, "accounts")
      );

      const totalStudents =
        accountsSnapshot.docs.filter((document) => {
          const data = document.data();

          return (
            data.role === "student" &&
            data.status !== "deleted"
          );
        }).length;

      // ==============================
      // PENDING DOCUMENT REQUESTS
      // ==============================

      const requestsSnapshot = await getDocs(
        collection(db, "documentRequests")
      );

      const pendingRequests =
        requestsSnapshot.docs.filter((document) => {
          const data = document.data();

          const status = String(
            data.status ?? data.Status ?? ""
          ).toLowerCase();

          return status === "pending";
        }).length;

      // ==============================
      // ACTIVE ITEM RESERVATIONS
      // ==============================

      const reservationsSnapshot = await getDocs(
        collection(db, "itemReservations")
      );

      const activeReservations =
        reservationsSnapshot.docs.filter((document) => {
          const data = document.data();

          const status = String(
            data.status ?? data.Status ?? ""
          ).toLowerCase();

          return (
            status === "active" ||
            status === "approved"
          );
        }).length;

      // ==============================
      // SYSTEM ALERTS
      // ==============================

      const notificationsSnapshot = await getDocs(
        collection(db, "notifications")
      );

      const systemAlerts =
        notificationsSnapshot.docs.filter((document) => {
          const data = document.data();

          return (
            data.Is_Read === false ||
            data.isRead === false
          );
        }).length;

      // ==============================
      // UPDATE DASHBOARD
      // ==============================

      setDashboardStats({
        totalStudents,
        pendingRequests,
        activeReservations,
        systemAlerts,
      });

    } catch (error) {
      console.error(
        "Error loading dashboard statistics:",
        error
      );
    } finally {
      setStatsLoading(false);
    }
  };

  useEffect(() => {
    if (currentPage === "dashboard") {
      loadDashboardStats();
    }
  }, [currentPage]);

  /* =====================================================
     FIRESTORE COLLECTIONS
  ===================================================== */

  const collections = [
  "accounts",
  "activityLogs",
  "claimStubs",
  "claimingSchedules",
  "conversations",
  "document_request_details",
  "document_requests",
  "group_request_members",
  "inventory",
  "itemReservationDetails",
  "itemReservations",
  "message_images",
  "messages",
  "notification_preferences",
  "notifications",
  "queue_offices",
  "queue_tickets",
  "roles",
];

  /* =====================================================
     RETRIEVE FIRESTORE DATA
  ===================================================== */

  const handleRetrieve = async (
    deletedView = showDeletedAccounts
  ) => {
    if (!selectedCollection) {
      setError("Please select a collection.");
      return;
    }

    setError("");
    setLoading(true);
    setRecords([]);

    try {
      const snapshot = await getDocs(
        collection(db, selectedCollection)
      );

      const data: RecordData[] =
        snapshot.docs.map((document) => ({
          id: document.id,
          ...document.data(),
        }));

      /*
        For the accounts collection:
        - Active Accounts = everything except deleted
        - Deleted Accounts = status === deleted

        Other collections are displayed normally.
      */

      const filteredRecords =
        selectedCollection === "accounts"
          ? data.filter((record) =>
              deletedView
                ? record.status === "deleted"
                : record.status !== "deleted"
            )
          : data;

      setRecords(filteredRecords);

    } catch (error) {
      console.error(
        "Error retrieving data:",
        error
      );

      setError(
        "Failed to retrieve data from Firestore."
      );

    } finally {
      setLoading(false);
    }
  };

  /* =====================================================
     DISPLAY FIRESTORE VALUES
  ===================================================== */

  const displayValue = (
    value: unknown
  ) => {
    if (
      value === null ||
      value === undefined
    ) {
      return "—";
    }

    if (
      typeof value === "object"
    ) {
      try {
        return JSON.stringify(value);
      } catch {
        return "[Object]";
      }
    }

    return String(value);
  };

  /* =====================================================
     PAGE
  ===================================================== */

  return (
    <div className="admin-layout">

      {/* =================================================
          SIDEBAR
      ================================================= */}

      <aside className="admin-sidebar">

        <div className="sidebar-logo">
          <CampuServeLogo className="admin-brand-mark" />
          <div>
            <h2>CampuServe</h2>
            <span>Administrator</span>
          </div>
        </div>

        <nav className="sidebar-navigation">

          {/* ================= DASHBOARD ================= */}

          {can("dashboard") && (
<button
            className={`sidebar-item ${
              currentPage === "dashboard"
                ? "active"
                : ""
            }`}
            onClick={() =>
              setCurrentPage("dashboard")
            }
          >
            <span>▣</span>
            Dashboard
          </button>
)}

          {/* ================= USER ACCOUNTS ================= */}

          {can("userAccounts") && (
<button
            className={`sidebar-item ${
              currentPage === "userAccounts"
                ? "active"
                : ""
            }`}
            onClick={() =>
              setCurrentPage("userAccounts")
            }
          >
            <span>👤</span>
            User accounts
          </button>
)}

          {/* ================= ROLES & PERMISSIONS ================= */}

          {can("rolesPermissions") && (
<button
            className={`sidebar-item ${
              currentPage === "rolesPermissions"
                ? "active"
                : ""
            }`}
            onClick={() =>
              setCurrentPage("rolesPermissions")
            }
          >
            <span>🔐</span>
            Roles & permissions
          </button>
)}

          {/* ================= DOCUMENT REQUESTS ================= */}

          {can("documentRequests") && (
<button
            className={`sidebar-item ${
              currentPage === "documentRequests"
                ? "active"
                : ""
            }`}
            onClick={() =>
              setCurrentPage("documentRequests")
            }
          >
            <span>📄</span>
            Document requests
          </button>
)}

          {/* ================= ITEM RESERVATIONS ================= */}

          {can("itemReservations") && (
<button
            className={`sidebar-item ${
              currentPage === "itemReservations"
                ? "active"
                : ""
            }`}
            onClick={() =>
              setCurrentPage("itemReservations")
            }
          >
            <span>📦</span>
            Item reservations
          </button>
)}

          {/* ================= REPORTS & ANALYTICS ================= */}

          {can("reportsAnalytics") && (
<button
            className={`sidebar-item ${
              currentPage === "reportsAnalytics"
                ? "active"
                : ""
            }`}
            onClick={() =>
              setCurrentPage("reportsAnalytics")
            }
          >
            <span>📊</span>
            Reports & analytics
          </button>
)}

          {/* ================= ACTIVITY LOGS ================= */}

          {can("activityLogs") && (
<button
            className={`sidebar-item ${
              currentPage === "activityLogs"
                ? "active"
                : ""
            }`}
            onClick={() =>
              setCurrentPage("activityLogs")
            }
          >
            <span>📝</span>
            Activity logs
          </button>
)}

          {/* ================= SYSTEM SETTINGS ================= */}

          {can("systemSettings") && (
<button
            className={`sidebar-item ${
              currentPage === "systemSettings"
                ? "active"
                : ""
            }`}
            onClick={() =>
              setCurrentPage("systemSettings")
            }
          >
            <span>⚙</span>
            System settings
          </button>
)}

        </nav>

      </aside>

      {/* =================================================
          MAIN AREA
      ================================================= */}

      <main className="admin-main">

        {/* =================================================
            HEADER
        ================================================= */}

        <header className="admin-header">

          <div>
            <h1>
              Administrator Dashboard
            </h1>

            <p>
              Manage CampuServe system data
              and users.
            </p>
          </div>

          {/* ================= PROFILE ================= */}

          {/* ================= PROFILE BUTTON ================= */}

<button
  type="button"
  className="admin-profile-button"
  onClick={() => setCurrentPage("profile")}
  aria-label="Open administrator profile"
  title="My Profile"
>
  <span className="profile-avatar">
    {getAdminInitials(account.name || "Administrator")}
  </span>
</button>

        </header>

        {/* =================================================
            CONTENT
        ================================================= */}

        <div className="admin-content">

          {/* USER ACCOUNTS */}

          {currentPage === "profile" ? (
  <div className="admin-profile-page">

    {/* PROFILE HEADER */}
    <section className="admin-profile-hero">
      <div className="admin-profile-avatar-large">
        {getAdminInitials(account.name || "Administrator")}
      </div>

      <div className="admin-profile-hero-copy">
        <span className="admin-profile-eyebrow">
          ADMINISTRATOR PROFILE
        </span>

        <h2>{account.name || "Administrator"}</h2>

        <p>{account.email || "No email on file"}</p>

        <div className="admin-profile-chips">
          <span className="admin-profile-chip">
            {account.role || "Administrator"}
          </span>

          <span className={`admin-profile-chip ${
            account.status?.toLowerCase() === "active"
              ? "is-active"
              : ""
          }`}>
            <i />
            {account.status || "Status not set"}
          </span>
        </div>
      </div>
    </section>

    {/* PROFILE INFORMATION */}
    <div className="admin-profile-grid">

      <section className="admin-profile-card">
        <header>
          <h3>Account Information</h3>
        </header>

        <dl>
          <div>
            <dt>Full Name</dt>
            <dd>{account.name || "Not set"}</dd>
          </div>

          <div>
            <dt>Email Address</dt>
            <dd>{account.email || "Not set"}</dd>
          </div>

          <div>
            <dt>Account Role</dt>
            <dd>{account.role || "Not set"}</dd>
          </div>

          <div>
            <dt>Account Status</dt>
            <dd>{account.status || "Not set"}</dd>
          </div>
        </dl>
      </section>

      <section className="admin-profile-card">
        <header>
          <h3>System Access</h3>
        </header>

        <dl>
          <div>
            <dt>Account Type</dt>
            <dd>Administrative Account</dd>
          </div>

          <div>
            <dt>Firebase User ID</dt>
            <dd>{account.firebaseUid || "Not available"}</dd>
          </div>

          <div>
            <dt>Dashboard</dt>
            <dd>CampuServe Administrator Dashboard</dd>
          </div>
        </dl>
      </section>

    </div>

    {/* PROFILE ACTIONS */}
    <section className="admin-profile-card admin-profile-actions">
      <div>
        <h3>Account Actions</h3>
        <p>End your current administrator session.</p>
      </div>

      <button
        type="button"
        onClick={handleLogout}
      >
        Log Out
      </button>
    </section>

  </div>

) : currentPage === "userAccounts" ? (

            <UserAccounts
              actor={{
                id: account.firebaseUid || account.email,
                name: account.name || account.email,
              }}
            />

          /* ROLES & PERMISSIONS */

          ) : currentPage === "rolesPermissions" ? (

            <RolesPermissions
              actor={{
                id: account.firebaseUid || account.email,
                name: account.name || account.email,
              }}
              onRolesChanged={() =>
                setPermissionsVersion((version) => version + 1)
              }
            />

          /* DOCUMENT REQUESTS */

          ) : currentPage === "documentRequests" ? (

            <DocumentRequests />

          /* ITEM RESERVATIONS */

          ) : currentPage === "itemReservations" ? (

            <ItemReservations />

          /* REPORTS & ANALYTICS */

          ) : currentPage === "reportsAnalytics" ? (

            <ReportsAnalytics />

          /* ACTIVITY LOGS */

          ) : currentPage === "activityLogs" ? (

            <ActivityLogs />

          /* SYSTEM SETTINGS */

          ) : currentPage === "systemSettings" ? (

            <SystemSettings
              actor={{
                id: account.firebaseUid || account.email,
                name: account.name || account.email,
                role: "admin",
              }}
            />

          /* DASHBOARD */

          ) : (

            <>

              {/* ================= DESCRIPTION ================= */}

              <p className="dashboard-description">
                View and monitor CampuServe system data.
              </p>

              {/* =================================================
                  SUMMARY CARDS
              ================================================= */}

              <section className="dashboard-summary">

                <div className="dashboard-summary-card">
                  <span>Total Students</span>

                  <strong>
                    {statsLoading
                      ? "..."
                      : dashboardStats.totalStudents}
                  </strong>
                </div>

                <div className="dashboard-summary-card">
                  <span>Pending Requests</span>

                  <strong>
                    {statsLoading
                      ? "..."
                      : dashboardStats.pendingRequests}
                  </strong>
                </div>

                <div className="dashboard-summary-card">
                  <span>Active Reservations</span>

                  <strong>
                    {statsLoading
                      ? "..."
                      : dashboardStats.activeReservations}
                  </strong>
                </div>

                <div className="dashboard-summary-card">
                  <span>System Alerts</span>

                  <strong>
                    {statsLoading
                      ? "..."
                      : dashboardStats.systemAlerts}
                  </strong>
                </div>

              </section>

              {/* =================================================
                  RETRIEVE SYSTEM DATA
              ================================================= */}

              <section className="retrieve-data-section">

                <div className="retrieve-data-header">

                  <div>
                    <h3>
                      Retrieve System Data
                    </h3>

                    <p>
                      Search and view records from the CampuServe system.
                    </p>
                  </div>

                </div>

                {/* ================= SEARCH BAR ================= */}

                <div className="retrieve-search-bar">

                  <span className="retrieve-search-icon">
                    🔍
                  </span>

                  <select
                    value={selectedCollection}
                    onChange={(event) => {

                      setSelectedCollection(
                        event.target.value
                      );

                      setRecords([]);
                      setError("");

                    }}
                  >
                    <option value="">
                      Select collection...
                    </option>

                    {collections.map(
                      (collectionName) => (

                        <option
                          key={collectionName}
                          value={collectionName}
                        >
                          {collectionName}
                        </option>

                      )
                    )}

                  </select>

                  <button
                    onClick={() =>
                      handleRetrieve()
                    }
                    disabled={
                      loading ||
                      !selectedCollection
                    }
                  >
                    {loading
                      ? "Loading..."
                      : "Retrieve Data"}
                  </button>

                </div>

                {/* =================================================
                    ACCOUNT FILTERS
                ================================================= */}

                {selectedCollection === "accounts" && (

                  <div className="account-filter-buttons">

                    {/* ACTIVE ACCOUNTS */}

                    <button
                      className={
                        !showDeletedAccounts
                          ? "active-filter"
                          : ""
                      }
                      onClick={() => {

                        setShowDeletedAccounts(false);
                        handleRetrieve(false);

                      }}
                    >
                      Active Accounts
                    </button>

                    {/* DELETED ACCOUNTS */}

                    <button
                      className={
                        showDeletedAccounts
                          ? "active-filter"
                          : ""
                      }
                      onClick={() => {

                        setShowDeletedAccounts(true);
                        handleRetrieve(true);

                      }}
                    >
                      Deleted Accounts
                    </button>

                  </div>

                )}

              </section>

              {/* =================================================
                  ERROR MESSAGE
              ================================================= */}

              {error && (

                <div className="retrieve-error">

                  <strong>
                    Error:
                  </strong>{" "}

                  {error}

                </div>

              )}

              {/* =================================================
                  RETRIEVED RECORDS
              ================================================= */}

              {records.length > 0 && (

                <section className="retrieved-records-section">

                  {/* RECORD HEADER */}

                  <div className="retrieved-records-header">

                    <div>
                      <h3>
                        Retrieved Records
                      </h3>

                      <p>
                        Collection:{" "}

                        <strong>
                          {selectedCollection}
                        </strong>
                      </p>
                    </div>

                    <span className="records-count">
                      {records.length} records
                    </span>

                  </div>

                  {/* TABLE */}

                  <div className="retrieved-table-container">

                    <table className="retrieved-data-table">

                      {/* TABLE HEADER */}

                      <thead>
                        <tr>

                          {selectedCollection === "accounts" ? (

                            <>
                              <th>Name</th>
                              <th>Email</th>
                              <th>Role</th>
                              <th>Status</th>
                              <th>Student ID</th>
                            </>

                          ) : (

                            Object.keys(records[0])

                              .filter(
                                (key) => key !== "id"
                              )

                              .map((key) => (

                                <th key={key}>
                                  {key}
                                </th>

                              ))

                          )}

                        </tr>
                      </thead>

                      {/* TABLE BODY */}

                      <tbody>

                        {records.map((record) => (

                          <tr key={record.id}>

                            {/* ACCOUNTS */}

                            {selectedCollection === "accounts" ? (

                              <>
                                <td>
                                  {displayValue(record.name)}
                                </td>

                                <td>
                                  {displayValue(record.email)}
                                </td>

                                <td>
                                  {displayValue(record.role)}
                                </td>

                                <td>
                                  <span
                                    className={`table-status ${String(
                                      record.status || ""
                                    )}`}
                                  >
                                    {displayValue(record.status)}
                                  </span>
                                </td>

                                <td>
                                  {displayValue(record.student_id)}
                                </td>
                              </>

                            /* OTHER COLLECTIONS */

                            ) : (

                              Object.entries(record)

                                .filter(
                                  ([key]) => key !== "id"
                                )

                                .map(([key, value]) => (

                                  <td key={key}>
                                    {displayValue(value)}
                                  </td>

                                ))

                            )}

                          </tr>

                        ))}

                      </tbody>

                    </table>

                  </div>

                </section>

              )}

              {/* =================================================
                  NO RESULTS
              ================================================= */}

              {selectedCollection &&
                records.length === 0 &&
                !loading &&
                !error && (

                  <div className="no-records-message">
                    No records found.
                  </div>

                )}

            </>

          )}

        </div>

      </main>

    </div>
  );
}

export default AdminDashboard;
