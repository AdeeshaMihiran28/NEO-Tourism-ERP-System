"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { ApiError, apiFetch } from "@/lib/api/client";
import type { BranchSummary } from "@/types/historical-import";

const initialForm = {
  code: "",
  name: "",
  countryCode: "GB",
  timeZone: "Europe/London",
  operationalCurrency: "GBP",
  reportingCurrency: "GBP",
  isActive: false,
};

export function BranchManagementWorkspace() {
  const { hasPermission } = useAuth();
  const [branches, setBranches] = useState<BranchSummary[]>([]);
  const [form, setForm] = useState(initialForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setBranches(await apiFetch<BranchSummary[]>("/branches"));
  }, []);

  useEffect(() => {
    if (!hasPermission("branch.view")) return;
    void apiFetch<BranchSummary[]>("/branches")
      .then(setBranches)
      .catch((caught: unknown) => setError(errorMessage(caught)));
  }, [hasPermission]);

  async function create() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await apiFetch("/branches", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setForm(initialForm);
      setMessage(
        "Branch created. It remains isolated until users and records are explicitly assigned.",
      );
      await load();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function switchBranch(id: string) {
    setBusy(true);
    setError("");
    try {
      const branch = await apiFetch<{ code: string; name: string }>(
        `/branches/${id}/switch`,
        { method: "POST" },
      );
      setMessage(`Active branch changed to ${branch.code} · ${branch.name}.`);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  if (!hasPermission("branch.view")) {
    return (
      <p className="mt-7 rounded-2xl border bg-white p-6">
        You do not have access to branch configuration.
      </p>
    );
  }

  return (
    <div className="mt-7 space-y-6">
      {(error || message) && (
        <p
          className={`rounded-xl border p-3 text-sm ${error ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}
        >
          {error || message}
        </p>
      )}
      {hasPermission("branch.manage") && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold">Create branch</h2>
          <p className="mt-1 text-sm text-slate-600">
            Creation does not backfill records, grant access, or enable Sri
            Lanka operations automatically.
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Field
              label="Code"
              value={form.code}
              onChange={(value) =>
                setForm({ ...form, code: value.toUpperCase() })
              }
            />
            <Field
              label="Name"
              value={form.name}
              onChange={(value) => setForm({ ...form, name: value })}
            />
            <Field
              label="Country code"
              value={form.countryCode}
              onChange={(value) =>
                setForm({ ...form, countryCode: value.toUpperCase() })
              }
            />
            <Field
              label="IANA time zone"
              value={form.timeZone}
              onChange={(value) => setForm({ ...form, timeZone: value })}
            />
            <Field
              label="Operational currency"
              value={form.operationalCurrency}
              onChange={(value) =>
                setForm({ ...form, operationalCurrency: value.toUpperCase() })
              }
            />
            <Field
              label="Reporting currency"
              value={form.reportingCurrency}
              onChange={(value) =>
                setForm({ ...form, reportingCurrency: value.toUpperCase() })
              }
            />
            <label className="flex items-center gap-2 self-end rounded-xl border px-3 py-2.5 text-sm font-semibold">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(event) =>
                  setForm({ ...form, isActive: event.target.checked })
                }
              />
              Active for assigned users
            </label>
          </div>
          <button
            type="button"
            disabled={busy || !form.code || !form.name}
            onClick={() => void create()}
            className="mt-4 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            Create branch
          </button>
        </section>
      )}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Branch</th>
              <th className="px-4 py-3">Location</th>
              <th className="px-4 py-3">Currencies</th>
              <th className="px-4 py-3">Assignments</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {branches.map((branch) => (
              <tr key={branch.id}>
                <td className="px-4 py-3">
                  <strong>{branch.code}</strong>
                  <p className="text-slate-500">{branch.name}</p>
                </td>
                <td className="px-4 py-3">
                  {branch.countryCode}
                  <p className="text-slate-500">{branch.timeZone}</p>
                </td>
                <td className="px-4 py-3">
                  {branch.operationalCurrency}
                  <p className="text-slate-500">
                    Report: {branch.reportingCurrency}
                  </p>
                </td>
                <td className="px-4 py-3">
                  {branch._count.userAssignments} users
                  <p className="text-slate-500">
                    {branch._count.employeeAssignments} employees
                  </p>
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-bold ${branch.isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}
                  >
                    {branch.isActive ? "ACTIVE" : "INACTIVE"}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    disabled={busy || !branch.isActive}
                    onClick={() => void switchBranch(branch.id)}
                    className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50"
                  >
                    Switch
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {branches.length === 0 && (
          <p className="p-6 text-center text-slate-500">
            No assigned branches are available.
          </p>
        )}
      </section>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="text-sm font-semibold text-slate-700">
      {label}
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 font-normal"
      />
    </label>
  );
}

function errorMessage(caught: unknown) {
  return caught instanceof ApiError
    ? caught.message
    : "Unable to complete the branch action.";
}
