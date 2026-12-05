import CampuServeLogo from "../CampuServeLogo";

export default function LoginBrandLockup({ name = "campuserve" }: { name?: string }) {
  return (
    <div className="login-brand-lockup">
      <CampuServeLogo className="login-brand-emblem" />

      <span>
        <strong>
          {name}<span className="login-brand-dot">.</span>
        </strong>
        <small>PSU LINGAYEN CAMPUS</small>
      </span>
    </div>
  );
}
