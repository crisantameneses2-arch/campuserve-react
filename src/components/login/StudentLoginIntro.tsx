import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { useStandaloneStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import { createOneDotReel, ONE_DOT_DURATION_SECONDS, renderOneDotAudio } from "./oneDotReel.mjs";
import LoginBrandLockup from "./LoginBrandLockup";
import "./StudentLoginIntro.css";

const INTRO_DURATION_MS = ONE_DOT_DURATION_SECONDS * 1000;
const INTRO_FALLBACK_MS = INTRO_DURATION_MS + 2000;
// How long the intro takes to dissolve into the dashboard beneath it.
const INTRO_EXIT_MS = 700;

export default function StudentLoginIntro({ onFinish }: {
  onFinish: () => void;
}) {
  const { t } = useStandaloneStudentTranslation();
  const sceneId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const startedAt = useRef<number | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const [playing, setPlaying] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);

  // Fade the intro away to reveal the dashboard instead of cutting to it.
  const finish = useCallback(() => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onFinish();
      return;
    }
    setLeaving(true);
  }, [onFinish]);

  useEffect(() => {
    if (!leaving) return;
    const done = window.setTimeout(onFinish, INTRO_EXIT_MS);
    return () => window.clearTimeout(done);
  }, [leaving, onFinish]);

  const closeAudio = useCallback(() => {
    const context = audio.current;
    audio.current = null;
    if (context) void context.close().catch(() => {});
  }, []);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    let active = true;
    let frameId = 0;
    const fallback = window.setTimeout(finish, INTRO_FALLBACK_MS);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handleMotionChange = () => {
      if (motion.matches) finish();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") finish();
    };

    motion.addEventListener("change", handleMotionChange);
    window.addEventListener("keydown", handleKeyDown);
    if (motion.matches) {
      finish();
    } else {
      const idPrefix = `one-dot-${sceneId.replace(/[^a-z0-9]/gi, "")}-`;
      void createOneDotReel(svg, idPrefix).then((drawFrame) => {
        if (!active) return;
        const start = performance.now();
        startedAt.current = start;
        drawFrame(0);
        setPlaying(true);

        function updateFrame(now: number) {
          const elapsed = Math.max(0, now - start);
          drawFrame(elapsed / 1000);
          if (elapsed < INTRO_DURATION_MS) {
            frameId = window.requestAnimationFrame(updateFrame);
          } else {
            finish();
          }
        }

        frameId = window.requestAnimationFrame(updateFrame);
      }).catch(() => {
        if (active) finish();
      });
    }

    return () => {
      active = false;
      startedAt.current = null;
      window.clearTimeout(fallback);
      window.cancelAnimationFrame(frameId);
      motion.removeEventListener("change", handleMotionChange);
      window.removeEventListener("keydown", handleKeyDown);
      closeAudio();
    };
  }, [closeAudio, finish, sceneId]);

  async function toggleSound() {
    if (audio.current) {
      closeAudio();
      setSoundOn(false);
      return;
    }

    let context: AudioContext | undefined;
    try {
      context = new AudioContext();
      audio.current = context;
      setSoundOn(true);
      const [, buffer] = await Promise.all([context.resume(), renderOneDotAudio()]);
      if (audio.current !== context || startedAt.current === null) return;

      const offset = (performance.now() - startedAt.current) / 1000;
      if (offset >= buffer.duration) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.start(0, offset);
    } catch {
      if (audio.current === context) {
        closeAudio();
        setSoundOn(false);
      }
    }
  }

  return (
    <main
      className={`cs-owl-login student-login-intro${leaving ? " is-leaving" : ""}`}
      aria-label="CampuServe"
      style={{
        "--intro-duration": `${INTRO_DURATION_MS}ms`,
        "--intro-exit": `${INTRO_EXIT_MS}ms`,
      } as CSSProperties}
      // A tap or click anywhere skips the intro. The Sound button keeps
      // its own job; the Skip button already calls finish.
      onClick={(event) => {
        if ((event.target as Element).closest("button")) return;
        finish();
      }}
    >
      <header className="student-login-intro__header">
        <LoginBrandLockup name="CampuServe" />
        <div className="student-login-intro__actions">
          {typeof AudioContext !== "undefined" && typeof OfflineAudioContext !== "undefined" && (
            <button type="button" onClick={toggleSound} disabled={!playing} aria-pressed={soundOn}>
              {t("Sound")}
            </button>
          )}
          <button type="button" className="student-login-intro__skip" onClick={finish} autoFocus>
            {t("Skip")}
            <span aria-hidden="true">→</span>
          </button>
        </div>
      </header>

      <svg className="student-login-intro__scene" ref={svgRef} viewBox="280 140 1360 800"
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true" />

      <footer className="student-login-intro__footer">
        <div className="student-login-intro__statusline">
          <span className="student-login-intro__status">{t("Signed in")}</span>
          <span className="student-login-intro__hint">{t("Tap anywhere to skip")}</span>
        </div>
        <span className="student-login-intro__opening" role="status">{t("Opening your dashboard…")}</span>
        <div
          className={`student-login-intro__progress${playing ? " is-playing" : ""}`}
          aria-hidden="true"
        />
      </footer>
    </main>
  );
}
