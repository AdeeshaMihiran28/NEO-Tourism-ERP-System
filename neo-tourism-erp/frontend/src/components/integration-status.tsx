"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, apiFetch } from "@/lib/api/client";
import { useAuth } from "./auth-provider";

type Provider = {
  name: string;
  status: "NOT_CONFIGURED" | "CONNECTED" | "DEGRADED" | "ERROR" | "DISABLED";
  isEnabled: boolean;
  mode: "DISABLED" | "MOCK" | "TEST" | "SANDBOX" | "LIVE";
  configured: boolean;
  liveVerified: boolean;
  capabilities: Record<string, boolean>;
  missingConfiguration: string[];
  lastErrorMessage: string | null;
};

type Status = Record<
  "wise" | "telephony" | "website" | "meta" | "outlook" | "amadeus" | "whatsapp",
  Provider
>;

const descriptions: Record<keyof Status, string> = {
  wise: "Read-only balance statement import into existing bank reconciliation.",
  telephony: "Generic PBX calling foundation.",
  website: "Signed website lead intake and Deal publishing.",
  meta: "Lead Ads, Messenger and Instagram CRM integration.",
  outlook: "Booking communication provider and mailbox readiness.",
  amadeus: "Existing reservation retrieval with manual PNR fallback.",
  whatsapp: "WhatsApp Business readiness. Messaging and calling are disabled pending account verification.",
};

export function IntegrationStatus() {
  const { hasPermission } = useAuth();
  const [data, setData] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await apiFetch<Status>("/integrations/status"));
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to load integration status.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (hasPermission("integration.view")) void Promise.resolve().then(load);
    else void Promise.resolve().then(() => setLoading(false));
  }, [hasPermission, load]);

  async function toggle(key: keyof Status, value: boolean) {
    setError("");
    try {
      await apiFetch(`/integrations/${key}`, {
        method: "PATCH",
        body: JSON.stringify({ isEnabled: value }),
      });
      await load();
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to update integration.",
      );
    }
  }

  if (!hasPermission("integration.view"))
    return (
      <div className="p-8">
        <p className="rounded-2xl bg-amber-50 p-6 text-amber-900">
          You do not have permission to view integrations.
        </p>
      </div>
    );

  return (
    <div className="mx-auto max-w-6xl px-5 py-8 sm:px-8">
      <p className="text-sm font-semibold uppercase tracking-wider text-violet-700">
        Settings
      </p>
      <h1 className="mt-1 text-3xl font-semibold">External Integrations</h1>
      <p className="mt-2 text-sm text-slate-600">
        Provider readiness only. Credentials are never returned, and configured
        does not mean live verified.
      </p>
      {error && (
        <p className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-700">
          {error}
        </p>
      )}
      {loading ? (
        <p className="mt-7 rounded-2xl border bg-white p-10 text-center text-slate-500">
          Loading integrations…
        </p>
      ) : (
        data && (
          <div className="mt-7 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {(Object.entries(data) as [keyof Status, Provider][]).map(
              ([key, provider]) => (
                <article
                  key={key}
                  className="rounded-2xl border bg-white p-6 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="font-semibold">{provider.name}</h2>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                        provider.status === "CONNECTED"
                          ? "bg-emerald-50 text-emerald-800"
                          : provider.status === "ERROR"
                            ? "bg-red-50 text-red-800"
                            : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {provider.status.replaceAll("_", " ")}
                    </span>
                  </div>
                  <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {provider.mode} ·{" "}
                    {provider.liveVerified
                      ? "Live verified"
                      : "Not live verified"}
                  </p>
                  <p className="mt-3 text-sm text-slate-600">
                    {descriptions[key]}
                  </p>
                  {provider.missingConfiguration.length > 0 && (
                    <p className="mt-3 text-xs text-amber-800">
                      Missing: {provider.missingConfiguration.join(", ")}
                    </p>
                  )}
                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {Object.entries(provider.capabilities).map(
                      ([capability, available]) => (
                        <span
                          key={capability}
                          className={`rounded-full px-2 py-1 text-[11px] ${
                            available
                              ? "bg-cyan-50 text-cyan-800"
                              : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {capability.replaceAll(/([A-Z])/g, " $1")}
                        </span>
                      ),
                    )}
                  </div>
                  {provider.lastErrorMessage && (
                    <p className="mt-3 text-sm text-red-700">
                      {provider.lastErrorMessage}
                    </p>
                  )}
                  {hasPermission("integration.manage") && (
                    <button
                      type="button"
                      disabled={!provider.configured && !provider.isEnabled}
                      onClick={() => void toggle(key, !provider.isEnabled)}
                      className="mt-5 rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-40"
                    >
                      {provider.isEnabled ? "Disable" : "Enable"}
                    </button>
                  )}
                </article>
              ),
            )}
          </div>
        )
      )}
    </div>
  );
}
