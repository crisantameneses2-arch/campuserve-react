

import {
  Navigate,
  Route,
  Routes,
} from "react-router-dom";


import ClaimStub from "./pages/student/ClaimStub";
import { QueueCheckInRedirect } from "./pages/student/QueuePage";
import DocumentRequestList from "./pages/student/DocumentRequestList";

import "./App.css";
import LoginBrandPanel from "./components/login/LoginBrandPanel";
import EyeIcon from "./components/login/EyeIcon";
import AlumniAccessForm from "./components/login/AlumniAccessForm";
import StudentLoginIntro from "./components/login/StudentLoginIntro";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  signInWithEmailAndPassword,
  signOut,
  sendPasswordResetEmail,
  onAuthStateChanged,
  User,
} from "firebase/auth";

import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from "firebase/firestore";

import {
  auth,
  db,
} from "../firebase";

import {
  changeOwnPassword,
  getErrorCode,
  MIN_PASSWORD_LENGTH,
  validateNewPassword,
} from "./services/passwordChange";

import AdminDashboard from "./dashboards/AdminDashboard/AdminDashboard";
import StudentDashboard from "./dashboards/StudentDashboard/StudentDashboard";
import RegistrarDashboard from "./dashboards/RegistrarDashboard/RegistrarDashboard";
import GeneralOfficeDashboard from "./dashboards/GeneralOfficeDashboard/GeneralOfficeDashboard";
import CashierDashboard from "./dashboards/CashierDashboard/CashierDashboard";


/*
 * TESTING ONLY: shows the "open a dashboard without logging in" buttons
 * on the login page, on the live site too. Set to false (or
 * import.meta.env.DEV for local-only) before the final defense.
 */
const SHOW_TEST_LOGIN = true;

/* TESTING ONLY: roles shown in the login page's dashboard shortcuts. */
const TEST_ROLES: [string, string][] = [
  ["alumni", "Alumni"],
  ["registrar", "Registrar"],
  ["cashier", "Cashier"],
  ["general_office", "General Office"],
  ["admin", "Admin"],
];

type Account = {
  email?: string;
  isSeed?: boolean;
  name?: string;
  lastName?: string;
  firstName?: string;
  middleName?: string;
  suffix?: string;
  role?: string;
  status?: string;
  firebaseUid?: string;

  // True while the person is still on the temporary password an admin issued.
  mustChangePassword?: boolean;

  // Common information
  campus?: string;
  contactNumber?: string;

  // Student and alumni information
  student_id?: string;
  college?: string;
  program?: string;
  yearLevel?: string;
  section?: string;
  semester?: string;

  // Alumni-only information
  yearGraduated?: string;

  // Employee information
  employeeId?: string;
  department?: string;
  position?: string;
  isRegistrarHead?: boolean;
};

/*
 * One message for a wrong email AND a wrong password, so the login form can't
 * be used to find out which emails are registered.
 */
const INVALID_LOGIN_MESSAGE = "Incorrect email or password.";

/* Roles that have a dashboard. A session for any other role is not restored. */
const KNOWN_ROLES = new Set([
  "student",
  "alumni",
  "registrar",
  "cashier",
  "general_office",
  "admin",
]);

function describeLoginError(code?: string): string {
  switch (code) {
    case "auth/too-many-requests":
      return "Too many failed attempts. Please wait a few minutes and try again.";
    case "auth/network-request-failed":
      return "Network problem. Check your connection and try again.";
    case "auth/user-disabled":
      return "Your CampuServe account is not active.";
    case "auth/invalid-email":
    case "auth/invalid-credential":
    case "auth/user-not-found":
    case "auth/wrong-password":
      return INVALID_LOGIN_MESSAGE;
    default:
      return "We couldn't sign you in. Please try again.";
  }
}

function App() {
  const [account, setAccount] =
    useState<Account | null>(null);

  // The Firebase UID of the account on screen, for the auth listener
  // (which is set up once and can't read the latest state directly).
  const accountUidRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    accountUidRef.current = account?.firebaseUid;
  }, [account]);

  // Students see a short intro after signing in (not on session restore).
  const [showStudentIntro, setShowStudentIntro] = useState(false);
  const dismissStudentIntro = useCallback(() => setShowStudentIntro(false), []);

  /*
   * Where the account on screen came from: a real Firebase sign-in, or the
   * testing-only shortcut (no Firebase session at all). The auth listener
   * only clears Firebase-backed sessions, so test logins keep working.
   */
  const sessionSourceRef = useRef<"firebase" | "test" | null>(null);

  /*
   * True while handleEmailLogin is running. That handler signs in with
   * Firebase and then decides itself what happens (dashboard, "choose a new
   * password", or sign out again), so the listener must not act meanwhile.
   */
  const loginInProgressRef = useRef(false);

  function completeSignIn(
    accountData: Account,
    source: "firebase" | "test" = "firebase"
  ) {
    sessionSourceRef.current = source;
    setShowStudentIntro(
      accountData.role === "student" &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
    setAccount(accountData);
  }

  // Starts true: nothing is shown until Firebase says whether a session exists.
  const [authChecking, setAuthChecking] = useState(true);

  const [error, setError] = useState("");

  const [message, setMessage] =
    useState("");

  const [loading, setLoading] =
    useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  // Show/hide login password
  const [showPassword, setShowPassword] =
    useState(false);

  // Alumni Access page (opened from the login page).
  const [showAlumniAccess, setShowAlumniAccess] = useState(false);

  const [showForgotPassword, setShowForgotPassword] =
    useState(false);

  const [resetEmail, setResetEmail] =
    useState("");

  const [showPasswordChange, setShowPasswordChange] =
    useState(false);

  const [newPassword, setNewPassword] =
    useState("");

  const [confirmPassword, setConfirmPassword] =
    useState("");

  // Show/hide Create Password
  const [showNewPassword, setShowNewPassword] =
    useState(false);

  // Show/hide Confirm Password
  const [showConfirmPassword, setShowConfirmPassword] =
    useState(false);

  const [pendingUser, setPendingUser] =
    useState<User | null>(null);

  const [pendingAccount, setPendingAccount] =
    useState<{
      documentId: string;
      accountData: Account;
    } | null>(null);

  // The temporary password the person just signed in with. Kept in memory only,
  // until they have chosen their own (or cancelled).
  const issuedPasswordRef = useRef("");

  // ==================================================
  // FIND CAMPUSERVE ACCOUNT
  // ==================================================

  const findAccountByEmail = async (
    userEmail: string
  ) => {
    const normalizedEmail =
      userEmail.trim().toLowerCase();

    const accountsQuery = query(
      collection(db, "accounts"),
      where(
        "email",
        "==",
        normalizedEmail
      )
    );

    const accountSnapshot =
      await getDocs(accountsQuery);

    if (accountSnapshot.empty) {
      return null;
    }

    const accountDocument =
      accountSnapshot.docs[0];

    const accountData =
      accountDocument.data() as Account;

    return {
      documentId:
        accountDocument.id,
      accountData,
    };
  };
  // ==================================================
  // TESTING ONLY: open a dashboard without logging in
  // Shown while SHOW_TEST_LOGIN is true, including on the deployed site
  // (for phone testing): anyone with the link can open any dashboard. Lists every active account in Firestore, grouped by
  // role; clicking one opens that account's dashboard.
  // Remove before the final defense.
  // ==================================================

  const [testAccounts, setTestAccounts] = useState<Account[]>([]);
  const [testAccountsLoading, setTestAccountsLoading] = useState(
    SHOW_TEST_LOGIN
  );

  useEffect(() => {
    if (!SHOW_TEST_LOGIN) return;

    let active = true;

    getDocs(
      query(collection(db, "accounts"), where("status", "==", "active"))
    )
      .then((snapshot) => {
        if (!active) return;

        setTestAccounts(
          snapshot.docs
            .map((item) => item.data() as Account)
            .sort((x, y) =>
              String(x.name || x.email || "").localeCompare(
                String(y.name || y.email || "")
              )
            )
        );
      })
      .catch((testError) =>
        console.error("Could not load test accounts:", testError)
      )
      .finally(() => {
        if (active) setTestAccountsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const handleTestLogin = (testAccount: Account) => {
    setError("");
    setMessage("");
    completeSignIn(testAccount, "test");
  };

  // ==================================================
  // RESTORE LOGGED-IN ACCOUNT WHEN APP LOADS
  // ==================================================
  useEffect(() => {
    let firstAuthCheck = true;

    // Forget the Firebase-backed account and go back to the login page.
    const clearFirebaseSession = () => {
      if (sessionSourceRef.current === "firebase") {
        sessionSourceRef.current = null;
        setShowStudentIntro(false);
        setAccount(null);
      }
    };

    // Look up and check the CampuServe account for a Firebase user.
    // Returns null when the session must not be restored.
    const loadAccountForUser = async (
      user: User
    ): Promise<Account | null> => {
      // Every account signs in with a password, so a session
      // without one is not a valid CampuServe session.
      const hasPasswordProvider = user.providerData.some(
        (provider) => provider.providerId === "password"
      );

      if (!hasPasswordProvider) return null;

      // Find the CampuServe account by Firebase UID.
      const accountSnapshot = await getDocs(
        query(
          collection(db, "accounts"),
          where("firebaseUid", "==", user.uid)
        )
      );

      let restoredAccount: Account | null = null;

      if (!accountSnapshot.empty) {
        restoredAccount = accountSnapshot.docs[0].data() as Account;
      } else if (user.email) {
        // Fallback for accounts that do not yet have their Firebase UID
        // saved. Never accept one already linked to a different UID.
        const accountResult = await findAccountByEmail(user.email);

        if (
          accountResult &&
          (!accountResult.accountData.firebaseUid ||
            accountResult.accountData.firebaseUid === user.uid)
        ) {
          restoredAccount = accountResult.accountData;
        }
      }

      if (!restoredAccount) return null;

      // The account must be active.
      if (restoredAccount.status !== "active") return null;

      // The account must have a role with a dashboard.
      if (!restoredAccount.role || !KNOWN_ROLES.has(restoredAccount.role)) {
        return null;
      }

      // Someone still on a temporary password must go through the
      // "choose your own password" screen, not straight to a dashboard.
      if (restoredAccount.mustChangePassword === true) return null;

      return { ...restoredAccount, firebaseUid: user.uid };
    };

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      const isFirstCheck = firstAuthCheck;
      firstAuthCheck = false;

      // ----------------------------------------------
      // Later changes (after the first check)
      // ----------------------------------------------
      if (!isFirstCheck) {
        // The login handler owns sign-ins it starts.
        if (loginInProgressRef.current) return;

        // Signed out (in another tab, token revoked, account deleted...).
        if (!user) {
          clearFirebaseSession();
          return;
        }

        // A different Firebase user than the one on screen: the on-screen
        // account no longer matches the real session.
        if (
          sessionSourceRef.current === "firebase" &&
          user.uid !== accountUidRef.current
        ) {
          clearFirebaseSession();
          await signOut(auth).catch(() => undefined);
        }

        return;
      }

      // ----------------------------------------------
      // First check: restore the session when the app loads
      // ----------------------------------------------
      try {
        if (!user) return;

        const restoredAccount = await loadAccountForUser(user);

        // A login started while this check was running: let it decide.
        if (loginInProgressRef.current) return;

        if (!restoredAccount) {
          await signOut(auth);
          return;
        }

        // Restore the logged-in account (no student intro on restore).
        sessionSourceRef.current = "firebase";
        setAccount(restoredAccount);
      } catch (restoreError) {
        console.error("Session restoration error:", restoreError);
        await signOut(auth).catch(() => undefined);
      } finally {
        setAuthChecking(false);
      }
    });

    return () => unsubscribe();
  }, []);

  // ==================================================
  // EMAIL + PASSWORD LOGIN
  //
  // Accounts are created by an administrator, who issues a temporary
  // password. The first sign-in with it must be followed by choosing your own
  // password (see the "choose a new password" screen below).
  //
  // Order matters: the password is checked FIRST, and only a person who got it
  // right is told anything about their account (inactive, awaiting approval).
  // ==================================================

  const resetPasswordChangeState = () => {
    issuedPasswordRef.current = "";
    setShowPasswordChange(false);
    setNewPassword("");
    setConfirmPassword("");
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setPendingUser(null);
    setPendingAccount(null);
  };

  const handleEmailLogin = async () => {
    setError("");
    setMessage("");

    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail) {
      setError("Please enter your email address.");
      return;
    }

    if (!password) {
      setError("Please enter your password.");
      return;
    }

    setLoading(true);
    loginInProgressRef.current = true;

    try {
      // ----------------------------------------------
      // 1. Check the password with Firebase
      // ----------------------------------------------
      const result = await signInWithEmailAndPassword(
        auth,
        normalizedEmail,
        password
      );

      const user = result.user;

      // ----------------------------------------------
      // 2. Now signed in: find the CampuServe account
      // ----------------------------------------------
      const accountResult = await findAccountByEmail(normalizedEmail);

      if (!accountResult) {
        await signOut(auth);
        setError(INVALID_LOGIN_MESSAGE);
        return;
      }

      const { documentId, accountData } = accountResult;

      // ----------------------------------------------
      // 3. Check account status
      // ----------------------------------------------
      if (accountData.status !== "active") {
        await signOut(auth);

        setError(
          accountData.role === "alumni"
            ? "Your alumni account is still awaiting approval."
            : "Your CampuServe account is not active."
        );

        return;
      }

      // ----------------------------------------------
      // 4. Remember the Firebase UID and the sign-in time.
      //    Not essential, so a failure here doesn't block the login.
      // ----------------------------------------------
      try {
        await updateDoc(doc(db, "accounts", documentId), {
          firebaseUid: user.uid,
          lastLoginAt: serverTimestamp(),
        });
      } catch (saveError) {
        console.warn("Could not save sign-in details:", saveError);
      }

      // ----------------------------------------------
      // 5. Still on the temporary password? Make them
      //    choose their own before anything else.
      // ----------------------------------------------
      if (accountData.mustChangePassword === true) {
        issuedPasswordRef.current = password;

        setPendingUser(user);
        setPendingAccount({
          documentId,
          accountData: { ...accountData, firebaseUid: user.uid },
        });
        setShowPasswordChange(true);

        setPassword("");
        return;
      }

      // ----------------------------------------------
      // 6. Signed in
      // ----------------------------------------------
      completeSignIn({
        ...accountData,
        firebaseUid: user.uid,
      });

      setEmail("");
      setPassword("");
    } catch (error) {
      const code = getErrorCode(error);

      console.error("Email login error:", code || "unknown-error");

      setError(describeLoginError(code));
    } finally {
      loginInProgressRef.current = false;
      setLoading(false);
    }
  };

  // ==================================================
  // CHOOSE YOUR OWN PASSWORD (first sign-in with a temporary one)
  // ==================================================

  const handleChangeIssuedPassword = async () => {
    setError("");
    setMessage("");

    if (!pendingUser || !pendingAccount) {
      setError("Your sign-in session could not be found. Please sign in again.");
      return;
    }

    const problem = validateNewPassword(
      newPassword,
      confirmPassword,
      issuedPasswordRef.current
    );

    if (problem) {
      setError(problem);
      return;
    }

    setLoading(true);

    try {
      await changeOwnPassword(issuedPasswordRef.current, newPassword);

      completeSignIn({
        ...pendingAccount.accountData,
        mustChangePassword: false,
        firebaseUid: pendingUser.uid,
      });

      resetPasswordChangeState();
      setEmail("");
      setPassword("");
    } catch (error) {
      setError(
        error instanceof Error && error.message
          ? error.message
          : "We couldn't change your password. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  // ==================================================
  // FORGOT PASSWORD
  //
  // Always answers the same way, whether or not the email is registered, so
  // it can't be used to discover who has an account.
  // ==================================================

  const handleForgotPassword = async () => {
    setError("");
    setMessage("");

    const normalizedEmail = resetEmail.trim().toLowerCase();

    if (!normalizedEmail) {
      setError("Please enter your registered email address.");
      return;
    }

    setLoading(true);

    try {
      await sendPasswordResetEmail(auth, normalizedEmail);
    } catch (error) {
      const code = getErrorCode(error);

      // "No such user" must look exactly like success. Only problems the
      // person can act on are shown.
      if (code === "auth/invalid-email") {
        setError("Please enter a valid email address.");
        setLoading(false);
        return;
      }

      if (code === "auth/too-many-requests") {
        setError("Too many requests. Please wait a few minutes and try again.");
        setLoading(false);
        return;
      }

      console.warn("Password reset request:", code || "unknown-error");
    }

    setMessage(
      "If that email is registered, a password reset link has been sent. Please check your inbox."
    );

    setResetEmail("");
    setLoading(false);
  };

  // ==================================================
  // LOGOUT
  // ==================================================

  //const handleLogout = async () => {
  //   await signOut(auth);

  //   setAccount(null);

  // setEmail("");
  //  setPassword("");
  //  setError("");
  //  setMessage("");
  //  };

  // ==================================================
  // LOGIN SCREEN
  // ==================================================

  // ==================================================
  // WAIT FOR FIREBASE SESSION RESTORATION
  // ==================================================

  if (authChecking) {
    return (
      <div className="campuserve-login-page cs-owl-login cs-owl-login--loading">
        <div className="campuserve-login-card">
          <h2>CampuServe</h2>
          <p>Restoring your account session...</p>
        </div>
      </div>
    );
  }

  // ==================================================
  // LOGIN SCREEN
  // ==================================================

  if (!account) {
    // ----------------------------------------------
    // SET UP PASSWORD SCREEN
    // ----------------------------------------------

    if (showPasswordChange) {
      return (
        <div className="campuserve-login-page cs-owl-login">

          <LoginBrandPanel />


          <div className="campuserve-login-area">

            <div className="campuserve-login-card">

              <div className="campuserve-login-heading">

                <h2>
                  Choose a new password
                </h2>

                <p>
                  You signed in with a temporary password
                  issued by your administrator. Choose
                  your own password to continue.
                </p>

              </div>


              {pendingUser?.email && (
                <div className="campuserve-info-box">

                  Signed in as

                  <div className="campuserve-email-badge">
                    {pendingUser.email}
                  </div>

                </div>
              )}


              {/* NEW PASSWORD */}

              <div className="campuserve-form-group">

                <label>
                  New password
                </label>

                <div className="campuserve-input-wrapper">

                  <input
                    className="campuserve-input campuserve-password-input"
                    type={
                      showNewPassword
                        ? "text"
                        : "password"
                    }
                    placeholder="Choose a new password"
                    value={newPassword}
                    onChange={(event) =>
                      setNewPassword(
                        event.target.value
                      )
                    }
                    disabled={loading}
                  />

                  <button
                    type="button"
                    className="campuserve-password-toggle"
                    onClick={() =>
                      setShowNewPassword(
                        !showNewPassword
                      )
                    }
                    disabled={loading}
                    aria-label={
                      showNewPassword
                        ? "Hide password"
                        : "Show password"
                    }
                  >
                    {showNewPassword
                      ? "🙈"
                      : "👁"}
                  </button>

                </div>

                <div className="campuserve-password-requirement">
                  At least {MIN_PASSWORD_LENGTH} characters
                </div>

              </div>


              {/* CONFIRM PASSWORD */}

              <div className="campuserve-form-group">

                <label>
                  Confirm password
                </label>

                <div className="campuserve-input-wrapper">

                  <input
                    className="campuserve-input campuserve-password-input"
                    type={
                      showConfirmPassword
                        ? "text"
                        : "password"
                    }
                    placeholder="Re-enter your new password"
                    value={confirmPassword}
                    onChange={(event) =>
                      setConfirmPassword(
                        event.target.value
                      )
                    }
                    disabled={loading}
                  />

                  <button
                    type="button"
                    className="campuserve-password-toggle"
                    onClick={() =>
                      setShowConfirmPassword(
                        !showConfirmPassword
                      )
                    }
                    disabled={loading}
                    aria-label={
                      showConfirmPassword
                        ? "Hide password"
                        : "Show password"
                    }
                  >
                    {showConfirmPassword
                      ? "🙈"
                      : "👁"}
                  </button>

                </div>

              </div>


              {/* CREATE PASSWORD */}

              <button
                className="campuserve-primary-button"
                onClick={handleChangeIssuedPassword}
                disabled={loading}
              >
                {loading
                  ? "Saving..."
                  : "Save password and continue"}
              </button>


              {/* CANCEL */}

              <button
                className="campuserve-secondary-button"
                onClick={async () => {
                  await signOut(auth);
                  resetPasswordChangeState();
                  setError("");
                  setMessage("");
                }}
                disabled={loading}
              >
                Cancel
              </button>


              {error && (
                <div className="campuserve-error">
                  {error}
                </div>
              )}

            </div>

          </div>

        </div>
      );
    }

    // ----------------------------------------------
    // ALUMNI ACCESS SCREEN
    // ----------------------------------------------

    if (showAlumniAccess) {
      return (
        <div className="campuserve-login-page cs-owl-login">
          <LoginBrandPanel />

          <div className="campuserve-login-area">
            <div className="campuserve-login-card cs-alumni-page">
              <button
                type="button"
                className="cs-alumni-back"
                onClick={() => setShowAlumniAccess(false)}
              >
                <span aria-hidden="true">←</span> Back to log in
              </button>

              <div className="campuserve-login-heading">
                <h2>Alumni Access</h2>
                <p>
                  Studied at PSU before? Send your details and the
                  Registrar will check them against school records
                  before your alumni account is created.
                </p>
              </div>

              <AlumniAccessForm standalone />
            </div>
          </div>
        </div>
      );
    }

    // ----------------------------------------------
    // FORGOT PASSWORD SCREEN
    // ----------------------------------------------

    if (showForgotPassword) {
      return (
        <div className="campuserve-login-page cs-owl-login">

          <LoginBrandPanel />


          <div className="campuserve-login-area">

            <div className="campuserve-login-card">

              <div className="campuserve-login-heading">

                <h2>
                  Reset your password
                </h2>

                <p>
                  Enter your registered email
                  address and we'll send you a
                  password reset link.
                </p>

              </div>


              <div className="campuserve-form-group">

                <label>
                  Email address
                </label>

                <input
                  className="campuserve-input"
                  type="email"
                  placeholder="e.g. 26bm3490_ms@psu.edu.ph"
                  value={resetEmail}
                  onChange={(event) =>
                    setResetEmail(
                      event.target.value
                    )
                  }
                  disabled={loading}
                />

              </div>


              <button
                className="campuserve-primary-button"
                onClick={handleForgotPassword}
                disabled={loading}
              >
                {loading
                  ? "Sending..."
                  : "Send reset email"}
              </button>


              <button
                className="campuserve-secondary-button"
                onClick={() => {

                  setShowForgotPassword(false);

                  setResetEmail("");
                  setError("");
                  setMessage("");

                }}
                disabled={loading}
              >
                Back to login
              </button>


              {error && (
                <div className="campuserve-error">
                  {error}
                </div>
              )}


              {message && (
                <div className="campuserve-success">
                  {message}
                </div>
              )}

            </div>

          </div>

        </div>
      );
    }

    // ----------------------------------------------
    // NORMAL LOGIN SCREEN
    // ----------------------------------------------

    return (
      <div className="campuserve-login-page cs-owl-login">

        {/* ============================================
        UNIVERSITY BRANDING
    ============================================ */}

        <LoginBrandPanel />


        {/* ============================================
        LOGIN AREA
    ============================================ */}

        <div className="campuserve-login-area">

          <div className="campuserve-login-card">

            <div className="campuserve-login-heading">

              <h2>
                Welcome back
              </h2>

              <p>
                Sign in to your CampuServe account
                to continue.
              </p>

            </div>


            {/* EMAIL */}

            <div className="campuserve-form-group">

              <label>
                Email address
              </label>

              <input
                className="campuserve-input"
                type="email"
                placeholder="e.g. 26bm3490_ms@psu.edu.ph"
                value={email}
                onChange={(event) =>
                  setEmail(event.target.value)
                }
                disabled={loading}
              />

            </div>


            {/* PASSWORD */}

            <div className="campuserve-form-group">

              <label>
                Password
              </label>

              <div className="campuserve-input-wrapper">

                <input
                  className="campuserve-input campuserve-password-input"
                  type={
                    showPassword
                      ? "text"
                      : "password"
                  }
                  placeholder="Enter your password"
                  value={password}
                  onChange={(event) =>
                    setPassword(
                      event.target.value
                    )
                  }
                  disabled={loading}
                />

                <button
                  type="button"
                  className="campuserve-password-toggle"
                  onClick={() =>
                    setShowPassword(
                      !showPassword
                    )
                  }
                  disabled={loading}
                  aria-label={
                    showPassword
                      ? "Hide password"
                      : "Show password"
                  }
                >
                  <EyeIcon hidden={showPassword} />
                </button>

              </div>

            </div>


            {/* FORGOT PASSWORD */}

            <div className="campuserve-forgot-row">

              <button
                type="button"
                className="campuserve-link-button"
                onClick={() => {

                  setShowForgotPassword(true);

                  setError("");
                  setMessage("");

                }}
                disabled={loading}
              >
                Forgot password?
              </button>

            </div>


            {/* LOGIN */}

            <button
              className="campuserve-primary-button"
              onClick={handleEmailLogin}
              disabled={loading}
            >
              {loading
                ? "Signing in..."
                : "Sign in"}
            </button>


            {/* ERROR */}

            {error && (
              <div className="campuserve-error">
                {error}
              </div>
            )}


            {/* SUCCESS */}

            {message && (
              <div className="campuserve-success">
                {message}
              </div>
            )}


            {/* ALUMNI */}

            <AlumniAccessForm
              onOpen={() => {
                setShowAlumniAccess(true);
                setError("");
                setMessage("");
                window.scrollTo({ top: 0 });
              }}
            />


            {/* TESTING ONLY: dev server shortcuts, hidden on the live site */}

            {SHOW_TEST_LOGIN && (
              <div className="campuserve-dev-access">
                <span>TESTING ONLY · open a dashboard without logging in</span>

                {testAccountsLoading ? (
                  <p className="campuserve-dev-access__empty">Loading accounts…</p>
                ) : (
                  <>
  {/* REAL STUDENT ACCOUNTS */}
  {[
    {
      title: "Real Student Accounts",
      accounts: testAccounts.filter(
        (item) =>
          item.role === "student" &&
          item.isSeed !== true
      ),
    },
    {
      title: "Seeded Student Accounts",
      accounts: testAccounts.filter(
        (item) =>
          item.role === "student" &&
          item.isSeed === true
      ),
    },
  ].map((group) => (
    <div
      className="campuserve-dev-access__group"
      key={group.title}
    >
      <strong>
        {group.title}{" "}
        <small>({group.accounts.length})</small>
      </strong>

      {group.accounts.length === 0 ? (
        <p className="campuserve-dev-access__empty">
          No active accounts
        </p>
      ) : (
        <div className="campuserve-dev-access__buttons">
          {group.accounts.map((item, index) => (
            <button
              key={
                item.email ||
                item.student_id ||
                index
              }
              type="button"
              onClick={() => handleTestLogin(item)}
              title={item.email}
            >
              <b>
                {item.name ||
                  [item.firstName, item.lastName]
                    .filter(Boolean)
                    .join(" ") ||
                  item.email ||
                  "Unnamed account"}
              </b>
              <small>
                {item.student_id || item.email}
              </small>
            </button>
          ))}
        </div>
      )}
    </div>
  ))}

  {/* OTHER ACCOUNT ROLES */}
  {TEST_ROLES.map(([role, label]) => {
    const roleAccounts = testAccounts.filter(
      (item) => item.role === role
    );

    return (
      <div
        className="campuserve-dev-access__group"
        key={role}
      >
        <strong>
          {label} <small>({roleAccounts.length})</small>
        </strong>

        {roleAccounts.length === 0 ? (
          <p className="campuserve-dev-access__empty">
            No active {label.toLowerCase()} accounts
          </p>
        ) : (
          <div className="campuserve-dev-access__buttons">
            {roleAccounts.map((item, index) => (
              <button
                key={item.email || item.student_id || index}
                type="button"
                onClick={() => handleTestLogin(item)}
                title={item.email}
              >
                <b>
                  {item.name ||
                    [item.firstName, item.lastName]
                      .filter(Boolean)
                      .join(" ") ||
                    item.email ||
                    "Unnamed account"}
                </b>
                <small>
                  {item.student_id || item.email}
                </small>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  })}
</>
                )}
              </div>
            )}

          </div>

        </div>

      </div>
    );
  }

  // ==================================================
  // AUTHENTICATED APPLICATION
  // ==================================================

  // The intro plays on top of the dashboard, which is already rendered
  // underneath, so when it fades out the student lands on a ready page.
  const introCover = showStudentIntro
    ? ({ "aria-hidden": true, inert: "" } as Record<string, unknown>)
    : {};

  return (
    <>
    {showStudentIntro && (
      <StudentLoginIntro onFinish={dismissStudentIntro} />
    )}
    <div {...introCover}>
      {/* The student dashboard has its own branded sidebar and top bar,
          so this generic heading is only shown for the other roles. */}
      {account.role !== "student" &&
        account.role !== "alumni" && (
          <>
            
            <hr />
          </>
        )}

      <Routes>

        {/* -------------------------------------------
            STUDENT DASHBOARD
        ------------------------------------------- */}

        <Route
          path="/student"
          element={
            account.role ===
              "student" ||
              account.role ===
              "alumni" ? (
              <StudentDashboard
                account={account}
                introActive={showStudentIntro}
              />
            ) : (
              <Navigate
                to="/"
                replace
              />
            )
          }
        />

        {/* -------------------------------------------
            SMART QUEUE CHECK-IN (printed office QR code)
            /student/queue?checkin=REGISTRAR
        ------------------------------------------- */}

        <Route
          path="/student/queue"
          element={
            account.role ===
              "student" ||
              account.role ===
              "alumni" ? (
              <QueueCheckInRedirect />
            ) : (
              <Navigate
                to="/"
                replace
              />
            )
          }
        />

        {/* -------------------------------------------
            STUDENT / ALUMNI DOCUMENT REQUESTS
        ------------------------------------------- */}

        <Route
          path="/student/requests"
          element={
            account.role ===
              "student" ||
              account.role ===
              "alumni" ? (
              <DocumentRequestList
                studentId={
                  account.student_id ||
                  ""
                }
              />
            ) : (
              <Navigate
                to="/student"
                replace
              />
            )
          }
        />

        {/* -------------------------------------------
            STUDENT / ALUMNI CLAIM STUB
        ------------------------------------------- */}

        <Route
          path="/student/requests/:requestId/claim"
          element={
            account.role ===
              "student" ||
              account.role ===
              "alumni" ? (
              <ClaimStub />
            ) : (
              <Navigate
                to="/student"
                replace
              />
            )
          }
        />

        {/* -------------------------------------------
            ADMIN DASHBOARD
        ------------------------------------------- */}

        <Route
          path="/admin"
          element={
            account.role ===
              "admin" ? (
              <AdminDashboard
                account={account}
              />
            ) : (
              <Navigate
                to="/"
                replace
              />
            )
          }
        />

        {/* -------------------------------------------
            GENERAL OFFICE DASHBOARD
        ------------------------------------------- */}

        <Route
          path="/general-office"
          element={
            account.role ===
              "general_office" ? (
              <GeneralOfficeDashboard
                account={account}
              />
            ) : (
              <Navigate
                to="/"
                replace
              />
            )
          }
        />

        {/* CASHIER DASHBOARD */}
        <Route
          path="/cashier"
          element={
            account.role === "cashier" ? (
              <CashierDashboard account={account} />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />

        {/* -------------------------------------------
            DEFAULT DASHBOARD
        ------------------------------------------- */}

        <Route
          path="/"
          element={
            <>
              {(account.role ===
                "student" ||
                account.role ===
                "alumni") && (
                  <Navigate
                    to="/student"
                    replace
                  />
                )}

              {account.role === "cashier" && (
                <Navigate to="/cashier" replace />
              )}

              {account.role ===
                "admin" && (
                  <Navigate
                    to="/admin"
                    replace
                  />
                )}

              {account.role ===
                "general_office" && (
                  <Navigate
                    to="/general-office"
                    replace
                  />
                )}

              {account.role === "registrar" && (
                <RegistrarDashboard account={account} />
              )}


            </>
          }
        />

        {/* -------------------------------------------
            UNKNOWN ROUTE
        ------------------------------------------- */}

        <Route
          path="*"
          element={
            <Navigate
              to="/"
              replace
            />
          }
        />

      </Routes>


    </div>
    </>
  );
}

export default App;
