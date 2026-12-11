"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api/client";

type Folder = "INBOX" | "SENT" | "DRAFT" | "ARCHIVE" | "DELETED";
type Status = { mode: "MOCK" | "DISABLED"; liveVerified: boolean };
type Account = { address: string; provider: string };
type Mail = {
  id: string;
  folder: Folder;
  state: string;
  threadId: string;
  fromAddress: string;
  toAddress: string;
  subject: string;
  bodyText?: string;
  clientMessageId?: string | null;
  inReplyToId?: string | null;
  isRead: boolean;
  createdAt: string;
  sentAt: string | null;
};
type Page = { data: Mail[]; pagination: { page: number; totalPages: number; total: number } };
const folders: Folder[] = ["INBOX", "SENT", "DRAFT", "ARCHIVE", "DELETED"];
const emptyCompose = { toAddress: "", subject: "", bodyText: "", inReplyToId: "" };

export default function NeoMailPage() {
  const { user } = useAuth();
  const [status, setStatus] = useState<Status | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [folder, setFolder] = useState<Folder>("INBOX");
  const [page, setPage] = useState(1);
  const [mailPage, setMailPage] = useState<Page | null>(null);
  const [selected, setSelected] = useState<Mail | null>(null);
  const [compose, setCompose] = useState(emptyCompose);
  const [composeOpen, setComposeOpen] = useState(false);
  const [editingDraft, setEditingDraft] = useState(false);
  const [clientMessageId, setClientMessageId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async (nextFolder: Folder, nextPage: number) => {
    try {
      const result = await apiFetch<Page>(`/neo-mail/messages?folder=${nextFolder}&page=${nextPage}&limit=20`);
      setMailPage(result);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to load mailbox.");
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    void apiFetch<Status>("/neo-mail/status")
      .then(async (next) => {
        setStatus(next);
        if (next.mode !== "MOCK") return;
        setAccount(await apiFetch<Account>("/neo-mail/account"));
        await refresh("INBOX", 1);
        const id = new URLSearchParams(window.location.search).get("message");
        if (id && /^[0-9a-f-]{36}$/i.test(id)) {
          const message = await apiFetch<Mail>(`/neo-mail/messages/${id}`);
          setSelected(message);
          setFolder(message.folder);
          await refresh(message.folder, 1);
        }
      })
      .catch((caught) => setError(caught instanceof Error ? caught.message : "Unable to open Neo Mail."));
  }, [user, refresh]);

  async function openMessage(id: string) {
    try {
      const message = await apiFetch<Mail>(`/neo-mail/messages/${id}`);
      setSelected(message);
      if (!message.isRead) {
        await apiFetch(`/neo-mail/messages/${id}/read`, { method: "PATCH" });
        setSelected({ ...message, isRead: true });
        void refresh(folder, page);
      }
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to open message.");
    }
  }

  async function moveMessage(target: Folder) {
    if (!selected) return;
    try {
      await apiFetch(`/neo-mail/messages/${selected.id}/move`, {
        method: "PATCH",
        body: JSON.stringify({ folder: target }),
      });
      setSelected(null);
      await refresh(folder, page);
      setNotice(`Moved to ${target.toLowerCase()}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to move message.");
    }
  }

  async function submit(saveDraft: boolean) {
    if (!compose.toAddress.trim() || !compose.subject.trim() || !compose.bodyText.trim()) return;
    setBusy(true);
    setError("");
    const key = clientMessageId ?? crypto.randomUUID();
    setClientMessageId(key);
    try {
      const result = await apiFetch<Mail>(saveDraft ? "/neo-mail/drafts" : "/neo-mail/messages/send", {
        method: "POST",
        body: JSON.stringify({
          clientMessageId: key,
          toAddress: compose.toAddress.trim(),
          subject: compose.subject.trim(),
          bodyText: compose.bodyText,
          ...(compose.inReplyToId && { inReplyToId: compose.inReplyToId }),
        }),
      });
      setNotice(saveDraft ? "Draft saved locally." : `Mock provider state: ${result.state}. No real email was sent.`);
      setCompose(emptyCompose);
      setComposeOpen(false);
      setEditingDraft(false);
      setSelected(result);
      setClientMessageId(null);
      await refresh(saveDraft ? "DRAFT" : "SENT", 1);
      setFolder(saveDraft ? "DRAFT" : "SENT");
      setPage(1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save message.");
    } finally {
      setBusy(false);
    }
  }

  async function seedExample() {
    setBusy(true);
    try {
      await apiFetch("/neo-mail/mock/incoming", {
        method: "POST",
        body: JSON.stringify({
          providerMessageId: `demo-${crypto.randomUUID()}`,
          fromAddress: "customer@example.invalid",
          subject: "Sample customer enquiry",
          bodyText: "This is a local mock message for Neo Mail testing.",
        }),
      });
      setFolder("INBOX");
      setPage(1);
      await refresh("INBOX", 1);
      setNotice("Sample message added to the local mock inbox.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to add sample message.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 lg:p-8">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-700">Communications</p>
        <h1 className="mt-1 text-3xl font-bold text-slate-950">Neo Mail</h1>
        <p className="mt-1 text-sm text-slate-600">Employee mailbox workspace</p>
      </div>
      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</div>}
      {status?.mode === "DISABLED" && <div className="rounded-xl border bg-white p-6 text-sm text-slate-700">Neo Mail is disabled. No company mailbox is connected. Enable the local mock in development to test this workspace.</div>}
      {status?.mode === "MOCK" && <>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <span><strong>Local mock only.</strong> {account?.address} — messages stay in this test database. No external email is sent or received.</span>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => void seedExample()} className="rounded-lg border border-amber-400 px-3 py-2 font-semibold disabled:opacity-50">Add sample inbox mail</button>
            <button type="button" onClick={() => { setCompose(emptyCompose); setClientMessageId(null); setEditingDraft(false); setComposeOpen(true); }} className="rounded-lg bg-cyan-800 px-3 py-2 font-semibold text-white">Compose</button>
          </div>
        </div>
        <div className="grid min-h-[520px] gap-4 lg:grid-cols-[150px_320px_minmax(0,1fr)]">
          <nav aria-label="Mail folders" className="flex gap-2 overflow-x-auto rounded-xl border bg-white p-3 lg:flex-col">
            {folders.map((item) => <button type="button" key={item} onClick={() => { setFolder(item); setPage(1); setSelected(null); void refresh(item, 1); }} className={`rounded-lg px-3 py-2 text-left text-sm font-medium ${folder === item ? "bg-cyan-900 text-white" : "text-slate-700 hover:bg-slate-100"}`}>{item[0] + item.slice(1).toLowerCase()}</button>)}
          </nav>
          <section aria-label={`${folder.toLowerCase()} messages`} className="overflow-hidden rounded-xl border bg-white">
            <div className="border-b px-4 py-3 text-sm font-semibold">{folder} · {mailPage?.pagination.total ?? 0}</div>
            {!mailPage?.data.length && <p className="p-4 text-sm text-slate-500">No messages in this folder.</p>}
            {mailPage?.data.map((message) => <button type="button" key={message.id} onClick={() => void openMessage(message.id)} className={`block w-full border-b px-4 py-3 text-left hover:bg-slate-50 ${selected?.id === message.id ? "bg-cyan-50" : ""}`}>
              <span className="block truncate text-sm font-semibold text-slate-900">{message.subject}</span>
              <span className="block truncate text-xs text-slate-600">{folder === "INBOX" ? message.fromAddress : message.toAddress}</span>
              <span className="mt-1 block text-xs text-slate-500">{new Date(message.createdAt).toLocaleString()} · {message.state}</span>
            </button>)}
            {mailPage && mailPage.pagination.totalPages > 1 && <div className="flex justify-between p-3 text-xs"><button disabled={page <= 1} onClick={() => { setPage(page - 1); void refresh(folder, page - 1); }}>Previous</button><span>Page {page}</span><button disabled={page >= mailPage.pagination.totalPages} onClick={() => { setPage(page + 1); void refresh(folder, page + 1); }}>Next</button></div>}
          </section>
          <section aria-label="Message details" className="min-w-0 rounded-xl border bg-white p-5">
            {!selected ? <p className="text-sm text-slate-500">Select a message to read it.</p> : <>
              <h2 className="break-words text-xl font-bold text-slate-950">{selected.subject}</h2>
              <p className="mt-3 break-all text-sm text-slate-700">From: {selected.fromAddress}</p>
              <p className="break-all text-sm text-slate-700">To: {selected.toAddress}</p>
              <p className="mt-1 text-xs text-slate-500">{new Date(selected.createdAt).toLocaleString()} · {selected.state}</p>
              <div className="mt-5 flex flex-wrap gap-2 text-sm">
                {selected.folder === "DRAFT" && <button type="button" onClick={() => { setCompose({ toAddress: selected.toAddress, subject: selected.subject, bodyText: selected.bodyText ?? "", inReplyToId: selected.inReplyToId ?? "" }); setClientMessageId(selected.clientMessageId ?? null); setEditingDraft(true); setComposeOpen(true); }} className="rounded-lg border px-3 py-2">Edit draft</button>}
                {selected.folder !== "DRAFT" && <button type="button" onClick={() => { setCompose({ toAddress: selected.folder === "SENT" ? selected.toAddress : selected.fromAddress, subject: `Re: ${selected.subject}`, bodyText: "", inReplyToId: selected.id }); setClientMessageId(null); setEditingDraft(false); setComposeOpen(true); }} className="rounded-lg border px-3 py-2">Reply</button>}
                {selected.folder !== "DRAFT" && <button type="button" onClick={() => { setCompose({ toAddress: "", subject: `Fwd: ${selected.subject}`, bodyText: `\n\n--- Forwarded message ---\n${selected.bodyText ?? ""}`, inReplyToId: selected.id }); setClientMessageId(null); setEditingDraft(false); setComposeOpen(true); }} className="rounded-lg border px-3 py-2">Forward</button>}
                <button type="button" onClick={() => void moveMessage("ARCHIVE")} className="rounded-lg border px-3 py-2">Archive</button>
                <button type="button" onClick={() => void moveMessage("DELETED")} className="rounded-lg border px-3 py-2">Delete locally</button>
              </div>
              <pre className="mt-6 whitespace-pre-wrap break-words border-t pt-5 font-sans text-sm text-slate-800">{selected.bodyText}</pre>
            </>}
          </section>
        </div>
        {composeOpen && <div role="dialog" aria-label="Compose mock email" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"><form onSubmit={(event) => { event.preventDefault(); void submit(false); }} className="w-full max-w-xl space-y-3 rounded-2xl bg-white p-5 shadow-xl">
          <div className="flex items-center justify-between"><h2 className="text-xl font-bold">Compose mock email</h2><button type="button" onClick={() => setComposeOpen(false)} aria-label="Close">✕</button></div>
          <p className="text-xs text-amber-800">Local test only. Sending records mock acceptance and never contacts a recipient.</p>
          <label className="block text-sm">To<input type="email" required maxLength={254} value={compose.toAddress} onChange={(event) => { setCompose({ ...compose, toAddress: event.target.value }); if (!editingDraft) setClientMessageId(null); }} className="mt-1 w-full rounded-lg border p-2" /></label>
          <label className="block text-sm">Subject<input required maxLength={250} value={compose.subject} onChange={(event) => { setCompose({ ...compose, subject: event.target.value }); if (!editingDraft) setClientMessageId(null); }} className="mt-1 w-full rounded-lg border p-2" /></label>
          <label className="block text-sm">Message<textarea required maxLength={50000} rows={9} value={compose.bodyText} onChange={(event) => { setCompose({ ...compose, bodyText: event.target.value }); if (!editingDraft) setClientMessageId(null); }} className="mt-1 w-full rounded-lg border p-2" /></label>
          <div className="flex justify-end gap-2"><button type="button" disabled={busy} onClick={() => void submit(true)} className="rounded-lg border px-4 py-2 text-sm">Save draft</button><button type="submit" disabled={busy} className="rounded-lg bg-cyan-800 px-4 py-2 text-sm font-semibold text-white">Send mock</button></div>
        </form></div>}
      </>}
    </div>
  );
}
