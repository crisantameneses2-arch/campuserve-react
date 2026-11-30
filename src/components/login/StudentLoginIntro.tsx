import { useEffect, useRef, useState } from "react";
import reel from "../../assets/campuserve-login-reel.mp4";
import { useStandaloneStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import "./StudentLoginIntro.css";

const INTRO_TIMEOUT_MS = 15_000;

export default function StudentLoginIntro({ onFinish }: { onFinish: () => void }) {
  const { t } = useStandaloneStudentTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(true);

  useEffect(() => {
    const video = videoRef.current;
    let active = true;
    const timeout = window.setTimeout(onFinish, INTRO_TIMEOUT_MS);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onFinish();
    };

    window.addEventListener("keydown", handleKeyDown);
    video?.play().catch(() => {
      if (active) onFinish();
    });

    return () => {
      active = false;
      video?.pause();
      window.clearTimeout(timeout);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onFinish]);

  function toggleSound() {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setMuted(video.muted);
  }

  return (
    <main className="student-login-intro" aria-label={t("CampuServe introduction")}>
      <div className="student-login-intro__actions">
        <button type="button" onClick={toggleSound}>
          {t(muted ? "Unmute" : "Mute")}
        </button>
        <button type="button" className="student-login-intro__skip" onClick={onFinish} autoFocus>
          {t("Skip")}
        </button>
      </div>

      <video
        ref={videoRef}
        src={reel}
        muted={muted}
        playsInline
        onEnded={onFinish}
        onError={onFinish}
      />
    </main>
  );
}
