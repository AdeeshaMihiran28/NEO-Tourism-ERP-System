"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { ApiError, apiFetch } from "@/lib/api/client";
import type { BookingTemplate, BookingTemplateType } from "@/types/booking-confirmation";

const input = "mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm";
const placeholders = [
  "customerName", "bookingReference", "agentName", "agentTeam", "companyName",
  "passengerTable", "passengerText", "itineraryHtml", "itineraryText", "rawGdsText",
  "servicesHtml", "servicesText", "bookingStatus", "ticketStatus", "paymentStatus",
  "customerConfirmationStatus", "priceSummaryHtml", "priceSummaryText",
  "paymentInstructions", "financialProtection", "travelRequirements", "customerAction",
  "additionalNotes", "agentSignature",
];

export function BookingTemplateManager() {
  const { hasPermission } = useAuth();
  const [templates, setTemplates] = useState<BookingTemplate[]>([]);
  const [form, setForm] = useState({
    name: "", type: "FULL_PAYMENT" as BookingTemplateType,
    subjectTemplate: "Booking confirmation {{bookingReference}}",
    htmlTemplate: "<p>Dear {{customerName}},</p><p>{{customerAction}}</p>{{passengerTable}}{{itineraryHtml}}{{priceSummaryHtml}}<p>{{financialProtection}}</p><p>{{agentSignature}}</p>",
    textTemplate: "Dear {{customerName}},\n\n{{customerAction}}\n\n{{passengerText}}\n\n{{itineraryText}}\n\n{{priceSummaryText}}\n\n{{financialProtection}}\n\n{{agentSignature}}",
  });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setTemplates(await apiFetch<BookingTemplate[]>("/booking-confirmations/templates?activeOnly=false"));
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Unable to load templates.");
    }
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  async function request(path: string, method: "POST" | "PATCH", body?: unknown) {
    setBusy(true); setError(""); setMessage("");
    try {
      await apiFetch(path, {
        method,
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      setMessage("Template history updated.");
      await load();
      return true;
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "Template update failed.");
      return false;
    } finally { setBusy(false); }
  }

  if (!hasPermission("booking_template.manage"))
    return <main className="p-12 text-amber-800">You do not have permission to manage templates.</main>;

  return (
    <main className="mx-auto max-w-7xl px-5 py-8 sm:px-8">
      <header><p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">Admin & Operations</p><h1 className="mt-2 text-3xl font-semibold">Communication templates</h1><p className="mt-2 text-slate-600">Draft, validate and approve immutable booking-confirmation versions.</p></header>
      {message && <p className="mt-5 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <details className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <summary className="cursor-pointer font-semibold">Create template</summary>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="text-sm font-medium">Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={input} /></label>
          <label className="text-sm font-medium">Type<select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as BookingTemplateType })} className={input}><option>FULL_PAYMENT</option><option>DEPOSIT</option></select></label>
          <label className="text-sm font-medium md:col-span-2">Subject<input value={form.subjectTemplate} onChange={(e) => setForm({ ...form, subjectTemplate: e.target.value })} className={input} /></label>
          <label className="text-sm font-medium">HTML<textarea rows={12} value={form.htmlTemplate} onChange={(e) => setForm({ ...form, htmlTemplate: e.target.value })} className={input} /></label>
          <label className="text-sm font-medium">Plain text<textarea rows={12} value={form.textTemplate} onChange={(e) => setForm({ ...form, textTemplate: e.target.value })} className={input} /></label>
          <p className="text-xs text-slate-500 md:col-span-2">Approved placeholders: {placeholders.map((value) => `{{${value}}}`).join(", ")}</p>
          <button disabled={busy || !form.name.trim()} onClick={() => void request("/booking-confirmations/templates", "POST", form)} className="w-fit rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Create draft v1</button>
        </div>
      </details>
      <div className="mt-6 space-y-4">
        {templates.map((template) => (
          <section key={template.id} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">{template.name}</h2><p className="text-xs text-slate-500">{template.type.replaceAll("_", " ")} · {template.isActive ? "ACTIVE" : "INACTIVE"}</p></div><button disabled={busy} onClick={() => void request(`/booking-confirmations/templates/${template.id}`, "PATCH", { isActive: !template.isActive })} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold">{template.isActive ? "Deactivate" : "Activate"}</button></div>
            <div className="mt-4 space-y-2">{template.versions.map((version) => <div key={version.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 text-sm"><span>Version {version.version} · {version.status} · {new Date(version.createdAt).toLocaleString("en-GB")}</span>{version.status === "DRAFT" && hasPermission("booking_template.approve") && <button disabled={busy} onClick={() => void request(`/booking-confirmations/templates/${template.id}/versions/${version.id}/approve`, "POST")} className="rounded-lg bg-cyan-700 px-3 py-2 text-xs font-semibold text-white">Approve version</button>}</div>)}</div>
            {template.versions[0] && (
              <TemplateVersionForm
                template={template}
                busy={busy}
                onCreate={(body) =>
                  request(
                    `/booking-confirmations/templates/${template.id}/versions`,
                    "POST",
                    body,
                  )
                }
              />
            )}
          </section>
        ))}
      </div>
    </main>
  );
}

function TemplateVersionForm({
  template,
  busy,
  onCreate,
}: {
  template: BookingTemplate;
  busy: boolean;
  onCreate: (body: {
    subjectTemplate: string;
    htmlTemplate: string;
    textTemplate: string;
  }) => Promise<boolean>;
}) {
  const latest = template.versions[0];
  const [draft, setDraft] = useState({
    subjectTemplate: latest.subjectTemplate,
    htmlTemplate: latest.htmlTemplate,
    textTemplate: latest.textTemplate,
  });
  return (
    <details className="mt-4 border-t border-slate-100 pt-4">
      <summary className="cursor-pointer text-sm font-semibold text-cyan-800">
        Create revised draft version
      </summary>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <label className="text-sm md:col-span-2">
          Subject
          <input
            value={draft.subjectTemplate}
            onChange={(event) =>
              setDraft({ ...draft, subjectTemplate: event.target.value })
            }
            className={input}
          />
        </label>
        <label className="text-sm">
          HTML
          <textarea
            rows={9}
            value={draft.htmlTemplate}
            onChange={(event) =>
              setDraft({ ...draft, htmlTemplate: event.target.value })
            }
            className={input}
          />
        </label>
        <label className="text-sm">
          Plain text
          <textarea
            rows={9}
            value={draft.textTemplate}
            onChange={(event) =>
              setDraft({ ...draft, textTemplate: event.target.value })
            }
            className={input}
          />
        </label>
        <button
          disabled={busy}
          onClick={() => void onCreate(draft)}
          className="w-fit rounded-xl border border-cyan-300 px-4 py-2 text-sm font-semibold text-cyan-800 disabled:opacity-50"
        >
          Save as new draft version
        </button>
      </div>
    </details>
  );
}
