"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { ApiError, apiFetch } from "@/lib/api/client";
import { notificationHref } from "@/lib/notification-href";
import {
  announceNotificationChange,
  NOTIFICATION_SYNC_KEY,
} from "@/lib/notification-sync";
import type { LeadListResponse, LeadSummary } from "@/types/lead";
import type {
  NotificationItem,
  NotificationListResponse,
} from "@/types/notification";

const receivedTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Colombo",
});

export function ErpFloatingWidget() {
  const router = useRouter();
  const { hasPermission, user } = useAuth();
  const canViewLeads = hasPermission("lead.view");
  const canClaim = hasPermission("lead.assign");
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [leads, setLeads] = useState<LeadSummary[]>([]);
  const [liveCount, setLiveCount] = useState(0);
  const [claiming, setClaiming] = useState<string | null>(null);
  const claimingIds = useRef(new Set<string>());
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    if (!user) return;
    try {
      const [updates, live] = await Promise.all([
        apiFetch<NotificationListResponse>("/notifications?limit=5"),
        canViewLeads
          ? apiFetch<LeadListResponse>("/leads/live?page=1&limit=3")
          : Promise.resolve(null),
      ]);
      setNotifications(updates.data);
      setUnread(updates.unreadCount);
      setLeads(live?.data ?? []);
      setLiveCount(live?.pagination.total ?? 0);
      setError("");
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to refresh updates.",
      );
    }
  }, [canViewLeads, user]);

  useEffect(() => {
    if (!user) return;
    void Promise.resolve().then(refresh);
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 30_000);
    const onFocus = () => void refresh();
    const onStorage = (event: StorageEvent) => {
      if (event.key === NOTIFICATION_SYNC_KEY) void refresh();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("neo-notifications-changed", onFocus);
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("neo-notifications-changed", onFocus);
      window.removeEventListener("storage", onStorage);
    };
  }, [refresh, user]);

  async function claim(id: string) {
    if (!canClaim || claimingIds.current.has(id)) return;
    claimingIds.current.add(id);
    setClaiming(id);
    setMessage("");
    try {
      await apiFetch(`/leads/${id}/claim`, { method: "POST" });
      setMessage("Lead assigned to you. Open it from My Leads.");
    } catch (caught) {
      setMessage(
        caught instanceof ApiError && caught.status === 409
          ? "This lead was already claimed. The list has been refreshed."
          : caught instanceof ApiError
            ? caught.message
            : "Unable to claim this lead.",
      );
    } finally {
      claimingIds.current.delete(id);
      setClaiming(null);
      await refresh();
    }
  }

  async function openNotification(item: NotificationItem) {
    if (!item.isRead) {
      try {
        await apiFetch(`/notifications/${item.id}/read`, { method: "PATCH" });
        announceNotificationChange();
      } catch {
        // The record link remains available if read-state synchronization fails.
      }
    }
    router.push(notificationHref(item) ?? "/notifications");
  }

  if (!user) return null;

  return (
    <div className="fixed bottom-4 right-4 z-30 flex flex-col items-end gap-2 sm:bottom-6 sm:right-6">
      {open && (
        <section
          aria-label="ERP quick updates"
          className="flex max-h-[min(70vh,570px)] w-[min(calc(100vw-2rem),370px)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        >
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="font-semibold text-slate-950">Quick updates</h2>
              <p className="text-xs text-slate-500">{unread} unread updates</p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close quick updates"
              className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-cyan-600"
            >
              Close
            </button>
          </div>
          <div className="overflow-y-auto p-4 text-sm">
            {error && (
              <p role="alert" className="mb-3 text-red-700">
                {error}
              </p>
            )}
            {message && (
              <p role="status" className="mb-3 text-cyan-800">
                {message}
              </p>
            )}
            {canViewLeads && (
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-slate-950">
                    Live Leads ({liveCount})
                  </h3>
                  <Link
                    href="/leads/live"
                    className="text-xs font-semibold text-cyan-700 hover:underline"
                  >
                    Open all
                  </Link>
                </div>
                <div className="mt-2 space-y-2">
                  {leads.length === 0 && (
                    <p className="text-xs text-slate-500">
                      No unassigned leads.
                    </p>
                  )}
                  {leads.map((lead) => (
                    <article
                      key={lead.id}
                      className="rounded-xl border border-slate-200 p-3"
                    >
                      <p className="font-medium text-slate-950">
                        {lead.customer.firstName} {lead.customer.lastName}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {lead.id.slice(0, 8).toUpperCase()} ·{" "}
                        {lead.source ?? "Unknown source"} ·{" "}
                        {receivedTime.format(
                          new Date(lead.receivedAt ?? lead.createdAt),
                        )}
                      </p>
                      {lead.destination && (
                        <p className="mt-1 text-xs text-slate-600">
                          {lead.destination}
                        </p>
                      )}
                      <div className="mt-2 flex items-center gap-3">
                        <Link
                          href={`/leads/${lead.id}`}
                          className="text-xs font-semibold text-cyan-700 hover:underline"
                        >
                          Open
                        </Link>
                        {canClaim && (
                          <button
                            type="button"
                            disabled={claiming === lead.id}
                            onClick={() => void claim(lead.id)}
                            className="rounded-lg bg-cyan-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-cyan-800 disabled:opacity-50"
                          >
                            {claiming === lead.id ? "Claiming…" : "Claim"}
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}
            <div
              className={
                canViewLeads ? "mt-4 border-t border-slate-200 pt-3" : ""
              }
            >
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-slate-950">
                  Recent notifications
                </h3>
                <Link
                  href="/notifications"
                  className="text-xs font-semibold text-cyan-700 hover:underline"
                >
                  View all
                </Link>
              </div>
              {notifications.length === 0 && (
                <p className="mt-2 text-xs text-slate-500">
                  No recent notifications.
                </p>
              )}
              <ul className="mt-2 space-y-2">
                {notifications.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-xl border border-slate-200 p-3"
                  >
                    <p className="font-medium text-slate-950">{item.title}</p>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-600">
                      {item.message}
                    </p>
                    <button
                      type="button"
                      onClick={() => void openNotification(item)}
                      className="mt-1 text-xs font-semibold text-cyan-700 hover:underline"
                    >
                      Open update
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}
      <button
        type="button"
        aria-label={
          open
            ? "Close quick updates"
            : `Open quick updates, ${unread} unread${canViewLeads ? `, ${liveCount} live leads` : ""}`
        }
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
          void refresh();
        }}
        className="rounded-full bg-slate-950 px-4 py-3 text-sm font-semibold text-white shadow-lg ring-2 ring-white hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-cyan-600"
      >
        Updates {unread > 0 ? `· ${unread}` : ""}
        {canViewLeads && liveCount > 0 ? ` · ${liveCount} leads` : ""}
      </button>
    </div>
  );
}
