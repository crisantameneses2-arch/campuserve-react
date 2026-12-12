import { useEffect, useState } from "react";

import {
  DEFAULT_DAILY_DOCUMENT_REQUEST_LIMIT,
  MAX_DAILY_DOCUMENT_REQUEST_LIMIT,
  subscribeToDailyRequestCapacity,
  updateDailyDocumentRequestLimit,
  type DailyRequestCapacity as Capacity,
} from "../../services/dailyRequestCapacity";
import "./DailyRequestCapacity.css";

type Props = {
  canEdit?: boolean;
  actor?: { id: string; name: string };
};

export default function DailyRequestCapacity({ canEdit = false, actor }: Props) {
  const [capacity, setCapacity] = useState<Capacity | null>(null);
  const [limitDraft, setLimitDraft] = useState(String(DEFAULT_DAILY_DOCUMENT_REQUEST_LIMIT));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    return subscribeToDailyRequestCapacity(
      (value) => {
        setCapacity(value);
        setLimitDraft(String(value.limit));
      },
      (error) => {
        console.error("Could not load live document request capacity:", error);
        setMessage("Live request capacity is unavailable. Please try again.");
      },
    );
  }, []);

  const saveLimit = async () => {
    if (!actor) return;
    setSaving(true);
    setMessage("");
    try {
      await updateDailyDocumentRequestLimit(Number(limitDraft), {
        ...actor,
        isRegistrarHead: canEdit,
      });
      setMessage("Limit saved.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not update the daily limit.",
      );
    } finally {
      setSaving(false);
    }
  };

  const remaining = capacity
    ? Math.max(0, capacity.limit - capacity.used)
    : 0;

  return (
    <aside className="daily-request-capacity" aria-live="polite">
      <div className="daily-request-capacity__summary">
        <div>
          <span className="daily-request-capacity__eyebrow">
            REQUESTS TODAY
          </span>
          {capacity ? (
            <strong>
              {capacity.used} of {capacity.limit}
            </strong>
          ) : (
            <strong>Loading today&apos;s limit…</strong>
          )}
        </div>
        <div className="daily-request-capacity__remaining">
          <strong>{capacity ? remaining : "—"}</strong>
          <span>requests left</span>
        </div>
      </div>
      <div
        className="daily-request-capacity__track"
        role="progressbar"
        aria-label="Today's document request capacity"
        aria-valuemin={0}
        aria-valuemax={capacity?.limit ?? DEFAULT_DAILY_DOCUMENT_REQUEST_LIMIT}
        aria-valuenow={capacity?.used ?? 0}
      >
        <span
          style={{
            width: `${capacity ? Math.min(100, (capacity.used / capacity.limit) * 100) : 0}%`,
          }}
        />
      </div>
      {capacity && remaining === 0 && (
        <p className="daily-request-capacity__full">
          Daily limit reached. New requests open tomorrow.
        </p>
      )}
      {canEdit && actor && (
        <div className="daily-request-capacity__editor">
          <label>
            <span>Daily request limit</span>
            <input
              type="number"
              min={1}
              max={MAX_DAILY_DOCUMENT_REQUEST_LIMIT}
              step={1}
              value={limitDraft}
              onChange={(event) => setLimitDraft(event.target.value)}
              aria-label="Daily document request limit"
            />
          </label>
          <button type="button" onClick={saveLimit} disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      )}
      {message && (
        <p
          className="daily-request-capacity__message"
          role={
            message.includes("unavailable") || message.includes("Could not")
              ? "alert"
              : "status"
          }
        >
          {message}
        </p>
      )}
    </aside>
  );
}
