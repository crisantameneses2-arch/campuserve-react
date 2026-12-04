import { useEffect, useState } from "react";

import {
  ACTIVE_QUEUE_STATUSES,
  DEFAULT_SERVICE_MINUTES,
  type QueueOffice,
} from "../constants/queue";
import {
  subscribeToMyQueueTicket,
  subscribeToQueueOffice,
  type QueueOfficeState,
  type QueueTicket,
} from "../services/queue";

export type QueueView = {
  loading: boolean;
  error: string;
  office: QueueOfficeState | null;
  /** Today's ticket, in any status (WAITING, CALLED, SKIPPED, DONE…). */
  ticket: QueueTicket | null;
  /** True while the student holds a place in line. */
  inLine: boolean;
  /** People in line before the student; null when not waiting. */
  ahead: number | null;
  /** Rough minutes until the student's turn; null when not waiting. */
  waitMinutes: number | null;
};

/** The student's live place in one office's line. */
export function useQueue(office: QueueOffice, studentId: string): QueueView {
  const [officeState, setOfficeState] = useState<QueueOfficeState | null>(null);
  const [ticket, setTicket] = useState<QueueTicket | null>(null);
  const [officeLoaded, setOfficeLoaded] = useState(false);
  const [ticketLoaded, setTicketLoaded] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setOfficeLoaded(false);
    return subscribeToQueueOffice(
      office,
      (state) => {
        setOfficeState(state);
        setOfficeLoaded(true);
      },
      (err) => {
        console.warn("Could not load the office queue:", err);
        setError("We couldn't load the line right now.");
        setOfficeLoaded(true);
      }
    );
  }, [office]);

  useEffect(() => {
    if (!studentId) {
      setTicket(null);
      setTicketLoaded(true);
      return;
    }

    setTicketLoaded(false);
    return subscribeToMyQueueTicket(
      office,
      studentId,
      (next) => {
        setTicket(next);
        setTicketLoaded(true);
      },
      (err) => {
        console.warn("Could not load your queue ticket:", err);
        setTicket(null);
        setTicketLoaded(true);
      }
    );
  }, [office, studentId]);

  const inLine = Boolean(ticket && ACTIVE_QUEUE_STATUSES.includes(ticket.status));

  let ahead: number | null = null;
  if (ticket?.status === "WAITING" && officeState) {
    const index = officeState.waiting.indexOf(ticket.queue_number);
    ahead = index >= 0 ? index : null;
  }

  const minutesEach = officeState?.avg_service_minutes || DEFAULT_SERVICE_MINUTES;
  // The person at the window counts too.
  const waitMinutes =
    ahead === null ? null : (ahead + (officeState?.now_serving ? 1 : 0)) * minutesEach;

  return {
    loading: !officeLoaded || !ticketLoaded,
    error,
    office: officeState,
    ticket,
    inLine,
    ahead,
    waitMinutes,
  };
}
