"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useAuth } from "@/components/auth-provider";
import { ApiError, apiFetch } from "@/lib/api/client";
import type { CustomerListResponse } from "@/types/customer";
import type { SalePerson } from "@/types/sale";

interface FolderScheme {
  id: string;
  name: string;
  prefix: string | null;
  padding: number;
  startNumber: number;
  nextNumber: number;
  maxNumber: number | null;
  isActive: boolean;
  notes: string | null;
}

const fieldClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm";

export function BookingFolderTools({ onCreated }: { onCreated: () => void }) {
  const { hasPermission } = useAuth();
  const [schemes, setSchemes] = useState<FolderScheme[]>([]);
  const [customers, setCustomers] = useState<CustomerListResponse["data"]>([]);
  const [salesUsers, setSalesUsers] = useState<SalePerson[]>([]);
  const [operationsUsers, setOperationsUsers] = useState<SalePerson[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [scheme, setScheme] = useState({
    name: "",
    prefix: "",
    padding: "6",
    startNumber: "",
    maxNumber: "",
    notes: "",
    isActive: false,
  });
  const [manual, setManual] = useState({
    customerId: "",
    folderNumber: "",
    schemeId: "",
    source: "MANUAL",
    destination: "",
    travelStartDate: "",
    travelEndDate: "",
    sellingPrice: "",
    currency: "GBP",
    salesAdvisorId: "",
    operationsOwnerId: "",
    reason: "",
  });

  const load = useCallback(async () => {
    const tasks: Promise<unknown>[] = [];
    if (hasPermission("booking.folder.allocate")) {
      tasks.push(
        apiFetch<FolderScheme[]>("/bookings/folder-number-schemes").then(
          setSchemes,
        ),
      );
    }
    if (hasPermission("booking.create_manual")) {
      tasks.push(
        apiFetch<CustomerListResponse>("/customers?limit=100").then((result) =>
          setCustomers(result.data.filter((customer) => customer.isActive)),
        ),
        apiFetch<SalePerson[]>("/bookings/sales-users").then(setSalesUsers),
        apiFetch<SalePerson[]>("/bookings/operations-users").then(
          setOperationsUsers,
        ),
      );
    }
    try {
      await Promise.all(tasks);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to load folder settings.",
      );
    }
  }, [hasPermission]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function createScheme(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      await apiFetch("/bookings/folder-number-schemes", {
        method: "POST",
        body: JSON.stringify({
          name: scheme.name,
          prefix: scheme.prefix || undefined,
          padding: Number(scheme.padding),
          startNumber: Number(scheme.startNumber),
          maxNumber: scheme.maxNumber ? Number(scheme.maxNumber) : undefined,
          isActive: scheme.isActive,
          notes: scheme.notes || undefined,
        }),
      });
      setMessage("Folder numbering scheme created.");
      setScheme({
        name: "",
        prefix: "",
        padding: "6",
        startNumber: "",
        maxNumber: "",
        notes: "",
        isActive: false,
      });
      await load();
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to create scheme.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function createManual(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await apiFetch<{ folderNumber: string }>(
        "/bookings/manual",
        {
          method: "POST",
          body: JSON.stringify({
            ...manual,
            folderNumber: manual.folderNumber || undefined,
            schemeId: manual.schemeId || undefined,
            travelEndDate: manual.travelEndDate || undefined,
            operationsOwnerId: manual.operationsOwnerId || undefined,
          }),
        },
      );
      setMessage(`Folder ${result.folderNumber} created.`);
      setManual({
        customerId: "",
        folderNumber: "",
        schemeId: "",
        source: "MANUAL",
        destination: "",
        travelStartDate: "",
        travelEndDate: "",
        sellingPrice: "",
        currency: "GBP",
        salesAdvisorId: "",
        operationsOwnerId: "",
        reason: "",
      });
      onCreated();
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to create manual folder.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (
    !hasPermission("booking.create_manual") &&
    !hasPermission("booking.folder.settings.manage")
  ) {
    return null;
  }

  return (
    <section className="mt-6 space-y-3">
      {error && (
        <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>
      )}
      {message && (
        <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">
          {message}
        </p>
      )}
      {hasPermission("booking.folder.settings.manage") && (
        <details className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <summary className="cursor-pointer font-semibold">
            Folder numbering settings
          </summary>
          <p className="mt-2 text-sm text-slate-600">
            Automatic allocation stays disabled until one approved scheme is
            active.
          </p>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {schemes.map((item) => (
              <span
                key={item.id}
                className="rounded-full bg-slate-100 px-3 py-1.5"
              >
                {item.name}: {item.prefix ?? ""}
                {String(item.nextNumber).padStart(item.padding, "0")}
                {item.isActive ? " · ACTIVE" : ""}
              </span>
            ))}
          </div>
          <form
            onSubmit={createScheme}
            className="mt-4 grid gap-3 md:grid-cols-4"
          >
            <input
              required
              value={scheme.name}
              onChange={(event) =>
                setScheme({ ...scheme, name: event.target.value })
              }
              placeholder="Scheme name"
              className={fieldClass}
            />
            <input
              value={scheme.prefix}
              onChange={(event) =>
                setScheme({ ...scheme, prefix: event.target.value })
              }
              placeholder="Prefix"
              className={fieldClass}
            />
            <input
              required
              type="number"
              min="1"
              max="12"
              value={scheme.padding}
              onChange={(event) =>
                setScheme({ ...scheme, padding: event.target.value })
              }
              placeholder="Padding"
              className={fieldClass}
            />
            <input
              required
              type="number"
              min="0"
              value={scheme.startNumber}
              onChange={(event) =>
                setScheme({ ...scheme, startNumber: event.target.value })
              }
              placeholder="Approved start number"
              className={fieldClass}
            />
            <input
              type="number"
              min="0"
              value={scheme.maxNumber}
              onChange={(event) =>
                setScheme({ ...scheme, maxNumber: event.target.value })
              }
              placeholder="Optional maximum"
              className={fieldClass}
            />
            <input
              value={scheme.notes}
              onChange={(event) =>
                setScheme({ ...scheme, notes: event.target.value })
              }
              placeholder="Approval / notes"
              className={fieldClass}
            />
            <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
              <input
                type="checkbox"
                checked={scheme.isActive}
                onChange={(event) =>
                  setScheme({ ...scheme, isActive: event.target.checked })
                }
              />
              Activate
            </label>
            <button
              disabled={busy}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Create scheme
            </button>
          </form>
        </details>
      )}

      {hasPermission("booking.create_manual") && (
        <details className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <summary className="cursor-pointer font-semibold">
            Create exceptional manual / historical folder
          </summary>
          <form
            onSubmit={createManual}
            className="mt-4 grid gap-3 md:grid-cols-3 xl:grid-cols-4"
          >
            <select
              required
              value={manual.customerId}
              onChange={(event) =>
                setManual({ ...manual, customerId: event.target.value })
              }
              className={fieldClass}
            >
              <option value="">Customer</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.firstName} {customer.lastName}
                </option>
              ))}
            </select>
            <select
              required
              value={manual.salesAdvisorId}
              onChange={(event) =>
                setManual({ ...manual, salesAdvisorId: event.target.value })
              }
              className={fieldClass}
            >
              <option value="">Sales Advisor</option>
              {salesUsers.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.firstName} {person.lastName}
                </option>
              ))}
            </select>
            <select
              value={manual.operationsOwnerId}
              onChange={(event) =>
                setManual({ ...manual, operationsOwnerId: event.target.value })
              }
              className={fieldClass}
            >
              <option value="">Processing owner (optional)</option>
              {operationsUsers.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.firstName} {person.lastName}
                </option>
              ))}
            </select>
            <select
              value={manual.source}
              onChange={(event) =>
                setManual({ ...manual, source: event.target.value })
              }
              className={fieldClass}
            >
              <option value="MANUAL">Manual</option>
              <option value="HISTORICAL">Historical import</option>
            </select>
            <select
              value={manual.schemeId}
              onChange={(event) =>
                setManual({ ...manual, schemeId: event.target.value })
              }
              className={fieldClass}
            >
              <option value="">Active scheme / no scheme</option>
              {schemes.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                  {item.isActive ? " · active" : ""}
                </option>
              ))}
            </select>
            <input
              value={manual.folderNumber}
              onChange={(event) =>
                setManual({ ...manual, folderNumber: event.target.value })
              }
              placeholder="Display folder number"
              className={fieldClass}
            />
            <input
              required
              value={manual.destination}
              onChange={(event) =>
                setManual({ ...manual, destination: event.target.value })
              }
              placeholder="Destination"
              className={fieldClass}
            />
            <input
              required
              type="date"
              aria-label="Travel start"
              value={manual.travelStartDate}
              onChange={(event) =>
                setManual({ ...manual, travelStartDate: event.target.value })
              }
              className={fieldClass}
            />
            <input
              type="date"
              aria-label="Travel end"
              value={manual.travelEndDate}
              onChange={(event) =>
                setManual({ ...manual, travelEndDate: event.target.value })
              }
              className={fieldClass}
            />
            <input
              required
              type="number"
              min="0"
              step="0.01"
              value={manual.sellingPrice}
              onChange={(event) =>
                setManual({ ...manual, sellingPrice: event.target.value })
              }
              placeholder="Selling price"
              className={fieldClass}
            />
            <input
              required
              maxLength={3}
              value={manual.currency}
              onChange={(event) =>
                setManual({
                  ...manual,
                  currency: event.target.value.toUpperCase(),
                })
              }
              placeholder="Currency"
              className={fieldClass}
            />
            <input
              required
              minLength={3}
              value={manual.reason}
              onChange={(event) =>
                setManual({ ...manual, reason: event.target.value })
              }
              placeholder="Reason / authority"
              className={fieldClass}
            />
            <button
              disabled={busy}
              className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Create folder
            </button>
          </form>
        </details>
      )}
    </section>
  );
}
