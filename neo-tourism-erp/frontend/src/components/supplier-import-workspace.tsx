"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiDownload, ApiError, apiFetch } from "@/lib/api/client";
import type {
  AcceptedSupplierImportField,
  SupplierImportCandidate,
  SupplierImportDetail,
  SupplierImportStatus,
  SupplierImportSummary,
  SupplierOption,
} from "@/types/supplier-import";

const acceptedFieldOptions: Array<{
  value: AcceptedSupplierImportField;
  label: string;
}> = [
  { value: "SUPPLIER_REFERENCE", label: "Supplier reference" },
  { value: "IBE_REFERENCE", label: "IBE reference" },
  { value: "AIRLINE_PNR", label: "Airline PNR" },
  { value: "ITINERARY", label: "Flight itinerary" },
  { value: "REPORTED_AMOUNT", label: "Provisional reported amount" },
  { value: "TICKETS", label: "E-ticket records" },
  { value: "DOCUMENTS", label: "Private documents" },
];

const statusStyles: Record<SupplierImportStatus, string> = {
  PENDING_REVIEW: "border-amber-200 bg-amber-50 text-amber-800",
  MATCHED: "border-cyan-200 bg-cyan-50 text-cyan-800",
  UNMATCHED: "border-slate-200 bg-slate-100 text-slate-700",
  CONFLICT_DETECTED: "border-red-200 bg-red-50 text-red-700",
  APPROVED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  IMPORTED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  REJECTED: "border-red-200 bg-red-50 text-red-700",
  FAILED: "border-red-200 bg-red-50 text-red-700",
  DUPLICATE: "border-violet-200 bg-violet-50 text-violet-700",
};

function readable(value: string) {
  return value.replaceAll("_", " ").toLowerCase().replace(/^./, (letter) => letter.toUpperCase());
}

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleString() : "—";
}

function fileSize(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function StatusBadge({ status }: { status: SupplierImportStatus }) {
  return (
    <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${statusStyles[status]}`}>
      {readable(status)}
    </span>
  );
}

export function SupplierImportWorkspace() {
  const [history, setHistory] = useState<SupplierImportSummary[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [selected, setSelected] = useState<SupplierImportDetail | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [referenceYear, setReferenceYear] = useState(String(new Date().getFullYear()));
  const [sourceText, setSourceText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [bookingId, setBookingId] = useState("");
  const [bookingSupplierId, setBookingSupplierId] = useState("");
  const [acceptedFields, setAcceptedFields] = useState<AcceptedSupplierImportField[]>([]);
  const [ticketPassengers, setTicketPassengers] = useState<Record<string, string>>({});
  const [reviewNotes, setReviewNotes] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadDetail = useCallback(async (id: string) => {
    const item = await apiFetch<SupplierImportDetail>(`/supplier-imports/${id}`);
    setSelected(item);
    setSelectedId(id);
    const currentCandidate = item.booking
      ? item.candidates.find((candidate) => candidate.bookingId === item.booking?.id)
      : undefined;
    setBookingId(currentCandidate?.bookingId ?? item.booking?.id ?? "");
    setBookingSupplierId(item.bookingSupplier?.id ?? "");
    setAcceptedFields([]);
    setTicketPassengers({});
    setReviewNotes(item.reviewNotes ?? "");
    setRejectReason("");
  }, []);

  const loadHistory = useCallback(async () => {
    const query = new URLSearchParams({ limit: "100" });
    if (statusFilter) query.set("status", statusFilter);
    const rows = await apiFetch<SupplierImportSummary[]>(`/supplier-imports?${query}`);
    setHistory(rows);
    return rows;
  }, [statusFilter]);

  useEffect(() => {
    void Promise.all([
      loadHistory(),
      apiFetch<SupplierOption[]>("/supplier-imports/suppliers").then(setSuppliers),
    ]).catch((caught: unknown) => {
      setError(caught instanceof ApiError ? caught.message : "Unable to load supplier imports.");
    });
  }, [loadHistory]);

  const candidate = useMemo(
    () => selected?.candidates.find((item) => item.bookingId === bookingId) ?? null,
    [bookingId, selected],
  );

  async function refresh(id = selectedId) {
    const rows = await loadHistory();
    if (id) await loadDetail(id);
    else if (rows[0]) await loadDetail(rows[0].id);
  }

  async function createTextImport() {
    if (!sourceText.trim()) {
      setError("Paste the supplier email or confirmation text first.");
      return;
    }
    await createImport(() =>
      apiFetch<{ duplicate: boolean; import: { id: string } }>("/supplier-imports/text", {
        method: "POST",
        body: JSON.stringify({
          content: sourceText,
          supplierId: supplierId || undefined,
          referenceYear: Number(referenceYear),
        }),
      }),
    );
  }

  async function createFileImport() {
    if (!files.length) {
      setError("Select an EML, PDF or supported image first.");
      return;
    }
    const body = new FormData();
    for (const file of files) body.append("files", file);
    if (supplierId) body.set("supplierId", supplierId);
    body.set("referenceYear", referenceYear);
    await createImport(() =>
      apiFetch<{ duplicate: boolean; import: { id: string } }>("/supplier-imports/files", {
        method: "POST",
        body,
      }),
    );
  }

  async function createImport(
    action: () => Promise<{ duplicate: boolean; import: { id: string } }>,
  ) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await action();
      setMessage(
        result.duplicate
          ? "This exact supplier source was already imported. The existing review is open."
          : "Supplier source parsed and saved for review.",
      );
      setFiles([]);
      await refresh(result.import.id);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Unable to create supplier import.");
    } finally {
      setBusy(false);
    }
  }

  function selectCandidate(item: SupplierImportCandidate) {
    setBookingId(item.bookingId);
    const sameSupplier = item.suppliers.find((supplier) => supplier.supplierId === selected?.supplier?.id);
    setBookingSupplierId(sameSupplier?.id ?? item.suppliers[0]?.id ?? "");
    setTicketPassengers({});
  }

  function toggleField(field: AcceptedSupplierImportField) {
    setAcceptedFields((current) =>
      current.includes(field) ? current.filter((item) => item !== field) : [...current, field],
    );
  }

  async function approve() {
    if (!selected || !bookingId) {
      setError("Select the correct Booking Folder before applying data.");
      return;
    }
    if (!acceptedFields.length) {
      setError("Select at least one extracted field to apply.");
      return;
    }
    const ticketPassengerMatches = selected.extraction.tickets
      .map((ticket) => ({
        ticketNumber: ticket.ticketNumber,
        passengerId: ticketPassengers[ticket.ticketNumber],
      }))
      .filter((item): item is { ticketNumber: string; passengerId: string } => Boolean(item.passengerId));
    if (
      acceptedFields.includes("TICKETS") &&
      ticketPassengerMatches.length !== selected.extraction.tickets.length
    ) {
      setError("Match every e-ticket to a Booking passenger before applying ticket records.");
      return;
    }
    await reviewAction(async () => {
      await apiFetch(`/supplier-imports/${selected.id}/approve`, {
        method: "POST",
        body: JSON.stringify({
          bookingId,
          bookingSupplierId: bookingSupplierId || null,
          acceptedFields,
          ticketPassengerMatches,
          reviewNotes: reviewNotes || undefined,
        }),
      });
      setMessage("Reviewed supplier data applied. Original Sales data remains unchanged.");
    });
  }

  async function reject() {
    if (!selected || !rejectReason.trim()) {
      setError("Enter a rejection reason.");
      return;
    }
    await reviewAction(async () => {
      await apiFetch(`/supplier-imports/${selected.id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: rejectReason }),
      });
      setMessage("Supplier import rejected with its history preserved.");
    });
  }

  async function reviewAction(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      await refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Unable to complete review.");
    } finally {
      setBusy(false);
    }
  }

  async function downloadAttachment(id: string, name: string) {
    if (!selected) return;
    try {
      const blob = await apiDownload(`/supplier-imports/${selected.id}/attachments/${id}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Unable to download attachment.");
    }
  }

  const extraction = selected?.extraction;
  const existingSupplier = candidate?.suppliers.find((item) => item.id === bookingSupplierId);

  return (
    <div className="mt-7 space-y-6">
      {(error || message) && (
        <p className={`rounded-xl border p-3 text-sm ${error ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>
          {error || message}
        </p>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-950">Import supplier confirmation</h2>
            <p className="mt-1 text-sm text-slate-600">
              Paste text or upload one EML with optional PDF/image attachments. MSG files require manual conversion to EML.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <select className="rounded-xl border border-slate-300 px-3 py-2 text-sm" value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
              <option value="">Detect existing supplier</option>
              {suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
            </select>
            <input aria-label="Reference year" className="w-28 rounded-xl border border-slate-300 px-3 py-2 text-sm" min="2000" max="2100" type="number" value={referenceYear} onChange={(event) => setReferenceYear(event.target.value)} />
          </div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div>
            <label className="text-sm font-semibold text-slate-700" htmlFor="supplier-source-text">Pasted supplier email/text</label>
            <textarea id="supplier-source-text" className="mt-2 min-h-44 w-full rounded-xl border border-slate-300 p-3 text-sm" placeholder="Paste the full supplier email or confirmation text…" value={sourceText} onChange={(event) => setSourceText(event.target.value)} />
            <button className="mt-3 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} onClick={() => void createTextImport()} type="button">Parse pasted text</button>
          </div>
          <div>
            <span className="text-sm font-semibold text-slate-700">EML and supporting files</span>
            <label className="mt-2 flex min-h-44 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); setFiles(Array.from(event.dataTransfer.files).slice(0, 6)); }}>
              <span className="font-semibold text-slate-800">Drop files here or browse</span>
              <span className="mt-1 text-sm text-slate-500">Up to 6 files, 10 MB each. EML, PDF, PNG, JPG or WEBP.</span>
              <input className="sr-only" type="file" multiple accept=".eml,.pdf,.png,.jpg,.jpeg,.webp,message/rfc822,application/pdf,image/png,image/jpeg,image/webp" onChange={(event) => setFiles(Array.from(event.target.files ?? []).slice(0, 6))} />
            </label>
            {files.length > 0 && <p className="mt-2 text-sm text-slate-600">{files.map((file) => file.name).join(", ")}</p>}
            <button className="mt-3 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} onClick={() => void createFileImport()} type="button">Upload and parse</button>
          </div>
        </div>
      </section>

      <section className="grid gap-5 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 p-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold text-slate-950">Import history</h2>
              <select aria-label="Status filter" className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="">All statuses</option>
                {Object.keys(statusStyles).map((status) => <option key={status} value={status}>{readable(status)}</option>)}
              </select>
            </div>
          </div>
          <div className="max-h-[760px] divide-y divide-slate-100 overflow-y-auto">
            {history.length === 0 && <p className="p-5 text-sm text-slate-500">No supplier imports found.</p>}
            {history.map((item) => (
              <button key={item.id} type="button" onClick={() => void loadDetail(item.id)} className={`w-full p-4 text-left transition hover:bg-slate-50 ${selectedId === item.id ? "bg-emerald-50" : ""}`}>
                <div className="flex items-start justify-between gap-2"><span className="font-semibold text-slate-900">{item.supplierName ?? item.sourceFileName ?? "Supplier import"}</span><StatusBadge status={item.status} /></div>
                <p className="mt-2 text-sm text-slate-600">{item.booking?.folderNumber ?? item.supplierBookingReference ?? item.airlinePnr ?? "Not matched"}</p>
                <p className="mt-1 text-xs text-slate-400">{formatDate(item.importedAt)}</p>
              </button>
            ))}
          </div>
        </div>

        <div className="min-w-0 space-y-5">
          {!selected && <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-slate-500">Select an import to review extracted data and choose the correct Booking Folder.</div>}
          {selected && extraction && (
            <>
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><h2 className="text-lg font-semibold text-slate-950">Review extracted supplier data</h2><p className="mt-1 text-sm text-slate-600">{selected.parserAdapter} parser {selected.parserVersion} · imported by {selected.importedBy.firstName} {selected.importedBy.lastName}</p></div>
                  <StatusBadge status={selected.status} />
                </div>
                <div className="mt-5 overflow-hidden rounded-xl border border-slate-200">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Field</th><th className="px-4 py-3">Extracted</th><th className="px-4 py-3">Selected booking</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {[
                        ["Supplier", extraction.supplierName, existingSupplier?.name],
                        ["Supplier reference", extraction.supplierBookingReference, existingSupplier?.reference],
                        ["IBE reference", extraction.ibeReference, candidate?.matches.find((item) => item.startsWith("IBE")) ? "Exact match" : null],
                        ["Airline PNR", extraction.airlinePnr, candidate?.matches.find((item) => item.startsWith("Airline")) ? "Exact match" : null],
                        ["Passenger(s)", extraction.passengers.map((item) => `${item.firstName} ${item.lastName}`).join(", "), candidate?.passengers.map((item) => item.name).join(", ")],
                        ["Reported amount", extraction.reportedAmount ? `${extraction.reportedCurrency ?? ""} ${extraction.reportedAmount} (provisional)` : null, "Not a verified payment/cost"],
                      ].map(([label, imported, current]) => <tr key={label}><th className="px-4 py-3 font-medium text-slate-700">{label}</th><td className="px-4 py-3 text-slate-950">{imported || "Not supplied"}</td><td className="px-4 py-3 text-slate-600">{current || "No existing value"}</td></tr>)}
                    </tbody>
                  </table>
                </div>
                {(selected.warnings.length > 0 || extraction.warnings.length > 0) && <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{[...selected.warnings, ...extraction.warnings].map((warning) => <p key={warning}>• {warning}</p>)}</div>}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="font-semibold text-slate-950">Booking Folder candidates</h3>
                <p className="mt-1 text-sm text-slate-600">Candidates are suggestions only. A reviewer must choose; no folder is created automatically.</p>
                <div className="mt-4 space-y-3">
                  {selected.candidates.length === 0 && <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No candidate found. Resolve the Booking Folder before importing.</p>}
                  {selected.candidates.map((item) => (
                    <button key={item.bookingId} type="button" onClick={() => selectCandidate(item)} className={`w-full rounded-xl border p-4 text-left ${bookingId === item.bookingId ? "border-emerald-500 bg-emerald-50" : "border-slate-200 hover:border-slate-300"}`}>
                      <div className="flex flex-wrap items-start justify-between gap-2"><div><span className="font-semibold text-slate-950">{item.folderNumber}</span><span className="ml-2 text-sm text-slate-600">{item.customer}</span></div><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">Match score {item.score}</span></div>
                      <p className="mt-2 text-sm text-emerald-700">{item.matches.join(" · ") || "No exact identifiers"}</p>
                      {item.conflicts.length > 0 && <p className="mt-1 text-sm text-red-700">{item.conflicts.join(" · ")}</p>}
                    </button>
                  ))}
                </div>
                {candidate && <label className="mt-4 block text-sm font-semibold text-slate-700">Product / supplier record<select className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2 font-normal" value={bookingSupplierId} onChange={(event) => setBookingSupplierId(event.target.value)}><option value="">Booking-level only</option>{candidate.suppliers.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.description ?? "Product"}</option>)}</select></label>}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="font-semibold text-slate-950">Apply reviewed fields</h3>
                <p className="mt-1 text-sm text-slate-600">Only checked values are copied. Finalized Admin PC Replies and original Sales Payment Card data are never changed.</p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {acceptedFieldOptions.map((field) => <label key={field.value} className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm"><input type="checkbox" checked={acceptedFields.includes(field.value)} onChange={() => toggleField(field.value)} />{field.label}</label>)}
                </div>
                {acceptedFields.includes("TICKETS") && extraction.tickets.length > 0 && <div className="mt-4 rounded-xl border border-slate-200 p-4"><h4 className="text-sm font-semibold">Passenger mapping for e-tickets</h4><div className="mt-3 space-y-3">{extraction.tickets.map((ticket) => <label key={ticket.ticketNumber} className="grid gap-2 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-center"><span>{ticket.ticketNumber} · {ticket.passengerName ?? "Passenger not identified"}</span><select className="rounded-lg border border-slate-300 px-3 py-2" value={ticketPassengers[ticket.ticketNumber] ?? ""} onChange={(event) => setTicketPassengers((current) => ({ ...current, [ticket.ticketNumber]: event.target.value }))}><option value="">Select Booking passenger</option>{candidate?.passengers.map((passenger) => <option key={passenger.id} value={passenger.id}>{passenger.name}</option>)}</select></label>)}</div></div>}
                <label className="mt-4 block text-sm font-semibold text-slate-700">Review notes<textarea className="mt-2 min-h-20 w-full rounded-xl border border-slate-300 p-3 font-normal" value={reviewNotes} onChange={(event) => setReviewNotes(event.target.value)} /></label>
                <div className="mt-4 flex flex-wrap gap-3"><button type="button" disabled={busy || selected.status === "IMPORTED"} onClick={() => void approve()} className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Approve selected fields</button></div>
              </section>

              <section className="grid gap-5 lg:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h3 className="font-semibold text-slate-950">Attachments</h3><div className="mt-3 space-y-2">{selected.attachments.length === 0 && <p className="text-sm text-slate-500">No files attached.</p>}{selected.attachments.map((item) => <button type="button" key={item.id} onClick={() => void downloadAttachment(item.id, item.fileName)} className="flex w-full items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-left text-sm hover:bg-slate-50"><span><strong>{item.fileName}</strong><span className="ml-2 text-slate-500">{readable(item.kind)}</span></span><span className="text-slate-500">{fileSize(item.fileSize)}</span></button>)}</div></div>
                <div className="rounded-2xl border border-red-200 bg-white p-5 shadow-sm"><h3 className="font-semibold text-slate-950">Reject import</h3><p className="mt-1 text-sm text-slate-600">The source and audit history remain available.</p><textarea className="mt-3 min-h-20 w-full rounded-xl border border-slate-300 p-3 text-sm" placeholder="Required rejection reason" value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} /><button type="button" disabled={busy || selected.status === "IMPORTED"} onClick={() => void reject()} className="mt-3 rounded-xl border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-50">Reject import</button></div>
              </section>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
