"use client";

import Link from "next/link";
import {
  FormEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useAuth } from "@/components/auth-provider";
import { ApiError, apiFetch } from "@/lib/api/client";
import {
  leadStatusLabel,
  type LeadListResponse,
  type LeadSummary,
} from "@/types/lead";

interface LeadUpdates {
  changed: boolean;
  cursor: string;
}

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Colombo",
});

function formatDate(value: string | null) {
  return value ? dateTime.format(new Date(value)) : "—";
}

function LeadCard({
  lead,
  live,
  canViewCustomer,
  canClaim,
  claiming,
  onClaim,
  onDoubleClaim,
}: {
  lead: LeadSummary;
  live: boolean;
  canViewCustomer: boolean;
  canClaim: boolean;
  claiming: boolean;
  onClaim: (id: string) => void;
  onDoubleClaim: (id: string) => void;
}) {
  const customerName = `${lead.customer.firstName} ${lead.customer.lastName}`;
  return (
    <article
      onDoubleClick={(event: ReactMouseEvent<HTMLElement>) => {
        if (!live || !canClaim || claiming) return;
        if ((event.target as Element).closest("a, button, input, select, textarea")) return;
        onDoubleClaim(lead.id);
      }}
      title={live && canClaim ? "Double-click to take this lead" : undefined}
      className={`rounded-xl border border-slate-200 bg-white p-4 shadow-sm ${live && canClaim ? "cursor-pointer select-none" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate font-semibold text-slate-950">
            {canViewCustomer ? (
              <Link
                href={`/customers/${lead.customer.id}`}
                className="hover:text-cyan-700"
              >
                {customerName}
              </Link>
            ) : (
              customerName
            )}
          </h3>
          <p className="mt-1 font-mono text-[11px] text-slate-400">
            {lead.id.slice(0, 8).toUpperCase()}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800">
          {leadStatusLabel(lead.status)}
        </span>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
        <div>
          <dt className="text-slate-500">Received</dt>
          <dd className="mt-1 font-medium text-slate-800">
            {formatDate(lead.receivedAt ?? lead.createdAt)}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Marketing Medium</dt>
          <dd className="mt-1 font-medium text-slate-800">
            {lead.source ?? "—"}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Destination</dt>
          <dd className="mt-1 font-medium text-slate-800">
            {lead.destination ?? "Not set"}
          </dd>
        </div>
        <div>
          <dt className="text-slate-500">Next follow-up</dt>
          <dd className="mt-1 font-medium text-slate-800">
            {formatDate(lead.nextActionAt)}
          </dd>
        </div>
      </dl>

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
        <Link
          href={`/leads/${lead.id}`}
          className="text-xs font-semibold text-cyan-700 hover:text-cyan-900"
        >
          Open Lead →
        </Link>
        {live && (
          <button
            type="button"
            disabled={!canClaim || claiming}
            onClick={() => onClaim(lead.id)}
            className="rounded-lg bg-cyan-700 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {claiming ? "Taking…" : "Take Lead"}
          </button>
        )}
      </div>
    </article>
  );
}

export default function LiveLeadsPage() {
  const { hasPermission } = useAuth();
  const [liveResult, setLiveResult] = useState<LeadListResponse | null>(null);
  const [myResult, setMyResult] = useState<LeadListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const claimingIds = useRef(new Set<string>());
  const [connection, setConnection] = useState<
    "connecting" | "live" | "reconnecting"
  >("connecting");
  const [draftSearch, setDraftSearch] = useState("");
  const [draftSource, setDraftSource] = useState("");
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);
    const params = new URLSearchParams({ page: "1", limit: "50" });
    if (search) params.set("search", search);
    if (source) params.set("source", source);
    try {
      const [live, mine] = await Promise.all([
        apiFetch<LeadListResponse>(`/leads/live?${params}`),
        apiFetch<LeadListResponse>(`/leads/my?${params}`),
      ]);
      setLiveResult(live);
      setMyResult(mine);
      setError("");
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to load the Sales Leads dashboard.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [search, source]);

  useEffect(() => {
    if (!hasPermission("lead.view")) {
      Promise.resolve().then(() => setLoading(false));
      return;
    }
    let cancelled = false;
    let cursor = "1970-01-01T00:00:00.000Z";
    let polling = false;

    void Promise.resolve()
      .then(() => load(true))
      .then(async () => {
      try {
        const initial = await apiFetch<LeadUpdates>(
          `/leads/updates?since=${encodeURIComponent(cursor)}`,
        );
        if (!cancelled) {
          cursor = initial.cursor;
          setConnection("live");
        }
      } catch {
        if (!cancelled) setConnection("reconnecting");
      }
      });

    const poll = window.setInterval(() => {
      if (polling || cancelled) return;
      polling = true;
      void apiFetch<LeadUpdates>(
        `/leads/updates?since=${encodeURIComponent(cursor)}`,
      )
        .then(async (update) => {
          cursor = update.cursor;
          setConnection("live");
          if (update.changed) await load();
        })
        .catch(() => setConnection("reconnecting"))
        .finally(() => {
          polling = false;
        });
    }, 5_000);
    const fallback = window.setInterval(() => void load(), 30_000);

    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.clearInterval(fallback);
    };
  }, [hasPermission, load]);

  function moveClaimedLead(claimed: LeadSummary) {
    setLiveResult((current) => {
      if (!current) return current;
      const data = current.data.filter(({ id }) => id !== claimed.id);
      const total = Math.max(0, current.pagination.total - 1);
      return {
        data,
        pagination: {
          ...current.pagination,
          total,
          totalPages: Math.ceil(total / current.pagination.limit),
        },
      };
    });
    setMyResult((current) => {
      if (!current || current.data.some(({ id }) => id === claimed.id)) return current;
      const total = current.pagination.total + 1;
      return {
        data: [claimed, ...current.data],
        pagination: {
          ...current.pagination,
          total,
          totalPages: Math.ceil(total / current.pagination.limit),
        },
      };
    });
  }

  async function claim(id: string, requireConfirmation = true) {
    if (claimingIds.current.has(id)) return;
    if (requireConfirmation && !window.confirm("Take this lead?")) return;
    claimingIds.current.add(id);
    setClaimingId(id);
    setError("");
    setMessage("");
    try {
      const claimed = await apiFetch<LeadSummary>(`/leads/${id}/claim`, {
        method: "POST",
      });
      moveClaimedLead(claimed);
      setMessage("Lead assigned to you successfully.");
      await load();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        setMessage("This lead has already been taken by another agent.");
        await load();
      } else {
        setError(
          caught instanceof ApiError
            ? caught.message
            : "Unable to take this lead.",
        );
      }
    } finally {
      claimingIds.current.delete(id);
      setClaimingId(null);
    }
  }

  function applyFilters(event: FormEvent) {
    event.preventDefault();
    setSearch(draftSearch.trim());
    setSource(draftSource.trim());
  }

  if (!hasPermission("lead.view")) {
    return (
      <div className="mx-auto max-w-5xl px-5 py-12 text-amber-800">
        You do not have permission to view leads.
      </div>
    );
  }

  const statusLabel =
    connection === "live"
      ? "Live updates connected"
      : connection === "connecting"
        ? "Connecting live updates…"
        : "Reconnecting — 30-second refresh active";

  return (
    <div className="mx-auto max-w-[1500px] px-5 py-8 sm:px-8 lg:py-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.18em] text-cyan-700">
            Sales CRM
          </p>
          <h1 className="mt-2 text-3xl font-semibold text-slate-950">
            Sales Leads
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Shared pending enquiries and your assigned active leads.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
              connection === "live"
                ? "bg-emerald-50 text-emerald-700"
                : "bg-amber-50 text-amber-800"
            }`}
          >
            {statusLabel}
          </span>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void load()}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 disabled:opacity-50"
          >
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </header>

      <form
        onSubmit={applyFilters}
        className="mt-6 grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-[minmax(0,1fr)_260px_auto]"
      >
        <input
          value={draftSearch}
          onChange={(event) => setDraftSearch(event.target.value)}
          placeholder="Search customer, lead or destination"
          className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
        />
        <input
          value={draftSource}
          onChange={(event) => setDraftSource(event.target.value)}
          placeholder="Marketing Medium"
          className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
        />
        <button className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white">
          Filter
        </button>
      </form>

      {message && (
        <div className="mt-5 rounded-xl border border-cyan-200 bg-cyan-50 px-4 py-3 text-sm text-cyan-900">
          {message}
        </div>
      )}
      {error && (
        <div className="mt-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-20 text-center text-sm text-slate-500">
          Loading Sales Leads…
        </div>
      ) : (
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
            <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
              <div>
                <h2 className="text-lg font-bold text-slate-950">Live Leads</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Unassigned enquiries visible to authorized Sales Agents.
                </p>
              </div>
              <span className="rounded-full bg-amber-50 px-3 py-1 text-sm font-bold text-amber-800">
                {liveResult?.pagination.total ?? 0}
              </span>
            </div>
            <div className="max-h-[70vh] space-y-3 overflow-y-auto p-4">
              {liveResult?.data.map((lead) => (
                <LeadCard
                  key={lead.id}
                  lead={lead}
                  live
                  canViewCustomer={hasPermission("customer.view")}
                  canClaim={hasPermission("lead.assign")}
                  claiming={claimingId === lead.id}
                  onClaim={(leadId) => void claim(leadId)}
                  onDoubleClaim={(leadId) => void claim(leadId, false)}
                />
              ))}
              {liveResult?.data.length === 0 && (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
                  <p className="font-medium text-slate-900">No live leads</p>
                  <p className="mt-1 text-sm text-slate-500">
                    New Meta and CRM enquiries will appear automatically.
                  </p>
                </div>
              )}
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
            <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
              <div>
                <h2 className="text-lg font-bold text-slate-950">My Leads</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Active leads assigned to your account only.
                </p>
              </div>
              <span className="rounded-full bg-cyan-50 px-3 py-1 text-sm font-bold text-cyan-800">
                {myResult?.pagination.total ?? 0}
              </span>
            </div>
            <div className="max-h-[70vh] space-y-3 overflow-y-auto p-4">
              {myResult?.data.map((lead) => (
                <LeadCard
                  key={lead.id}
                  lead={lead}
                  live={false}
                  canViewCustomer={hasPermission("customer.view")}
                  canClaim={false}
                  claiming={false}
                  onClaim={() => undefined}
                  onDoubleClaim={() => undefined}
                />
              ))}
              {myResult?.data.length === 0 && (
                <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
                  <p className="font-medium text-slate-900">No assigned leads</p>
                  <p className="mt-1 text-sm text-slate-500">
                    Leads you take or receive by reassignment will appear here.
                  </p>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      <div className="mt-5 flex flex-wrap gap-4 text-sm">
        <Link href="/leads/pipeline" className="font-semibold text-cyan-700">
          Open detailed pipeline →
        </Link>
        {hasPermission("lead.view_all") && (
          <Link href="/leads" className="font-semibold text-cyan-700">
            Open team Lead Management →
          </Link>
        )}
      </div>
    </div>
  );
}
