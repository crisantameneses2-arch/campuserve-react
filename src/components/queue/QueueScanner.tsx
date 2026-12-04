import { useEffect, useRef, useState } from "react";

import { useStudentTranslation } from "../../dashboards/StudentDashboard/studentLanguage";
import { officeFromQueueQr } from "../../services/queue";

/*
 * In-app scanner for the printed office QR code.
 *
 * Uses the `html5-qrcode` package (run `npm install` after pulling this).
 * The camera needs HTTPS, which Vercel gives you; on localhost it works too.
 */

type Props = {
  /** Called with the office and key from the QR code. */
  onScan: (office: string, key: string) => void;
  onClose: () => void;
};

const READER_ID = "campuserve-queue-reader";

type Scanner = {
  start: (
    camera: { facingMode: string },
    config: { fps: number; qrbox: { width: number; height: number } },
    onSuccess: (text: string) => void,
    onError: (message: string) => void
  ) => Promise<unknown>;
  stop: () => Promise<void>;
  clear: () => void;
  isScanning: boolean;
};

export default function QueueScanner({ onScan, onClose }: Props) {
  const { t } = useStudentTranslation();
  const [status, setStatus] = useState<"starting" | "scanning" | "error">("starting");
  const [message, setMessage] = useState("");
  const scannerRef = useRef<Scanner | null>(null);
  const handled = useRef(false);

  // Keep the latest callbacks without restarting the camera.
  const onScanRef = useRef(onScan);
  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    let cancelled = false;

    async function stopCamera() {
      const scanner = scannerRef.current;
      scannerRef.current = null;
      if (!scanner) return;
      try {
        if (scanner.isScanning) await scanner.stop();
        scanner.clear();
      } catch {
        // The camera may already be off.
      }
    }

    async function startCamera() {
      try {
        // Loaded only when the student opens the scanner.
        const { Html5Qrcode } = await import("html5-qrcode");
        if (cancelled) return;

        const scanner = new Html5Qrcode(READER_ID) as unknown as Scanner;
        scannerRef.current = scanner;

        await scanner.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 230, height: 230 } },
          (text) => {
            if (handled.current) return;

            const scanned = officeFromQueueQr(text);
            if (!scanned) {
              setMessage(t("That QR code isn't a CampuServe queue code. Scan the one posted at the office."));
              return;
            }

            handled.current = true;
            void stopCamera().then(() => onScanRef.current(scanned.office, scanned.key));
          },
          () => {
            // Called for every frame without a code; nothing to do.
          }
        );

        if (cancelled) {
          await stopCamera();
          return;
        }
        setStatus("scanning");
      } catch (error) {
        if (cancelled) return;
        console.warn("Could not start the QR scanner:", error);
        const text = String(error instanceof Error ? error.message : error);
        setStatus("error");
        setMessage(
          /permission|notallowed/i.test(text)
            ? t("Camera access was blocked. Allow the camera for this site, or scan the poster with your phone's camera app.")
            : t("We couldn't open your camera. Scan the poster with your phone's camera app instead.")
        );
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      void stopCamera();
    };
  }, [t]);

  return (
    <div className="squ-scanner">
      <div className="squ-scanner__head">
        <span className="squ-label">{t("SCAN THE OFFICE QR CODE")}</span>
        <button type="button" className="squ-btn squ-btn--ghost" onClick={onClose}>
          {t("Cancel")}
        </button>
      </div>

      <div className="squ-scanner__view">
        <div id={READER_ID} />
        {status === "starting" && (
          <p className="squ-scanner__overlay">{t("Opening camera…")}</p>
        )}
      </div>

      {message ? (
        <p className={status === "error" ? "squ-scanner__error" : "squ-scanner__hint"} role="status">
          {message}
        </p>
      ) : (
        <p className="squ-scanner__hint">
          {t("Point your camera at the QR code posted at the Registrar's Office.")}
        </p>
      )}
    </div>
  );
}
