import type { ReactNode } from "react";
import type { GuideStep } from "../../components/guide/guideSteps";
import "../../components/guide/StudentGuide.css";

export type RegistrarGuidePage =
  | "overview"
  | "requests"
  | "queue-release"
  | "catalog"
  | "history"
  | "notifications"
  | "messages"
  | "profile"
  | "settings"
  | "guide";

export type RegistrarGuideStep = Omit<GuideStep, "page"> & {
  page?: RegistrarGuidePage;
};

export type RegistrarGuideTopic = {
  key: string;
  title: string;
  hint: string;
  icon: string;
  page: string;
  steps: RegistrarGuideStep[];
};

export const REGISTRAR_GUIDE_TOPICS: RegistrarGuideTopic[] = [
  {
    key: "tour",
    title: "Take the dashboard tour",
    hint: "A guided look at your main tools.",
    icon: "✦",
    page: "overview",
    steps: [
      { target: '[data-tour="registrar-overview"]', title: "Your work at a glance", text: "The overview brings together request activity and the tools you use most. Use the menu to move between registrar tasks." },
      { target: '[data-tour="registrar-nav-requests"]', nav: true, title: "Document Requests", text: "Track requests sent directly to the Cashier. No Registrar approval or decline step is needed." },
      { target: '[data-tour="registrar-nav-queue"]', nav: true, title: "Queue & Release", text: "Paid requests enter the queue automatically. Confirm pickup only when the student collects the document." },
      { target: '[data-tour="registrar-claiming-slots"]', title: "Pickup availability", text: "See today's remaining slots and the next available pickup dates on the Queue & Release page." },
    ],
  },
  {
    key: "requests",
    title: "Track a document request",
    hint: "Follow its automatic progress from payment to pickup.",
    icon: "▤",
    page: "requests",
    steps: [
      { target: '[data-tour="registrar-request-list"]', title: "Find a request", text: "Search and filter requests by payment, queue, and release status. New requests are already sent to the Cashier." },
      { target: '[data-tour="registrar-request-details"]', title: "Follow progress", text: "Review the student, requested documents, payment confirmation, and automatically assigned claiming date. No approval or decline action is required." },
      { target: '[data-tour="registrar-request-details"]', title: "No repeated status clicks", text: "The request moves into the queue after payment. Staff do not need to click Processing or Ready for Release." },
    ],
  },
  {
    key: "schedule",
    title: "View pickup availability",
    hint: "Check the slots shown with the release queue.",
    icon: "▦",
    page: "queue-release",
    steps: [
      { target: '[data-tour="registrar-claiming-slots"]', title: "Read pickup availability", text: "Today's remaining slots and the next available dates appear below the release queue." },
    ],
  },
  {
    key: "queue",
    title: "Confirm a student pickup",
    hint: "Mark a document released only at handoff.",
    icon: "☷",
    page: "queue-release",
    steps: [
      { target: '[data-tour="registrar-nav-queue"]', nav: true, title: "Open the paid queue", text: "Search for the student whose document is being claimed. The request is already in the queue after payment." },
      { target: '[data-tour="registrar-claiming-slots"]', title: "Confirm the handoff", text: "Select the request and confirm pickup only after verifying the student and handing over the document. No barcode or claim code is required." },
    ],
  },
  {
    key: "notifications",
    title: "Follow request notifications",
    hint: "Open an alert and jump to the request.",
    icon: "♧",
    page: "notifications",
    steps: [
      { target: '[data-tour="registrar-notification-list"]', title: "Choose an update", text: "Notifications show whether a request is new or has changed, with its received time. Select one to see its full details." },
      { target: '[data-tour="registrar-notification-detail"]', title: "Open the related request", text: "Review the request summary, then use Go to Document Requests to continue working on it." },
    ],
  },
  {
    key: "messages",
    title: "Chat with students and registrar staff",
    hint: "Answer student questions or reach the registrar team.",
    icon: "☏",
    page: "messages",
    steps: [
      { target: '[data-tour="registrar-messages"]', title: "Registrar messages", text: "Reply to student questions about document requests and pickup, or use Registrar Team Chat to reach coworkers and the Head Registrar." },
    ],
  },
];

/** Illustration shown on each topic card (the dashboard's service art). */
export type RegistrarGuideArt = "documents" | "queue" | "schedule" | "reports";

const TOPIC_ART: Record<string, RegistrarGuideArt> = {
  requests: "documents",
  schedule: "schedule",
  queue: "queue",
  notifications: "reports",
  messages: "documents",
};

export default function RegistrarUserGuide({
  onStart,
  renderArt,
}: {
  onStart: (topic: RegistrarGuideTopic) => void;
  renderArt?: (art: RegistrarGuideArt) => ReactNode;
}) {
  const [tour, ...topics] = REGISTRAR_GUIDE_TOPICS;
  return (
    <div className="rgx-guide">
      <section className="rgx-hero rgx-hero--small">
        <div className="rgx-hero__deco" aria-hidden="true"><i /><i /><i /></div>
        <div className="rgx-hero__copy">
          <span className="rgx-eyebrow">REGISTRAR USER GUIDE</span>
          <h1 className="rgx-hero__title">What do you need to do?</h1>
          <p>Choose a task and the guide will walk you through the real controls on your dashboard, one step at a time.</p>
          <button type="button" className="rgx-btn rgx-btn--light" onClick={() => onStart(tour)}>
            <span aria-hidden="true">{tour.icon}</span>
            <span>{tour.title}</span>
            <span className="rgx-go" aria-hidden="true">→</span>
          </button>
          <small className="rgx-hero__hint">{tour.hint}</small>
        </div>
      </section>
      <h2 className="rgx-section-title">How do I…</h2>
      <div className="rgx-guide__grid">
        {topics.map((topic) => (
          <button key={topic.key} type="button" className="rgx-card rgx-card--lift rgx-guide__topic" onClick={() => onStart(topic)}>
            {renderArt ? renderArt(TOPIC_ART[topic.key] || "documents") : <span className="rgx-guide__icon" aria-hidden="true">{topic.icon}</span>}
            <strong>{topic.title}</strong>
            <span className="rgx-muted">{topic.hint}</span>
            <span className="rgx-go">Show me <span aria-hidden="true">→</span></span>
          </button>
        ))}
      </div>
    </div>
  );
}
