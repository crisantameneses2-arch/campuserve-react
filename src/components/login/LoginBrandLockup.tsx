export default function LoginBrandLockup() {
  return (
    <div className="login-brand-lockup">
      <span className="login-brand-emblem" aria-hidden="true">
        <svg viewBox="0 0 40 40" fill="none">
          <path
            d="M20 3 35 12V28L20 37 5 28V12L20 3Z"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="m12 14 8-4 8 4v10l-8 5-8-5V14Z"
            fill="currentColor"
            opacity=".22"
          />
          <path
            d="M14 16.5 20 13l6 3.5V24l-6 3.5v-7.5Z"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>
      </span>

      <span>
        <strong>
          campuserve<span className="login-brand-dot">.</span>
        </strong>
        <small>PSU LINGAYEN CAMPUS</small>
      </span>
    </div>
  );
}
