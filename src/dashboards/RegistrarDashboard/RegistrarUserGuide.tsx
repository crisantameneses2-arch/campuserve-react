import type { GuideStep } from "../../components/guide/guideSteps";
import "../../components/guide/StudentGuide.css";

export type RegistrarGuideTopic = {
  key: string;
  title: string;
  hint: string;
  icon: string;
  page: string;
  steps: GuideStep[];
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
      { target: '[data-tour="registrar-nav-requests"]', nav: true, title: "Document Requests", text: "Open a request to review the student's details, requested documents, purpose, and any group members before deciding." },
      { target: '[data-tour="registrar-nav-queue"]', nav: true, title: "Queue & Release", text: "Manage the office queue and verify a student's claim information before releasing completed documents." },
      { target: '[data-tour="registrar-nav-schedule"]', nav: true, title: "Claiming Schedule", text: "Weekdays begin with 100 daily slots. The Head Registrar can adjust a date; staff can add slots to a particular window." },
    ],
  },
  {
    key: "requests",
    title: "Review and approve a request",
    hint: "Check details, set any missing price, then decide.",
    icon: "▤",
    page: "requests",
    steps: [
      { target: '[data-tour="registrar-request-list"]', title: "Find a request", text: "Use the status filter and search to find incoming requests. Select a row to open its full details." },
      { target: '[data-tour="registrar-request-details"]', title: "Review the details", text: "Confirm the student, purpose, document list, and group members when it is a group request." },
      { target: '[data-tour="registrar-request-details"]', title: "Approve or decline", text: "After selecting a request, use the actions in this panel. For an Other document without a listed fee, enter its price in the approval window. Approval sends the request to the Cashier for payment." },
    ],
  },
  {
    key: "schedule",
    title: "Set claiming capacity",
    hint: "Understand the daily base and window slots.",
    icon: "▦",
    page: "schedule",
    steps: [
      { target: '[data-tour="registrar-schedule-calendar"]', title: "Choose a weekday", text: "Pick today or a future weekday. The system prepares the default capacity automatically, so it does not need to be published each day." },
      { target: '[data-tour="registrar-schedule-capacity"]', title: "Adjust the daily base", text: "Only the Head Registrar can change the selected date's base. The 100 daily slots are split between AM and PM." },
      { target: '[data-tour="registrar-schedule-list"]', title: "Read the schedule list", text: "Upcoming dates are grouped first. Past dates are separated at the bottom and faded. Added window slots are shown alongside availability." },
    ],
  },
  {
    key: "queue",
    title: "Call students and release documents",
    hint: "Use the office queue and verify pickup.",
    icon: "☷",
    page: "queue-release",
    steps: [
      { target: '[data-tour="registrar-queue-panel"]', title: "Manage the queue", text: "Call the next student in order and follow the office queue status to keep the line moving." },
      { target: '[data-tour="registrar-claim-verification"]', title: "Verify before release", text: "Enter the student's claim code, verify the identity, then confirm the document release." },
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

export default function RegistrarUserGuide({ onStart }: { onStart: (topic: RegistrarGuideTopic) => void }) {
  const [tour, ...topics] = REGISTRAR_GUIDE_TOPICS;
  return (
    <div className="ugx registrar-guide-page">
      <section className="ugx-hero">
        <div className="ugx-hero__copy">
          <span className="ugx-eyebrow">REGISTRAR USER GUIDE</span>
          <h2>What do you need to do?</h2>
          <p>Choose a task and the guide will walk you through the real controls on your dashboard, one step at a time.</p>
        </div>
        <button type="button" className="ugx-tour" onClick={() => onStart(tour)}>
          <span className="ugx-tour__icon" aria-hidden="true">{tour.icon}</span>
          <span><strong>{tour.title}</strong><small>{tour.hint}</small></span>
          <span className="ugx-arrow" aria-hidden="true">→</span>
        </button>
      </section>
      <h3 className="ugx-heading">How do I…</h3>
      <div className="ugx-grid">
        {topics.map((topic) => (
          <button key={topic.key} type="button" className="ugx-topic" onClick={() => onStart(topic)}>
            <span className="ugx-topic__icon" aria-hidden="true">{topic.icon}</span>
            <span className="ugx-topic__copy"><strong>{topic.title}</strong><small>{topic.hint}</small></span>
            <span className="ugx-topic__go">Show me</span>
          </button>
        ))}
      </div>
    </div>
  );
}
