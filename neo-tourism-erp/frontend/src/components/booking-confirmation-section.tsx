"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { ApiError, apiFetch } from "@/lib/api/client";
import type { BookingDetail } from "@/types/booking";
import type {
  BookingCommunication,
  BookingCommunicationWorkspace,
  BookingTemplate,
} from "@/types/booking-confirmation";

const input =
  "mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm";

export function BookingConfirmationSection({
  booking,
}: {
  booking: BookingDetail;
}) {
  const { hasPermission } = useAuth();
  const [workspace, setWorkspace] = useState<BookingCommunicationWorkspace>();
  const [templates, setTemplates] = useState<BookingTemplate[]>([]);
  const [templateVersionId, setTemplateVersionId] = useState("");
  const [recipient, setRecipient] = useState(booking.customer.email ?? "");
  const [customerAction, setCustomerAction] = useState("");
  const [additionalNotes, setAdditionalNotes] = useState("");
  const [documentIds, setDocumentIds] = useState<string[]>([]);
  const [selected, setSelected] = useState<BookingCommunication>();
  const [approvalStatus, setApprovalStatus] = useState("REQUIRES_REVIEW");
  const [approvalNotes, setApprovalNotes] = useState("");
  const [evidenceCommunicationId, setEvidenceCommunicationId] = useState("");
  const [evidenceItemType, setEvidenceItemType] = useState("PAX_NAMES");
  const [evidenceDocumentId, setEvidenceDocumentId] = useState("");
  const [protection, setProtection] = useState({
    applicability: "UNKNOWN",
    certificateStatus: "PENDING",
    certificateReference: "",
    notes: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const [nextWorkspace, nextTemplates] = await Promise.all([
        apiFetch<BookingCommunicationWorkspace>(
          `/bookings/${booking.id}/communications`,
        ),
        apiFetch<BookingTemplate[]>(
          "/booking-confirmations/templates?activeOnly=true",
        ),
      ]);
      setWorkspace(nextWorkspace);
      if (nextWorkspace.protection)
        setProtection({
          applicability: nextWorkspace.protection.applicability,
          certificateStatus: nextWorkspace.protection.certificateStatus,
          certificateReference:
            nextWorkspace.protection.certificateReference ?? "",
          notes: nextWorkspace.protection.notes ?? "",
        });
      setTemplates(nextTemplates);
      const firstVersion = nextTemplates
        .flatMap((template) => template.versions)
        .find((version) => version.status === "APPROVED");
      setTemplateVersionId((current) => current || firstVersion?.id || "");
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to load booking communications.",
      );
    }
  }, [booking.id]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const selectedTemplate = useMemo(
    () =>
      templates.find((template) =>
        template.versions.some((version) => version.id === templateVersionId),
      ),
    [templateVersionId, templates],
  );

  async function generate() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const communication = await apiFetch<BookingCommunication>(
        `/bookings/${booking.id}/communications/generate`,
        {
          method: "POST",
          body: JSON.stringify({
            templateVersionId,
            recipient,
            customerAction: customerAction || undefined,
            additionalNotes: additionalNotes || undefined,
            documentIds,
          }),
        },
      );
      setSelected(communication);
      setMessage("Confirmation draft generated. Review every warning before sending.");
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Generation failed.");
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!selected || !window.confirm("Send this reviewed confirmation using the configured provider?"))
      return;
    setBusy(true);
    setError("");
    try {
      const updated = await apiFetch<BookingCommunication>(
        `/bookings/${booking.id}/communications/${selected.id}/send`,
        {
          method: "POST",
          body: JSON.stringify({ idempotencyKey: crypto.randomUUID(), confirm: true }),
        },
      );
      setSelected(updated);
      setMessage(
        updated.isMock
          ? "Mock send recorded. No customer email was delivered."
          : "Provider accepted the message; delivery is shown separately.",
      );
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Sending failed.");
    } finally {
      setBusy(false);
    }
  }

  async function mutate(path: string, method: "POST" | "PATCH", body: unknown) {
    setBusy(true);
    setError("");
    try {
      await apiFetch(path, { method, body: JSON.stringify(body) });
      setMessage("Booking communication review updated.");
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Update failed.");
    } finally {
      setBusy(false);
    }
  }

  function copyText() {
    if (selected) void navigator.clipboard.writeText(selected.textContent);
  }

  function printPreview() {
    if (!selected?.htmlContent) return;
    const url = URL.createObjectURL(
      new Blob([selected.htmlContent], { type: "text/html" }),
    );
    const popup = window.open(url, "_blank", "noopener,noreferrer");
    if (popup) window.setTimeout(() => popup.print(), 500);
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  return (
    <section className="mt-6 space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-950">Booking confirmation & communication</h2>
          <p className="mt-1 text-sm text-slate-600">
            Versioned customer confirmation drafts, evidence and communication history.
          </p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-bold ${workspace?.provider.state === "MOCK_ONLY" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"}`}>
          {workspace?.provider.state.replaceAll("_", " ") ?? "LOADING"}
        </span>
      </div>

      {workspace?.provider.state === "MOCK_ONLY" && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Development mock mode: messages are synthetic and are never sent to customers.
        </p>
      )}
      {workspace?.provider.provider === "MICROSOFT_GRAPH" && !workspace.provider.liveVerified && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          Microsoft Graph is configured but not authorized or live-verified. Sending is disabled.
        </p>
      )}
      {message && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {hasPermission("booking_confirmation.generate") && (
        <div className="grid gap-4 rounded-xl border border-slate-200 p-4 lg:grid-cols-2">
          <label className="text-sm font-medium">
            Approved template
            <select value={templateVersionId} onChange={(event) => setTemplateVersionId(event.target.value)} className={input}>
              <option value="">Select template version</option>
              {templates.map((template) =>
                template.versions.map((version) => (
                  <option key={version.id} value={version.id}>
                    {template.name} v{version.version} ({template.type.replaceAll("_", " ")} / {version.status})
                  </option>
                )),
              )}
            </select>
          </label>
          <label className="text-sm font-medium">
            Recipient
            <input type="email" value={recipient} onChange={(event) => setRecipient(event.target.value)} className={input} />
          </label>
          <label className="text-sm font-medium">
            Required customer action
            <textarea value={customerAction} onChange={(event) => setCustomerAction(event.target.value)} className={input} rows={3} />
          </label>
          <label className="text-sm font-medium">
            Additional customer-safe notes
            <textarea value={additionalNotes} onChange={(event) => setAdditionalNotes(event.target.value)} className={input} rows={3} />
          </label>
          <fieldset className="lg:col-span-2">
            <legend className="text-sm font-medium">Authorized booking attachments</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {booking.documents.map((document) => (
                <label key={document.id} className="flex items-center gap-2 rounded-lg border border-slate-200 p-2 text-sm">
                  <input type="checkbox" checked={documentIds.includes(document.id)} onChange={(event) => setDocumentIds((current) => event.target.checked ? [...current, document.id] : current.filter((id) => id !== document.id))} />
                  {document.fileName} <span className="text-slate-500">v{document.revisionNumber}</span>
                </label>
              ))}
              {!booking.documents.length && <p className="text-sm text-slate-500">No booking documents available.</p>}
            </div>
          </fieldset>
          <button disabled={busy || !templateVersionId || !recipient} onClick={() => void generate()} className="w-fit rounded-xl bg-cyan-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
            Generate reviewed draft
          </button>
          {selectedTemplate?.type === "DEPOSIT" && <p className="self-center text-sm font-medium text-amber-700">Internal draft only. Customer sending is disabled until wording is approved.</p>}
        </div>
      )}

      {selected && (
        <div className="space-y-3 rounded-xl border border-cyan-200 bg-cyan-50/30 p-4">
          <div className="flex flex-wrap justify-between gap-3">
            <div><p className="font-semibold">{selected.subject}</p><p className="text-xs text-slate-500">{selected.status} · {selected.deliveryStatus}</p></div>
            <div className="flex gap-2">
              <button onClick={copyText} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">Copy text</button>
              <button onClick={printPreview} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">Print</button>
              {selected.status === "DRAFT" && hasPermission("booking_confirmation.send") && (
                <button disabled={busy || !workspace?.provider.canSend} onClick={() => void send()} className="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Confirm & send</button>
              )}
            </div>
          </div>
          {selected.renderWarnings.length > 0 && <ul className="list-disc rounded-lg bg-amber-50 p-4 pl-8 text-sm text-amber-900">{selected.renderWarnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
          {selected.htmlContent && <iframe title="Sanitized booking confirmation preview" sandbox="" srcDoc={selected.htmlContent} className="h-96 w-full rounded-lg border border-slate-200 bg-white" />}
        </div>
      )}

      <div>
        <h3 className="font-semibold">Communication timeline</h3>
        <div className="mt-3 space-y-2">
          {workspace?.communications.map((item) => (
            <button key={item.id} onClick={() => setSelected(item)} className="block w-full rounded-xl border border-slate-200 p-3 text-left text-sm hover:border-cyan-300">
              <span className="font-semibold">{item.direction} · {item.subject}</span>
              <span className="ml-2 text-xs text-slate-500">{item.status} / {item.deliveryStatus}{item.isMock ? " / MOCK" : ""} · {new Date(item.sentAt ?? item.receivedAt ?? item.createdAt).toLocaleString("en-GB")}</span>
            </button>
          ))}
          {!workspace?.communications.length && <p className="text-sm text-slate-500">No communications recorded.</p>}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {hasPermission("customer_approval.review") && (
          <div className="rounded-xl border border-slate-200 p-4">
            <h3 className="font-semibold">Customer approval review</h3>
            <p className="mt-1 text-xs text-slate-500">A reply is evidence only; an authorized reviewer must record the outcome.</p>
            <select value={approvalStatus} onChange={(event) => setApprovalStatus(event.target.value)} className={input}>
              {["NOT_REQUESTED", "AWAITING_CUSTOMER_CONFIRMATION", "REPLY_RECEIVED", "REQUIRES_REVIEW", "CONFIRMED", "CHANGES_REQUESTED", "REJECTED"].map((value) => <option key={value}>{value}</option>)}
            </select>
            <select value={evidenceCommunicationId} onChange={(event) => setEvidenceCommunicationId(event.target.value)} className={input}>
              <option value="">No integrated reply evidence</option>
              {workspace?.communications.filter((item) => item.direction === "INBOUND" && item.status === "RECEIVED").map((item) => <option key={item.id} value={item.id}>{item.subject}</option>)}
            </select>
            <textarea value={approvalNotes} onChange={(event) => setApprovalNotes(event.target.value)} placeholder="Review or external evidence notes" rows={3} className={input} />
            <button disabled={busy || selected?.direction !== "OUTBOUND"} onClick={() => selected && void mutate(`/bookings/${booking.id}/customer-approvals`, "POST", { confirmationCommunicationId: selected.id, evidenceCommunicationId: evidenceCommunicationId || undefined, status: approvalStatus, notes: approvalNotes || undefined })} className="mt-3 rounded-lg bg-cyan-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Record reviewed status</button>
            <div className="mt-3 space-y-1 text-xs text-slate-600">{workspace?.approvals.map((approval) => <p key={approval.id}>{approval.status} · {new Date(approval.reviewedAt).toLocaleString("en-GB")}</p>)}</div>
          </div>
        )}

        {hasPermission("booking.checklist.evidence") && (
          <div className="rounded-xl border border-slate-200 p-4">
            <h3 className="font-semibold">Checklist evidence</h3>
            <select value={evidenceItemType} onChange={(event) => setEvidenceItemType(event.target.value)} className={input}>
              {["PAX_NAMES", "FLIGHT_DETAILS", "CANCELLATION_COST", "BAGGAGE_ALLOWANCE", "SPECIAL_REQUESTS_FLIGHT", "HOTELS", "SPECIAL_REQUESTS_HOTEL", "TRANSFERS", "TOURS", "SNIPS", "CALCULATIONS"].map((value) => <option key={value}>{value.replaceAll("_", " ")}</option>)}
            </select>
            <select value={evidenceDocumentId} onChange={(event) => setEvidenceDocumentId(event.target.value)} className={input}>
              <option value="">Select a booking document</option>
              {booking.documents.map((document) => <option key={document.id} value={document.id}>{document.fileName}</option>)}
            </select>
            <button disabled={busy || !evidenceDocumentId} onClick={() => void mutate(`/bookings/${booking.id}/checklist/${evidenceItemType}/evidence`, "POST", { documentId: evidenceDocumentId })} className="mt-3 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Link evidence</button>
            <p className="mt-3 text-xs text-slate-500">Evidence remains unverified until the checklist reviewer marks the item.</p>
          </div>
        )}

        {hasPermission("booking.protection.manage") && (
          <div className="rounded-xl border border-slate-200 p-4">
            <h3 className="font-semibold">Financial protection review</h3>
            <select value={protection.applicability} onChange={(event) => setProtection({ ...protection, applicability: event.target.value })} className={input}><option>UNKNOWN</option><option>APPLICABLE</option><option>NOT_APPLICABLE</option></select>
            <select value={protection.certificateStatus} onChange={(event) => setProtection({ ...protection, certificateStatus: event.target.value })} className={input}><option>PENDING</option><option>NOT_REQUIRED</option><option>REISSUE_REQUIRED</option><option>EXPIRED</option><option>CANCELLED</option></select>
            <input value={protection.certificateReference} onChange={(event) => setProtection({ ...protection, certificateReference: event.target.value })} placeholder="Certificate reference (manual)" className={input} />
            <textarea value={protection.notes} onChange={(event) => setProtection({ ...protection, notes: event.target.value })} placeholder="Compliance review notes" rows={3} className={input} />
            <button disabled={busy} onClick={() => void mutate(`/bookings/${booking.id}/protection`, "PATCH", { applicability: protection.applicability, certificateStatus: protection.certificateStatus, certificateReference: protection.certificateReference || undefined, notes: protection.notes || undefined })} className="mt-3 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold disabled:opacity-50">Save manual review</button>
            <p className="mt-3 text-xs text-slate-500">No certificate is issued automatically and no ATOL claim is inferred.</p>
          </div>
        )}
      </div>
    </section>
  );
}
