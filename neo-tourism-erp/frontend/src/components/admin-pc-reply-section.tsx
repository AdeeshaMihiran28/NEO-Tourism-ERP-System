"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { ApiError, apiFetch } from "@/lib/api/client";
import type { SalePerson } from "@/types/sale";

type ReplyStatus = "DRAFT" | "IN_REVIEW" | "FINALIZED" | "SUPERSEDED";

interface ChecklistSnapshot {
  itemType: string;
  state: string;
  isRequired: boolean;
  notes: string | null;
  reviewer: string | null;
  reviewedAt: string | null;
}

interface AdminPcReplySnapshot {
  generatedAt: string;
  sectionA: Record<string, unknown>;
  sectionB: Record<string, unknown>;
  sectionC: {
    amountReceived: string;
    balance: string;
    lastPaymentDate: string | null;
    payments: Array<Record<string, unknown>>;
  };
  sectionD: Array<Record<string, unknown>>;
  sectionE: Array<Record<string, unknown>>;
  sectionF: ChecklistSnapshot[];
  documentReferences: Array<{
    id: string;
    fileName: string;
    category: string;
    revisionNumber: number;
  }>;
}

interface AdminPcReply {
  id: string;
  version: number;
  status: ReplyStatus;
  snapshot: AdminPcReplySnapshot;
  notes: string | null;
  createdAt: string;
  finalizedAt: string | null;
  preparedBy: SalePerson;
  finalizedBy: SalePerson | null;
}

export function AdminPcReplySection({ bookingId }: { bookingId: string }) {
  const { hasPermission } = useAuth();
  const [replies, setReplies] = useState<AdminPcReply[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [notes, setNotes] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<AdminPcReply[]>(
        `/bookings/${bookingId}/admin-pc-replies`,
      );
      setReplies(data);
      setSelectedId((current) =>
        data.some((reply) => reply.id === current)
          ? current
          : (data[0]?.id ?? ""),
      );
      setError("");
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to load Admin PC Replies.",
      );
    }
  }, [bookingId]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const selected =
    replies.find((reply) => reply.id === selectedId) ?? replies[0];

  async function mutate(path: string, body?: Record<string, string>) {
    setBusy(true);
    try {
      await apiFetch(path, {
        method:
          selected &&
          path === `/bookings/${bookingId}/admin-pc-replies/${selected.id}`
            ? "PATCH"
            : "POST",
        ...(body && { body: JSON.stringify(body) }),
      });
      setMessage("Admin PC Reply updated.");
      setError("");
      await load();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "Unable to update reply.",
      );
      setMessage("");
    } finally {
      setBusy(false);
    }
  }

  const canEdit = hasPermission("admin.pc_reply.edit");
  const canFinalize = hasPermission("admin.pc_reply.finalize");

  return (
    <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-950">
            Admin Payment Card Reply
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Versioned operational and financial handover returned to Sales.
          </p>
        </div>
        {canEdit &&
          !replies.some(
            (reply) => reply.status === "DRAFT" || reply.status === "IN_REVIEW",
          ) && (
            <button
              disabled={busy}
              onClick={() =>
                void mutate(`/bookings/${bookingId}/admin-pc-replies`, {})
              }
              className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Create reply
            </button>
          )}
      </div>

      {error && (
        <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          {message}
        </p>
      )}

      {!selected ? (
        <p className="mt-5 text-sm text-slate-500">
          No Admin PC Reply exists yet.
        </p>
      ) : (
        <div className="mt-5 space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={selected.id}
              onChange={(event) => {
                setSelectedId(event.target.value);
                setNotes(null);
              }}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {replies.map((reply) => (
                <option key={reply.id} value={reply.id}>
                  Version {reply.version} · {reply.status.replaceAll("_", " ")}
                </option>
              ))}
            </select>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700">
              {selected.status.replaceAll("_", " ")}
            </span>
            <span className="text-xs text-slate-500">
              Prepared by {selected.preparedBy.firstName}{" "}
              {selected.preparedBy.lastName}
            </span>
          </div>

          {selected.status === "DRAFT" && canEdit && (
            <div className="rounded-xl border border-slate-200 p-4">
              <label className="text-sm font-semibold">
                Admin notes
                <textarea
                  value={notes ?? selected.notes ?? ""}
                  onChange={(event) => setNotes(event.target.value)}
                  className="mt-2 min-h-24 w-full rounded-lg border border-slate-300 p-3 font-normal"
                />
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  disabled={busy}
                  onClick={() =>
                    void mutate(
                      `/bookings/${bookingId}/admin-pc-replies/${selected.id}`,
                      { notes: notes ?? selected.notes ?? "" },
                    )
                  }
                  className="rounded-lg border border-emerald-300 px-3 py-2 text-sm font-semibold text-emerald-800"
                >
                  Save notes
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    void mutate(
                      `/bookings/${bookingId}/admin-pc-replies/${selected.id}/review`,
                    )
                  }
                  className="rounded-lg bg-cyan-700 px-3 py-2 text-sm font-semibold text-white"
                >
                  Submit for review
                </button>
              </div>
            </div>
          )}

          {selected.status === "IN_REVIEW" && canFinalize && (
            <button
              disabled={busy}
              onClick={() =>
                void mutate(
                  `/bookings/${bookingId}/admin-pc-replies/${selected.id}/finalize`,
                )
              }
              className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white"
            >
              Validate checklist and finalize
            </button>
          )}

          {(selected.status === "FINALIZED" ||
            selected.status === "SUPERSEDED") &&
            canEdit && (
              <button
                disabled={busy}
                onClick={() => {
                  const reason = window.prompt(
                    "Reason for creating a new revision:",
                  );
                  if (reason?.trim())
                    void mutate(
                      `/bookings/${bookingId}/admin-pc-replies/${selected.id}/revise`,
                      { reason: reason.trim() },
                    );
                }}
                className="rounded-lg border border-cyan-300 px-3 py-2 text-sm font-semibold text-cyan-800"
              >
                Create revision
              </button>
            )}

          <div className="grid gap-4 xl:grid-cols-2">
            <SnapshotCard
              title="A · Booking Information"
              values={selected.snapshot.sectionA}
            />
            <SnapshotCard
              title="B · Profit Information"
              values={selected.snapshot.sectionB}
            />
            <SnapshotCard
              title="C · Payment-in Status"
              values={selected.snapshot.sectionC}
            />
            <SnapshotCard
              title="D · Payment-out Status"
              values={{ suppliers: selected.snapshot.sectionD }}
            />
            <SnapshotCard
              title="E · Product Summary"
              values={{ products: selected.snapshot.sectionE }}
            />
            <div className="rounded-xl border border-slate-200 p-4">
              <h3 className="font-semibold">F · Admin Checklist</h3>
              <div className="mt-3 divide-y divide-slate-100 text-sm">
                {selected.snapshot.sectionF.map((item) => (
                  <div
                    key={item.itemType}
                    className="grid gap-1 py-2 sm:grid-cols-3"
                  >
                    <span>{item.itemType.replaceAll("_", " ")}</span>
                    <span className="font-semibold">
                      {item.state.replaceAll("_", " ")}
                    </span>
                    <span className="text-slate-500">{item.notes ?? "—"}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-4">
            <h3 className="font-semibold">Documents and tickets</h3>
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              {selected.snapshot.documentReferences.length ? (
                selected.snapshot.documentReferences.map((document) => (
                  <span
                    key={document.id}
                    className="rounded-full bg-slate-100 px-3 py-1.5"
                  >
                    {document.fileName} ·{" "}
                    {document.category.replaceAll("_", " ")} · r
                    {document.revisionNumber}
                  </span>
                ))
              ) : (
                <span className="text-slate-500">
                  No document references recorded.
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function SnapshotCard({
  title,
  values,
}: {
  title: string;
  values: Record<string, unknown>;
}) {
  return (
    <div className="rounded-xl border border-slate-200 p-4">
      <h3 className="font-semibold">{title}</h3>
      <dl className="mt-3 space-y-2 text-sm">
        {Object.entries(values).map(([label, value]) => (
          <div key={label} className="grid gap-1 sm:grid-cols-[11rem_1fr]">
            <dt className="text-slate-500">
              {label.replaceAll(/([A-Z])/g, " $1")}
            </dt>
            <dd className="break-words font-medium">{formatValue(value)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) {
    if (!value.length) return "—";
    if (value.every((item) => typeof item === "string"))
      return value.join(", ");
    return value
      .map((item) =>
        typeof item === "object" && item !== null
          ? Object.entries(item)
              .filter(
                ([, nested]) =>
                  nested !== null && nested !== undefined && nested !== "",
              )
              .map(([key, nested]) => `${key}: ${formatValue(nested)}`)
              .join(" · ")
          : String(item),
      )
      .join(" | ");
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value).replaceAll("_", " ");
}
