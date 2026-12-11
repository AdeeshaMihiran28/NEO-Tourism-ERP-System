"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api/client";

type Colleague = { id: string; firstName: string; lastName: string; department: { name: string } | null; employee: { jobTitle: string } | null };
type Conversation = { id: string; colleague: Colleague; unreadCount: number; lastMessage: { text: string; createdAt: string } | null };
type Message = { id: string; conversationId?: string; senderId: string; text: string; createdAt: string; _count?: { replies: number }; reactions?: { userId: string; emoji: string }[]; savedBy?: { userId: string }[] };
type MessagePage = { data: Message[]; nextCursor: string | null };
type SavedItem = { messageId: string; createdAt: string; message: Message & { conversationId: string } };
const reactionOptions = ["\u{1F44D}", "\u2764\uFE0F", "\u{1F602}", "\u{1F389}"];

export default function NeoConnectPage() {
  const { user } = useAuth();
  const [directory, setDirectory] = useState<Colleague[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [savedMessages, setSavedMessages] = useState<SavedItem[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null | undefined>(undefined);
  const [messageSearch, setMessageSearch] = useState("");
  const [searchResults, setSearchResults] = useState<Message[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [threadRoot, setThreadRoot] = useState<Message | null>(null);
  const [threadMessages, setThreadMessages] = useState<Message[]>([]);
  const [threadCursor, setThreadCursor] = useState<string | null>(null);
  const [threadDraft, setThreadDraft] = useState("");
  const selectedRef = useRef<string | null>(null);
  const draftKeyRef = useRef<string | null>(null);
  const threadDraftKeyRef = useRef<string | null>(null);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  const refresh = useCallback(async (id: string | null) => {
    try {
      const [nextConversations, nextMessages, nextSaved] = await Promise.all([
        apiFetch<Conversation[]>("/neo-connect/conversations"),
        id ? apiFetch<MessagePage>(`/neo-connect/conversations/${id}/messages`) : Promise.resolve({ data: [], nextCursor: null }),
        apiFetch<SavedItem[]>("/neo-connect/saved"),
      ]);
      setConversations(nextConversations);
      setSavedMessages(nextSaved);
      if (selectedRef.current === id) {
        setMessages((current) => {
          const combined = new Map(current.map((message) => [message.id, message]));
          for (const message of nextMessages.data) combined.set(message.id, message);
          return [...combined.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
        });
        setOlderCursor((current) => current === undefined ? nextMessages.nextCursor : current);
        if (id && nextConversations.some((item) => item.id === id && item.unreadCount > 0)) {
          await apiFetch(`/neo-connect/conversations/${id}/read`, { method: "POST" });
          setConversations((current) => current.map((item) => item.id === id ? { ...item, unreadCount: 0 } : item));
          window.dispatchEvent(new Event("neo-notifications-changed"));
        }
      }
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load Neo Connect.");
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    const initialId = new URLSearchParams(window.location.search).get("conversation");
    if (initialId && /^[0-9a-f-]{36}$/i.test(initialId)) {
      selectedRef.current = initialId;
      void Promise.resolve().then(() => setSelectedId(initialId));
    }
    void Promise.resolve().then(() => refresh(initialId));
  }, [user, refresh]);

  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => void refresh(selectedId), 5000);
    return () => window.clearInterval(timer);
  }, [user, selectedId, refresh]);

  const threadRootId = threadRoot?.id;
  useEffect(() => {
    if (!selectedId || !threadRootId) return;
    const timer = window.setInterval(() => {
      void apiFetch<MessagePage>(`/neo-connect/conversations/${selectedId}/messages/${threadRootId}/replies`)
        .then((page) => setThreadMessages((current) => {
          const combined = new Map(current.map((message) => [message.id, message]));
          for (const message of page.data) combined.set(message.id, message);
          return [...combined.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
        }))
        .catch((caught) => setError(caught instanceof Error ? caught.message : "Unable to refresh thread."));
    }, 5000);
    return () => window.clearInterval(timer);
  }, [selectedId, threadRootId]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void apiFetch<Colleague[]>(`/neo-connect/directory?search=${encodeURIComponent(search)}`)
        .then((result) => { if (active) setDirectory(result); })
        .catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : "Unable to load employees."); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [user, search]);

  async function open(id: string) {
    selectedRef.current = id;
    setSelectedId(id);
    setMessages([]);
    setOlderCursor(undefined);
    setThreadRoot(null);
    setThreadMessages([]);
    draftKeyRef.current = null;
    threadDraftKeyRef.current = null;
    window.history.replaceState(null, "", `/neo-connect?conversation=${id}`);
    await refresh(id);
  }

  async function openThread(root: Message) {
    if (!selectedId) return;
    try {
      const page = await apiFetch<MessagePage>(`/neo-connect/conversations/${selectedId}/messages/${root.id}/replies`);
      setThreadRoot(root);
      threadDraftKeyRef.current = null;
      setThreadMessages(page.data);
      setThreadCursor(page.nextCursor);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to open thread.");
    }
  }

  async function loadOlderReplies() {
    if (!selectedId || !threadRoot || !threadCursor) return;
    try {
      const page = await apiFetch<MessagePage>(`/neo-connect/conversations/${selectedId}/messages/${threadRoot.id}/replies?before=${threadCursor}`);
      setThreadMessages((current) => [...page.data, ...current]);
      setThreadCursor(page.nextCursor);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load thread history.");
    }
  }

  async function sendReply(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !threadRoot || !threadDraft.trim() || sending) return;
    setSending(true);
    const clientMessageId = threadDraftKeyRef.current ?? crypto.randomUUID();
    threadDraftKeyRef.current = clientMessageId;
    try {
      await apiFetch(`/neo-connect/conversations/${selectedId}/messages`, {
        method: "POST", body: JSON.stringify({ clientMessageId, text: threadDraft.trim(), replyToId: threadRoot.id }),
      });
      setThreadDraft("");
      threadDraftKeyRef.current = null;
      await openThread(threadRoot);
      await refresh(selectedId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to send thread reply.");
    } finally {
      setSending(false);
    }
  }

  async function loadOlder() {
    if (!selectedId || !olderCursor) return;
    try {
      const page = await apiFetch<MessagePage>(`/neo-connect/conversations/${selectedId}/messages?before=${olderCursor}`);
      setMessages((current) => [...page.data, ...current]);
      setOlderCursor(page.nextCursor);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load older messages.");
    }
  }

  async function searchMessages(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (messageSearch.trim().length < 2) return;
    try {
      setSearchResults(await apiFetch<Message[]>(`/neo-connect/messages/search?q=${encodeURIComponent(messageSearch.trim())}`));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to search messages.");
    }
  }

  async function start(recipientId: string) {
    try {
      const result = await apiFetch<{ id: string }>("/neo-connect/conversations", {
        method: "POST", body: JSON.stringify({ recipientId }),
      });
      await open(result.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to start conversation.");
    }
  }

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !draft.trim() || sending) return;
    setSending(true);
    const text = draft.trim();
    const clientMessageId = draftKeyRef.current ?? crypto.randomUUID();
    draftKeyRef.current = clientMessageId;
    try {
      await apiFetch(`/neo-connect/conversations/${selectedId}/messages`, {
        method: "POST", body: JSON.stringify({ clientMessageId, text }),
      });
      setDraft("");
      draftKeyRef.current = null;
      await refresh(selectedId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to send message.");
    } finally {
      setSending(false);
    }
  }

  async function toggleReaction(message: Message, emoji: string) {
    if (!selectedId || !user) return;
    const active = message.reactions?.some((reaction) => reaction.userId === user.id && reaction.emoji === emoji);
    try {
      await apiFetch(`/neo-connect/conversations/${selectedId}/messages/${message.id}/reactions`, {
        method: active ? "DELETE" : "PUT", body: JSON.stringify({ emoji }),
      });
      await refresh(selectedId);
      if (threadRoot && threadMessages.some((item) => item.id === message.id)) await openThread(threadRoot);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update reaction.");
    }
  }

  async function toggleSaved(message: Message) {
    if (!selectedId || !user) return;
    const active = message.savedBy?.some((entry) => entry.userId === user.id);
    try {
      await apiFetch(`/neo-connect/conversations/${selectedId}/messages/${message.id}/saved`, {
        method: active ? "DELETE" : "PUT",
      });
      await refresh(selectedId);
      if (threadRoot && threadMessages.some((item) => item.id === message.id)) await openThread(threadRoot);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to update saved messages.");
    }
  }

  const selected = conversations.find((item) => item.id === selectedId);
  return (
    <div className="mx-auto max-w-7xl p-4 sm:p-8">
      <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-700">Internal communication</p>
      <h1 className="mt-1 text-3xl font-bold text-slate-950">Neo Connect</h1>
      <p className="mt-2 text-sm text-slate-600">Private messages with employees in your workspace.</p>
      {error && <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="mt-6 grid min-h-[65vh] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:grid-cols-[320px_1fr]">
        <aside className="border-b border-slate-200 lg:border-b-0 lg:border-r">
          <div className="border-b border-slate-200 p-4">
            <label htmlFor="employee-search" className="block text-sm font-semibold text-slate-900">Find an employee</label>
            <input id="employee-search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name" className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div className="max-h-48 overflow-y-auto border-b border-slate-200 p-3">
            {directory.length === 0 && <p className="p-2 text-sm text-slate-500">No employees available.</p>}
            {directory.map((person) => <button key={person.id} type="button" onClick={() => void start(person.id)} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-cyan-50">
              <span className="font-medium text-slate-900">{person.firstName} {person.lastName}</span>
              <span className="ml-2 text-xs text-slate-500">{person.employee?.jobTitle ?? "Employee"} - {person.department?.name ?? "Department not set"}</span>
            </button>)}
          </div>
          <p className="px-5 pt-4 text-xs font-bold uppercase tracking-wider text-slate-500">Direct messages</p>
          <div className="max-h-[45vh] overflow-y-auto p-3">
            {conversations.length === 0 && <p className="p-2 text-sm text-slate-500">No conversations yet.</p>}
            {conversations.map((conversation) => <button key={conversation.id} type="button" onClick={() => void open(conversation.id)} className={`mb-1 flex w-full items-center justify-between gap-2 rounded-xl p-3 text-left hover:bg-slate-100 ${selectedId === conversation.id ? "bg-cyan-50" : ""}`}>
              <span className="min-w-0"><span className="block truncate text-sm font-semibold text-slate-900">{conversation.colleague.firstName} {conversation.colleague.lastName}</span><span className="block truncate text-xs text-slate-500">{conversation.lastMessage?.text ?? "Start a conversation"}</span></span>
              {conversation.unreadCount > 0 && <span className="rounded-full bg-cyan-700 px-2 py-0.5 text-xs font-bold text-white">{conversation.unreadCount}</span>}
            </button>)}
          </div>
          <div className="border-t border-slate-200 p-4"><p className="text-xs font-bold uppercase tracking-wider text-slate-500">Saved messages</p>{savedMessages.length === 0 ? <p className="mt-2 text-xs text-slate-500">No saved messages.</p> : <div className="mt-2 max-h-36 overflow-y-auto">{savedMessages.map((item) => <button key={item.messageId} type="button" onClick={() => void open(item.message.conversationId)} className="block w-full truncate rounded-lg p-2 text-left text-xs text-slate-800 hover:bg-cyan-50">{item.message.text}</button>)}</div>}</div>
          <form onSubmit={(event) => void searchMessages(event)} className="border-t border-slate-200 p-4">
            <label htmlFor="message-search" className="text-xs font-semibold text-slate-700">Search my messages</label>
            <div className="mt-2 flex gap-2"><input id="message-search" value={messageSearch} onChange={(event) => setMessageSearch(event.target.value)} minLength={2} maxLength={80} className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-2 text-sm" /><button className="rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white">Search</button></div>
            {searchResults && <div className="mt-3 max-h-40 overflow-y-auto">{searchResults.length === 0 ? <p className="text-xs text-slate-500">No matching messages.</p> : searchResults.map((message) => <button key={message.id} type="button" onClick={() => { if (message.conversationId) void open(message.conversationId); setSearchResults(null); }} className="block w-full truncate rounded-lg p-2 text-left text-xs hover:bg-cyan-50">{message.text}</button>)}</div>}
          </form>
        </aside>
        <section className="flex min-h-[45vh] flex-col">
          {selected ? <><header className="border-b border-slate-200 px-5 py-4 font-semibold text-slate-900">{selected.colleague.firstName} {selected.colleague.lastName}</header>
            <div className="flex-1 space-y-3 overflow-y-auto p-5" aria-live="polite">
              {olderCursor && <button type="button" onClick={() => void loadOlder()} className="mx-auto block rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700">Load older messages</button>}
              {messages.length === 0 && <p className="text-sm text-slate-500">No messages yet. Say hello.</p>}
              {messages.map((message) => <div key={message.id} className={`flex ${message.senderId === user?.id ? "justify-end" : "justify-start"}`}><div className={`max-w-[85%] rounded-2xl px-4 py-2 text-sm ${message.senderId === user?.id ? "bg-cyan-700 text-white" : "bg-slate-100 text-slate-900"}`}><p className="whitespace-pre-wrap break-words">{message.text}</p><time className="mt-1 block text-[11px] opacity-70" dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString()}</time><div className="mt-2 flex gap-3 text-xs font-semibold underline"><button type="button" onClick={() => void openThread(message)}>{message._count?.replies ? `${message._count.replies} replies` : "Reply in thread"}</button><button type="button" onClick={() => void toggleSaved(message)}>{message.savedBy?.length ? "Unsave" : "Save"}</button></div><ReactionButtons message={message} userId={user?.id} onToggle={(emoji) => void toggleReaction(message, emoji)} /></div></div>)}
            </div>
            <form onSubmit={(event) => void send(event)} className="flex gap-2 border-t border-slate-200 p-4"><textarea value={draft} onChange={(event) => { draftKeyRef.current = null; setDraft(event.target.value); }} onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} maxLength={5000} rows={2} aria-label="Message" placeholder="Write a message (Ctrl+Enter to send)" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" /><button disabled={sending || !draft.trim()} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Send</button></form>
          </> : <div className="grid flex-1 place-items-center p-8 text-center text-sm text-slate-500">Choose an employee or conversation to start.</div>}
        </section>
      </div>
      {threadRoot && selectedId && <div role="dialog" aria-modal="true" aria-label="Message thread" className="fixed inset-y-0 right-0 z-30 flex w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 p-4"><h2 className="font-semibold text-slate-950">Thread</h2><button type="button" onClick={() => setThreadRoot(null)} className="rounded-lg border border-slate-300 px-3 py-1 text-sm">Close</button></div>
        <div className="border-b border-slate-200 bg-slate-50 p-4 text-sm text-slate-900"><p className="whitespace-pre-wrap break-words">{threadRoot.text}</p><time className="mt-2 block text-xs text-slate-500" dateTime={threadRoot.createdAt}>{new Date(threadRoot.createdAt).toLocaleString()}</time></div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4">{threadCursor && <button type="button" onClick={() => void loadOlderReplies()} className="rounded-lg border border-slate-300 px-3 py-1 text-xs">Load older replies</button>}{threadMessages.map((message) => <div key={message.id} className={`rounded-xl p-3 text-sm ${message.senderId === user?.id ? "bg-cyan-50" : "bg-slate-100"}`}><p className="whitespace-pre-wrap break-words">{message.text}</p><time className="mt-2 block text-xs text-slate-500" dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString()}</time><button type="button" onClick={() => void toggleSaved(message)} className="mt-2 text-xs font-semibold underline">{message.savedBy?.length ? "Unsave" : "Save"}</button><ReactionButtons message={message} userId={user?.id} onToggle={(emoji) => void toggleReaction(message, emoji)} /></div>)}</div>
        <form onSubmit={(event) => void sendReply(event)} className="flex gap-2 border-t border-slate-200 p-4"><textarea value={threadDraft} onChange={(event) => { threadDraftKeyRef.current = null; setThreadDraft(event.target.value); }} maxLength={5000} rows={2} aria-label="Thread reply" placeholder="Reply in thread" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" /><button disabled={sending || !threadDraft.trim()} className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">Reply</button></form>
      </div>}
    </div>
  );
}

function ReactionButtons({ message, userId, onToggle }: { message: Message; userId?: string; onToggle: (emoji: string) => void }) {
  return <div className="mt-2 flex flex-wrap gap-1" aria-label="Message reactions">{reactionOptions.map((emoji) => {
    const count = message.reactions?.filter((reaction) => reaction.emoji === emoji).length ?? 0;
    const active = message.reactions?.some((reaction) => reaction.userId === userId && reaction.emoji === emoji);
    return <button key={emoji} type="button" onClick={() => onToggle(emoji)} aria-label={`${active ? "Remove" : "Add"} ${emoji} reaction`} aria-pressed={Boolean(active)} className={`rounded-full border px-2 py-0.5 text-xs ${active ? "border-cyan-700 bg-cyan-100 text-cyan-900" : "border-slate-300 bg-white text-slate-800"}`}>{emoji}{count > 0 ? ` ${count}` : ""}</button>;
  })}</div>;
}
