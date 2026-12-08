import { studentText, studentLocale, useStudentTranslation, type StudentLanguage } from "../../dashboards/StudentDashboard/studentLanguage";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import {
  OFFICES,
  OFFICE_LABEL,
  conversationIdFor,
  loadMessageImage,
  lookupStudent,
  markConversationRead,
  prepareChatImage,
  sendMessage,
  subscribeToConversationMessages,
  subscribeToOfficeConversations,
  subscribeToStudentConversations,
  type ChatMessage,
  type Conversation,
  type Office,
} from "../../services/messages";
import { announceNewMessage } from "../../services/messageEvents";
import { millis, toDate } from "../../utils/format";
import GroupInviteChat, {
  GROUP_THREAD_KEY,
  useGroupInvites,
} from "./GroupInviteChat";

import "./Messaging.css";

/*
 * One messaging screen used by both sides:
 *
 *   <MessagesPanel mode="student" studentId=… studentName=… />
 *     Students see one thread per office (Registrar Office, General Office)
 *     and can start a conversation with either of them.
 *
 *   <MessagesPanel mode="staff" office="registrar" staffName=… />
 *     Staff see every student conversation for their office, can search
 *     it, and can start a new conversation by Student ID.
 *
 * All styles are scoped under `.msx`, so the panel looks the same in
 * every dashboard without affecting anything around it.
 */

type MessagesPanelProps =
  | {
      mode: "student";
      studentId: string;
      studentName: string;
      /** Opens a group request the student started. */
      onContinueDraft?: (requestId: string) => void;
      /** Open the Group Requests conversation first. */
      openGroupInvites?: boolean;
      /** Open this office's conversation first (e.g. from a notification). */
      openOffice?: Office | null;
    }
  | {
      mode: "staff";
      office: Office;
      staffName: string;
    };

type Thread = {
  key: string;
  conversationId: string;
  studentId: string;
  studentName: string;
  office: Office;
  title: string;
  subtitle: string;
  preview: string;
  lastAt?: unknown;
  unread: number;
};

const REGISTRAR_TEAM_THREAD_ID = "__registrar_staff_team__";

export default function MessagesPanel(props: MessagesPanelProps) {
  const { language, t } = useStudentTranslation();
  const isStudent = props.mode === "student";
  const side: "student" | "staff" = props.mode;

  const studentId = props.mode === "student" ? props.studentId : "";
  const studentName = props.mode === "student" ? props.studentName : "";
  const office = props.mode === "staff" ? props.office : null;
  const senderName =
    props.mode === "student" ? props.studentName : props.staffName;

  /* ---------------- conversations ---------------- */

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");

  useEffect(() => {
    setListLoading(true);
    setListError("");

    const handleRows = (rows: Conversation[]) => {
      setConversations(rows);
      setListLoading(false);
    };

    const handleError = (error: Error) => {
      console.warn("Could not load conversations:", error);
      setListError(
        "Messages could not be loaded. Please check your connection and try again."
      );
      setListLoading(false);
    };

    if (isStudent) {
      if (!studentId) {
        setConversations([]);
        setListLoading(false);
        return;
      }

      return subscribeToStudentConversations(
        studentId,
        handleRows,
        handleError
      );
    }

    if (!office) return;

    return subscribeToOfficeConversations(office, handleRows, handleError);
  }, [isStudent, studentId, office]);

  /* Staff can open a conversation with a student who has not written yet. */
  const [draftThread, setDraftThread] = useState<Thread | null>(() =>
    !isStudent && office === "registrar"
      ? {
          key: REGISTRAR_TEAM_THREAD_ID,
          conversationId: REGISTRAR_TEAM_THREAD_ID,
          studentId: REGISTRAR_TEAM_THREAD_ID,
          studentName: "Registrar Team",
          office: "registrar",
          title: "Registrar Team Chat",
          subtitle: "All registrar staff · including the Head Registrar",
          preview: "Private team conversation",
          unread: 0,
        }
      : null
  );

  const threads: Thread[] = useMemo(() => {
    if (isStudent) {
      // Always show every office, even before the first message.
      return OFFICES.map((item) => {
        const conversation = conversations.find(
          (row) => row.office === item
        );

        return {
          key: item,
          conversationId: conversationIdFor(studentId, item),
          studentId,
          studentName,
          office: item,
          title: OFFICE_LABEL[item],
          subtitle: t(OFFICE_HINT[item]),
          preview: conversation
            ? `${conversation.lastSenderRole === "student" ? t("You: ") : ""}${conversation.lastMessage}`
            : "",
          lastAt: conversation?.lastAt,
          unread: conversation?.studentUnread ?? 0,
        };
      }).sort((a, b) => {
        // Offices with recent messages first, then the default order.
        if (a.lastAt && b.lastAt) return millis(b.lastAt) - millis(a.lastAt);
        if (a.lastAt) return -1;
        if (b.lastAt) return 1;
        return 0;
      });
    }

    const rows: Thread[] = conversations.map((conversation) => ({
      key: conversation.id,
      conversationId: conversation.id,
      studentId: conversation.studentId,
      studentName: conversation.studentName,
      office: conversation.office,
      title: conversation.id === REGISTRAR_TEAM_THREAD_ID ? "Registrar Team Chat" : conversation.studentName || conversation.studentId,
      subtitle: conversation.id === REGISTRAR_TEAM_THREAD_ID ? "All registrar staff · including the Head Registrar" : conversation.studentId,
      preview: conversation.id === REGISTRAR_TEAM_THREAD_ID
        ? `${conversation.lastSenderName || "Registrar staff"}: ${conversation.lastMessage}`
        : `${conversation.lastSenderRole === "staff" ? "You: " : ""}${conversation.lastMessage}`,
      lastAt: conversation.lastAt,
      unread: conversation.staffUnread,
    }));

    if (
      draftThread &&
      !rows.some((row) => row.conversationId === draftThread.conversationId)
    ) {
      rows.unshift(draftThread);
    }

    return rows;
  }, [isStudent, conversations, studentId, studentName, draftThread, t]);

  /* ---------------- selection ---------------- */

  const [selectedKey, setSelectedKey] = useState<string | null>(
    props.mode === "student" && props.openGroupInvites
      ? GROUP_THREAD_KEY
      : props.mode === "student" && props.openOffice
        ? props.openOffice
        : null
  );

  /* Group request invitations: a conversation of their own (students only). */
  const group = useGroupInvites(studentId);
  const groupOpen = isStudent && selectedKey === GROUP_THREAD_KEY;
  const [search, setSearch] = useState("");

  const visibleThreads = useMemo(() => {
    const term = search.trim().toLowerCase();

    if (!term) return threads;

    return threads.filter((thread) =>
      `${thread.title} ${thread.subtitle} ${thread.preview}`
        .toLowerCase()
        .includes(term)
    );
  }, [threads, search]);

  const selected =
    threads.find((thread) => thread.key === selectedKey) ?? null;

  /* ---------------- messages of the open thread ---------------- */

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // Which conversation `messages` belongs to (it lags behind for a moment
  // after switching threads, until the new thread's messages arrive).
  const [messagesFor, setMessagesFor] = useState<string | null>(null);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const selectedConversationId = selected?.conversationId ?? null;

  useEffect(() => {
    if (!selectedConversationId) {
      setMessages([]);
      return;
    }

    setMessagesLoading(true);

    return subscribeToConversationMessages(
      selectedConversationId,
      (rows) => {
        setMessages(rows);
        setMessagesFor(selectedConversationId);
        setMessagesLoading(false);
      },
      (error) => {
        console.warn("Could not load messages:", error);
        setMessagesLoading(false);
      }
    );
  }, [selectedConversationId]);

  // Mark as read while the thread is open.
  const selectedUnread = selected?.unread ?? 0;

  useEffect(() => {
    if (selectedConversationId && selectedUnread > 0) {
      void markConversationRead(selectedConversationId, side);
    }
  }, [selectedConversationId, selectedUnread, side]);

  /* Messenger-style arrivals: only messages that come in (or are sent)
     while a thread is open pop in. Opening a thread shows its history
     as it is, without animating every old message. */
  const seenRef = useRef<{ conversation: string | null; ids: Set<string>; fresh: Set<string> }>({
    conversation: null,
    ids: new Set(),
    fresh: new Set(),
  });
  const seen = seenRef.current;

  if (messagesFor && seen.conversation !== messagesFor) {
    seen.conversation = messagesFor;
    seen.ids = new Set(messages.map((message) => message.id));
    seen.fresh = new Set();
  } else if (messagesFor) {
    for (const message of messages) {
      if (!seen.ids.has(message.id)) {
        seen.ids.add(message.id);
        seen.fresh.add(message.id);
      }
    }
  }

  // Keep the newest message in view: jump when a thread opens, glide
  // when a new message arrives in the open thread.
  const threadEndRef = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef<string | null>(null);

  useEffect(() => {
    const sameThread = scrolledFor.current === selectedConversationId;
    scrolledFor.current = selectedConversationId;
    threadEndRef.current?.scrollIntoView({
      block: "end",
      behavior: sameThread ? "smooth" : "auto",
    });
  }, [messages.length, selectedConversationId]);

  /* ---------------- composer ---------------- */

  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");

  /* Photo waiting to be sent (already shrunk). */
  const [pendingImage, setPendingImage] = useState<{
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);
  const [preparingImage, setPreparingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [viewerSrc, setViewerSrc] = useState<string | null>(null);

  async function handlePickImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setPreparingImage(true);
    setSendError("");

    try {
      setPendingImage(await prepareChatImage(file));
    } catch (error) {
      setSendError(
        error instanceof Error ? error.message : "This photo could not be added."
      );
    } finally {
      setPreparingImage(false);
    }
  }

  // A photo picked for one conversation shouldn't follow you to another.
  useEffect(() => {
    setPendingImage(null);
  }, [selectedConversationId]);

  async function handleSend(event?: FormEvent) {
    event?.preventDefault();

    if (!selected || sending) return;

    const message = text.trim();

    if (!message && !pendingImage) return;

    setSending(true);
    setSendError("");

    try {
      await sendMessage({
        studentId: selected.studentId,
        // Staff also save the name, so a conversation they start
        // shows the student's name instead of only the ID.
        studentName: isStudent
          ? studentName
          : selected.studentName || undefined,
        office: selected.office,
        senderRole: side,
        senderName,
        text: message,
        image: pendingImage,
      });

      setText("");
      setPendingImage(null);

      // The notification is a bonus; a failure here must not
      // look like the message failed.
      announceNewMessage({
        side,
        studentId: selected.studentId,
        studentName: selected.studentName,
        office: selected.office,
        senderName,
      }).catch((error) =>
        console.warn("Could not send message notification:", error)
      );
    } catch (error) {
      console.error("Could not send message:", error);
      setSendError(
        error instanceof Error && error.message
          ? error.message
          : "Your message could not be sent. Please try again."
      );
    } finally {
      setSending(false);
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends; Shift + Enter adds a new line.
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void handleSend();
    }
  }

  /* ---------------- staff: start a new conversation ---------------- */

  const [newOpen, setNewOpen] = useState(false);
  const [newStudentId, setNewStudentId] = useState("");
  const [newError, setNewError] = useState("");
  const [newLoading, setNewLoading] = useState(false);

  async function handleStartConversation(event: FormEvent) {
    event.preventDefault();

    if (!office) return;

    const id = newStudentId.trim();

    if (!id) {
      setNewError("Please enter a Student ID.");
      return;
    }

    setNewLoading(true);
    setNewError("");

    try {
      const student = await lookupStudent(id);

      if (!student) {
        setNewError("No student found with that ID.");
        return;
      }

      const conversationId = conversationIdFor(student.studentId, office);

      const existing = threads.find(
        (thread) => thread.conversationId === conversationId
      );

      if (existing) {
        setSelectedKey(existing.key);
      } else {
        setDraftThread({
          key: conversationId,
          conversationId,
          studentId: student.studentId,
          studentName: student.name,
          office,
          title: student.name,
          subtitle: student.studentId,
          preview: "",
          unread: 0,
        });
        setSelectedKey(conversationId);
      }

      setNewOpen(false);
      setNewStudentId("");
    } catch (error) {
      console.error("Could not look up student:", error);
      setNewError("Could not search for this student. Please try again.");
    } finally {
      setNewLoading(false);
    }
  }

  /* ---------------- render ---------------- */

  const panelTitle = isStudent
    ? t("Messages")
    : `${OFFICE_LABEL[office ?? "registrar"]} inbox`;

  return (
    <section
      className={`msx ${selected || groupOpen ? "msx--thread-open" : ""}`}
      aria-label={panelTitle}
    >
      {/* ===== Conversation list ===== */}

      <div className="msx-list">
        <div className="msx-list__head">
          <div>
            <span className="msx-eyebrow">
              {isStudent ? t("CONTACT AN OFFICE") : "STUDENT & TEAM MESSAGES"}
            </span>
            <h2>{panelTitle}</h2>
          </div>

          {!isStudent && (
            <button
              type="button"
              className="msx-btn msx-btn--soft"
              onClick={() => {
                setNewOpen(!newOpen);
                setNewError("");
              }}
              aria-expanded={newOpen}
            >
              {newOpen ? t("Cancel") : "+ New"}
            </button>
          )}
        </div>

        {!isStudent && newOpen && (
          <form className="msx-new" onSubmit={handleStartConversation}>
            <label htmlFor="msx-new-student">{t("Message a student")}</label>

            <div className="msx-new__row">
              <input
                id="msx-new-student"
                className="msx-input"
                value={newStudentId}
                onChange={(event) => {
                  setNewStudentId(event.target.value);
                  setNewError("");
                }}
                placeholder={t("Student ID")}
                disabled={newLoading}
                autoFocus
              />

              <button
                type="submit"
                className="msx-btn msx-btn--primary"
                disabled={newLoading || !newStudentId.trim()}
              >
                {newLoading ? t("Finding…") : t("Open")}
              </button>
            </div>

            {newError && <p className="msx-error">{newError}</p>}
          </form>
        )}

        {!isStudent && (
          <input
            className="msx-input msx-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("Search by name or Student ID")}
            aria-label={t("Search conversations")}
          />
        )}

        <div className="msx-threads" role="list">
          {isStudent && (
            <button
              type="button"
              role="listitem"
              className={`msx-thread ${groupOpen ? "is-active" : ""} ${group.pendingCount > 0 ? "is-unread" : ""}`}
              onClick={() => {
                setSelectedKey(GROUP_THREAD_KEY);
                setSendError("");
              }}
            >
              <span className="msx-avatar msx-avatar--group" aria-hidden="true">
                <GroupIcon />
              </span>

              <span className="msx-thread__body">
                <span className="msx-thread__top">
                  <strong>{t("Group Requests")}</strong>
                  {group.latest && (
                    <small>{formatShortTime(group.latest.at, language)}</small>
                  )}
                </span>

                <span className="msx-thread__preview">
                  {group.latest?.text || t("Invitations from classmates")}
                </span>
              </span>

              {group.pendingCount > 0 && (
                <span
                  className="msx-count"
                  aria-label={t("{count} pending invitations", { count: group.pendingCount })}
                >
                  {group.pendingCount > 9 ? "9+" : group.pendingCount}
                </span>
              )}
            </button>
          )}

          {listLoading ? (
            <p className="msx-muted msx-pad">{t("Loading conversations…")}</p>
          ) : listError ? (
            <p className="msx-error msx-pad">{listError}</p>
          ) : visibleThreads.length === 0 ? (
            <div className="msx-empty-list">
              <strong>
                {search ? t("No matching conversations") : t("No messages yet")}
              </strong>
              <p>
                {search
                  ? t("Try another name or Student ID.")
                  : t("When students message this office, their conversations will appear here.")}
              </p>
            </div>
          ) : (
            visibleThreads.map((thread) => (
              <button
                key={thread.key}
                type="button"
                role="listitem"
                className={`msx-thread ${selected?.key === thread.key ? "is-active" : ""} ${thread.unread > 0 ? "is-unread" : ""}`}
                onClick={() => {
                  setSelectedKey(thread.key);
                  setSendError("");
                }}
              >
                <span className="msx-avatar" aria-hidden="true">
                  {isStudent ? (
                    <OfficeIcon office={thread.office} />
                  ) : (
                    getInitials(thread.title)
                  )}
                </span>

                <span className="msx-thread__body">
                  <span className="msx-thread__top">
                    <strong>{isStudent ? t(thread.title) : thread.title}</strong>
                    {thread.lastAt !== undefined && (
                      <small>{formatShortTime(thread.lastAt, language)}</small>
                    )}
                  </span>

                  <span className="msx-thread__preview">
                    {thread.preview || thread.subtitle}
                  </span>
                </span>

                {thread.unread > 0 && (
                  <span
                    className="msx-count"
                    aria-label={t("{count} unread", { count: thread.unread })}
                  >
                    {thread.unread > 9 ? "9+" : thread.unread}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>

      {/* ===== Open thread ===== */}

      <div className="msx-chat">
        {groupOpen ? (
          <>
            <header className="msx-chat__head">
              <button
                type="button"
                className="msx-btn msx-btn--ghost msx-back"
                onClick={() => setSelectedKey(null)}
                aria-label={t("Back to conversations")}
              >
                ←
              </button>

              <span className="msx-avatar msx-avatar--group" aria-hidden="true">
                <GroupIcon />
              </span>

              <div>
                <strong>{t("Group Requests")}</strong>
                <small>{t("Invitations from classmates")}</small>
              </div>
            </header>

            <GroupInviteChat
              studentId={studentId}
              studentName={studentName}
              data={group}
              onContinueDraft={
                props.mode === "student" ? props.onContinueDraft : undefined
              }
            />
          </>
        ) : !selected ? (
          <div className="msx-placeholder">
            <span className="msx-placeholder__icon" aria-hidden="true">
              <ChatIcon />
            </span>
            <strong>
              {isStudent ? t("Choose an office") : t("Choose a conversation")}
            </strong>
            <p>
              {isStudent
                ? t("Pick the office you want to talk to. Questions about documents go to the Registrar; item reservations go to the General Office.")
                : t("Select a student on the left to read and reply.")}
            </p>
          </div>
        ) : (
          <>
            <header className="msx-chat__head">
              <button
                type="button"
                className="msx-btn msx-btn--ghost msx-back"
                onClick={() => setSelectedKey(null)}
                aria-label={t("Back to conversations")}
              >
                ←
              </button>

              <span className="msx-avatar" aria-hidden="true">
                {isStudent ? (
                  <OfficeIcon office={selected.office} />
                ) : (
                  getInitials(selected.title)
                )}
              </span>

              <div>
                <strong>{isStudent ? t(selected.title) : selected.title}</strong>
                <small>{selected.subtitle}</small>
              </div>
            </header>

            <div className="msx-messages" aria-live="polite">
              {messagesLoading && messages.length === 0 ? (
                <p className="msx-muted msx-center">{t("Loading messages…")}</p>
              ) : messages.length === 0 ? (
                <div className="msx-start">
                  <strong>{t("Start the conversation")}</strong>
                  <p>
                    {isStudent
                      ? t("Send your question to the {office}. Staff will reply here, and you'll get a notification.", { office: t(selected.title) })
                      : t("Send a message to {person}. They'll be notified on their dashboard.", { person: selected.title })}
                  </p>
                </div>
              ) : (
                messages.map((message, index) => {
                  const mine = isStudent
                    ? message.senderRole === "student"
                    : message.senderRole === "staff" && message.senderName === senderName;
                  const fresh = seen.fresh.has(message.id);
                  const previous = messages[index - 1];
                  const showDay =
                    !previous ||
                    dayKey(previous.createdAt) !== dayKey(message.createdAt);

                  return (
                    <div key={message.id} className="msx-msg-wrap">
                      {showDay && (
                        <div className="msx-day">
                          <span>{formatDay(message.createdAt, language)}</span>
                        </div>
                      )}

                      <div className={`msx-msg${mine ? " is-mine" : ""}${fresh ? " is-new" : ""}`}>
                        {!mine && (
                          <span className="msx-msg__name">
                            {message.senderName}
                          </span>
                        )}

                        {message.image && (
                          <ChatPhoto
                            image={message.image}
                            onOpen={setViewerSrc}
                          />
                        )}

                        {message.text && <p>{message.text}</p>}

                        {message.related && (
                          <span className="msx-msg__ref">
                            {t("About")}{" "} {message.related.label || message.related.id}
                          </span>
                        )}

                        <time>{formatTime(message.createdAt, language)}</time>
                      </div>
                    </div>
                  );
                })
              )}

              <div ref={threadEndRef} />
            </div>

            <form className="msx-composer" onSubmit={handleSend}>
              {sendError && <p className="msx-error">{t(sendError)}</p>}

              {(pendingImage || preparingImage) && (
                <div className="msx-attach-preview">
                  {pendingImage ? (
                    <img src={pendingImage.dataUrl} alt={t("Photo to send")} />
                  ) : (
                    <span className="msx-attach-preview__busy" aria-hidden="true" />
                  )}
                  <span className="msx-attach-preview__label">
                    {preparingImage ? t("Preparing photo…") : t("Photo ready to send")}
                  </span>
                  {pendingImage && (
                    <button
                      type="button"
                      className="msx-attach-preview__remove"
                      onClick={() => setPendingImage(null)}
                      aria-label={t("Remove photo")}
                      disabled={sending}
                    >
                      ×
                    </button>
                  )}
                </div>
              )}

              <div className="msx-composer__row">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="msx-visually-hidden"
                  tabIndex={-1}
                  onChange={handlePickImage}
                  aria-hidden="true"
                />

                <button
                  type="button"
                  className="msx-attach"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={sending || preparingImage}
                  aria-label={t("Add a photo")}
                  title={t("Add a photo")}
                >
                  <PhotoIcon />
                </button>

                <label className="msx-visually-hidden" htmlFor="msx-text">
                  {t("Message")}
                </label>

                <textarea
                  id="msx-text"
                  className="msx-input msx-textarea"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder={t("Type your message…")}
                  rows={1}
                  maxLength={2000}
                  disabled={sending}
                />

                <button
                  type="submit"
                  className={`msx-send${sending ? " is-sending" : ""}`}
                  disabled={
                    sending || preparingImage || (!text.trim() && !pendingImage)
                  }
                  aria-label={sending ? t("Sending…") : t("Send")}
                  title={t("Send")}
                >
                  <SendIcon />
                </button>
              </div>

              <small className="msx-hint">
                {t("Press Enter to send · Shift + Enter for a new line")}
              </small>
            </form>
          </>
        )}
      </div>

      {viewerSrc && (
        <div
          className="msx-viewer"
          role="dialog"
          aria-modal="true"
          aria-label={t("Photo")}
          onClick={() => setViewerSrc(null)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setViewerSrc(null);
          }}
        >
          <img src={viewerSrc} alt={t("Shared photo")} />
          <button
            type="button"
            className="msx-viewer__close"
            onClick={() => setViewerSrc(null)}
            aria-label={t("Close photo")}
            autoFocus
          >
            ×
          </button>
        </div>
      )}
    </section>
  );
}

/* ---------------- photos ---------------- */

function ChatPhoto({
  image,
  onOpen,
}: {
  image: { id: string; width: number; height: number };
  onOpen: (src: string) => void;
}) {
  const { t } = useStudentTranslation();
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;

    loadMessageImage(image.id)
      .then((value) => {
        if (!live) return;
        if (value) setSrc(value);
        else setFailed(true);
      })
      .catch(() => live && setFailed(true));

    return () => {
      live = false;
    };
  }, [image.id]);

  const ratio =
    image.width > 0 && image.height > 0
      ? `${image.width} / ${image.height}`
      : "4 / 3";

  if (failed) {
    return <span className="msx-photo msx-photo--failed">{t("Photo unavailable")}</span>;
  }

  return (
    <button
      type="button"
      className="msx-photo"
      style={{ aspectRatio: ratio }}
      onClick={() => src && onOpen(src)}
      disabled={!src}
      aria-label={t("Open photo")}
    >
      {src ? <img src={src} alt={t("Shared photo")} loading="lazy" /> : <span className="msx-photo__loading" />}
    </button>
  );
}

function SendIcon() {
  return (
    <svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true">
      <path
        d="M4.4 4.6 20.2 11a1.1 1.1 0 0 1 0 2L4.4 19.4a1 1 0 0 1-1.4-1.2L5.6 12 3 5.8a1 1 0 0 1 1.4-1.2z"
        fill="currentColor"
      />
      <path d="M5.6 12h7" stroke="var(--msx-send-cut, #fff)" strokeWidth="1.8" strokeLinecap="round" opacity="0.9" />
    </svg>
  );
}

function PhotoIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="3" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="9" cy="10" r="1.8" fill="currentColor" />
      <path d="m4.5 17 4.8-4.6a1.5 1.5 0 0 1 2 0l2.2 2 2.2-2a1.5 1.5 0 0 1 2 0l2.8 2.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* ---------------- helpers ---------------- */

const OFFICE_HINT: Record<Office, string> = {
  registrar: "Document requests & claiming",
  general_office: "Item reservations",
};

function getInitials(value: string) {
  const parts = value
    .trim()
    .split(/[\s._-]+/)
    .filter((part) => /[a-z]/i.test(part));

  if (parts.length === 0) return "ST";

  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();

  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function dayKey(value: unknown) {
  const date = toDate(value) ?? new Date();

  return date.toDateString();
}

function formatDay(value: unknown, language: StudentLanguage) {
  const date = toDate(value) ?? new Date();
  const today = new Date();
  const yesterday = new Date();

  yesterday.setDate(today.getDate() - 1);

  if (date.toDateString() === today.toDateString()) return studentText(language, "Today");
  if (date.toDateString() === yesterday.toDateString()) return studentText(language, "Yesterday");

  return date.toLocaleDateString(studentLocale(language), {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function formatTime(value: unknown, language: StudentLanguage) {
  const date = toDate(value) ?? new Date();

  return date.toLocaleTimeString(studentLocale(language), {
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatShortTime(value: unknown, language: StudentLanguage) {
  const date = toDate(value) ?? new Date();

  return date.toDateString() === new Date().toDateString()
    ? formatTime(value, language)
    : date.toLocaleDateString(studentLocale(language), { month: "short", day: "numeric" });
}

function OfficeIcon({ office }: { office: Office }) {
  const common = {
    viewBox: "0 0 24 24",
    width: 19,
    height: 19,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  if (office === "registrar") {
    return (
      <svg {...common}>
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5M9 13h6M9 17h6" />
      </svg>
    );
  }

  if (office === "general_office") {
    return (
      <svg {...common}>
        <path d="M6 8h12l1 13H5L6 8z" />
        <path d="M9 8V6a3 3 0 0 1 6 0v2" />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <path d="M12 3 20 7v5c0 5-3.4 8.3-8 9.5C7.4 20.3 4 17 4 12V7z" />
      <path d="m9 12 2.2 2.2L15.5 10" />
    </svg>
  );
}

function GroupIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="19"
      height="19"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19.5c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5" />
      <path d="M16 5.2a3 3 0 0 1 0 5.6M17.5 14.7c1.6.6 2.7 2.2 3 4.8" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="30"
      height="30"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6.5 4h11a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H10l-5.5 3v-4.2A3 3 0 0 1 3.5 15V7a3 3 0 0 1 3-3Z" />
      <path d="M8 10h8M8 13.5h6" />
    </svg>
  );
}
