"use client";

import { SyntheticEvent, useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { ApiError, apiFetch } from "@/lib/api/client";

type DeliveryStatus =
  | "RECEIVED"
  | "PENDING"
  | "SENT"
  | "DELIVERED"
  | "FAILED"
  | "UNKNOWN";

interface MetaMessage {
  id: string;
  clientMessageId: string | null;
  direction: "INBOUND" | "OUTBOUND";
  deliveryStatus: DeliveryStatus;
  text: string | null;
  sentAt: string;
  failureMessage: string | null;
  sentBy: { firstName: string; lastName: string } | null;
}

interface MetaConversation {
  id: string;
  channel: "MESSENGER" | "INSTAGRAM";
  canReply: boolean;
  replyWindowEndsAt: string | null;
  messages: MetaMessage[];
}

const statusTone: Record<DeliveryStatus, string> = {
  RECEIVED: "text-slate-500",
  PENDING: "text-amber-700",
  SENT: "text-cyan-700",
  DELIVERED: "text-emerald-700",
  FAILED: "text-red-700",
  UNKNOWN: "text-amber-700",
};

export function MetaConversationsSection({ leadId }: { leadId: string }) {
  const { hasPermission } = useAuth();
  const [conversations, setConversations] = useState<MetaConversation[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<MetaConversation[]>(
        `/leads/${leadId}/meta-conversations`,
      );
      setConversations(data);
      setSelectedId((current) =>
        data.some(({ id }) => id === current) ? current : (data[0]?.id ?? ""),
      );
      setError("");
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to load Meta conversations.",
      );
    }
  }, [leadId]);

  useEffect(() => {
    void Promise.resolve().then(load);
    const refresh = window.setInterval(() => void load(), 5_000);
    return () => window.clearInterval(refresh);
  }, [load]);

  const selected = conversations.find(({ id }) => id === selectedId) ?? null;

  async function submit(
    event: SyntheticEvent,
    retry?: Pick<MetaMessage, "clientMessageId" | "text">,
  ) {
    event.preventDefault();
    const bodyText = retry?.text ?? text.trim();
    const clientMessageId = retry?.clientMessageId ?? crypto.randomUUID();
    if (!selected || !bodyText || !clientMessageId || sending) return;
    setSending(true);
    setError("");
    try {
      const result = await apiFetch<MetaMessage>(
        `/leads/${leadId}/meta-conversations/${selected.id}/replies`,
        {
          method: "POST",
          body: JSON.stringify({ clientMessageId, text: bodyText }),
        },
      );
      if (!retry) setText("");
      if (["FAILED", "UNKNOWN"].includes(result.deliveryStatus)) {
        setError(
          result.failureMessage ?? "Meta could not confirm this message.",
        );
      }
      await load();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "Unable to send message.",
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-950">Meta Inbox</h2>
          <p className="mt-1 text-sm text-slate-500">
            Messenger and Instagram conversations linked to this lead.
          </p>
        </div>
        {conversations.length > 1 && (
          <select
            value={selectedId}
            onChange={(event) => setSelectedId(event.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
          >
            {conversations.map((conversation, index) => (
              <option key={conversation.id} value={conversation.id}>
                {conversation.channel === "MESSENGER" ? "Messenger" : "Instagram"} {index + 1}
              </option>
            ))}
          </select>
        )}
      </div>

      {error && (
        <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}

      {!selected ? (
        <p className="mt-5 text-sm text-slate-500">
          No linked Meta conversation is available.
        </p>
      ) : (
        <>
          <div className="mt-5 max-h-96 space-y-3 overflow-y-auto rounded-xl bg-slate-50 p-4">
            {selected.messages.map((message) => (
              <article
                key={message.id}
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                  message.direction === "OUTBOUND"
                    ? "ml-auto rounded-br-sm bg-cyan-700 text-white"
                    : "rounded-bl-sm border border-slate-200 bg-white text-slate-900"
                }`}
              >
                <p className="whitespace-pre-wrap">{message.text ?? "Attachment or unsupported message"}</p>
                <div className={`mt-2 flex flex-wrap gap-2 text-[11px] ${message.direction === "OUTBOUND" ? "text-cyan-100" : "text-slate-500"}`}>
                  <time>{new Date(message.sentAt).toLocaleString("en-GB")}</time>
                  <span className={message.direction === "OUTBOUND" ? "" : statusTone[message.deliveryStatus]}>
                    {message.deliveryStatus.toLowerCase()}
                  </span>
                  {message.sentBy && (
                    <span>{message.sentBy.firstName} {message.sentBy.lastName}</span>
                  )}
                </div>
                {message.deliveryStatus === "FAILED" &&
                  message.clientMessageId &&
                  message.text &&
                  selected.canReply && (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={(event) => void submit(event, message)}
                      className="mt-2 text-xs font-bold underline disabled:opacity-50"
                    >
                      Retry
                    </button>
                  )}
              </article>
            ))}
          </div>

          {selected.canReply && hasPermission("meta.message.reply") ? (
            <form onSubmit={submit} className="mt-4 flex gap-3">
              <textarea
                required
                maxLength={2000}
                rows={2}
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={`Reply through ${selected.channel === "MESSENGER" ? "Messenger" : "Instagram"}`}
                className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
              />
              <button
                disabled={sending || !text.trim()}
                className="self-end rounded-xl bg-cyan-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
              >
                {sending ? "Sending…" : "Send"}
              </button>
            </form>
          ) : (
            <p className="mt-4 text-xs text-amber-800">
              Replies are unavailable because the standard Meta reply window expired or your account is not authorized.
            </p>
          )}
        </>
      )}
    </section>
  );
}
