"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { ApiError, apiDownload, apiFetch } from "@/lib/api/client";
import type {
  BranchSummary,
  HistoricalColumns,
  HistoricalImportDetail,
  HistoricalImportSummary,
  PagedHistoricalImports,
} from "@/types/historical-import";

const fields = [
  "folderNumber",
  "monthOfSale",
  "bookingDate",
  "monthCompleted",
  "travelDate",
  "returnDate",
  "customerName",
  "customerEmail",
  "customerPhone",
  "customerReference",
  "leadPassengerName",
  "additionalPassengers",
  "adminAgentName",
  "salesAgentName",
  "reservationDetails",
  "productsBooked",
  "supplierNames",
  "bookingReference",
  "pnr",
  "paymentMethod",
  "currency",
  "chargingAmount",
  "recordedRevenue",
  "supplierCost",
  "passengerCreditNote",
  "destination",
  "marketingDestination",
  "repeatReferral",
  "adminFee",
  "cardProcessingSurcharge",
  "importedProfit",
] as const;

const statusColor: Record<string, string> = {
  VALID_NEW: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  IMPORTED: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  COMPLETED: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  VALIDATED: "bg-cyan-50 text-cyan-700 ring-cyan-200",
  APPROVED: "bg-cyan-50 text-cyan-700 ring-cyan-200",
  PENDING_APPROVAL: "bg-amber-50 text-amber-800 ring-amber-200",
  REQUIRES_REVIEW: "bg-amber-50 text-amber-800 ring-amber-200",
  DUPLICATE_IN_FILE: "bg-slate-100 text-slate-700 ring-slate-200",
  EXISTING_MATCH: "bg-slate-100 text-slate-700 ring-slate-200",
  CONFLICTING_EXISTING: "bg-red-50 text-red-700 ring-red-200",
  INVALID: "bg-red-50 text-red-700 ring-red-200",
  MISSING_REQUIRED: "bg-red-50 text-red-700 ring-red-200",
  FAILED: "bg-red-50 text-red-700 ring-red-200",
  PARTIAL_FAILURE: "bg-red-50 text-red-700 ring-red-200",
};

export function HistoricalImportWorkspace() {
  const { hasPermission } = useAuth();
  const [branches, setBranches] = useState<BranchSummary[]>([]);
  const [history, setHistory] = useState<HistoricalImportSummary[]>([]);
  const [selected, setSelected] = useState<HistoricalImportDetail | null>(null);
  const [columns, setColumns] = useState<HistoricalColumns | null>(null);
  const [branchId, setBranchId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [dryRun, setDryRun] = useState(true);
  const [headerRow, setHeaderRow] = useState(1);
  const [worksheetName, setWorksheetName] = useState("");
  const [dateOrder, setDateOrder] = useState<"DMY" | "MDY" | "YMD">("DMY");
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const loadHistory = useCallback(async () => {
    const result = await apiFetch<PagedHistoricalImports>(
      "/historical-imports?limit=100",
    );
    setHistory(result.data);
    return result.data;
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    const detail = await apiFetch<HistoricalImportDetail>(
      `/historical-imports/${id}`,
    );
    setSelected(detail);
    setHeaderRow(detail.headerRow);
    setWorksheetName(detail.worksheetName ?? "");
    setDateOrder(detail.dateOrder ?? "DMY");
    setMapping(detail.mapping ?? {});
    const detected = await apiFetch<HistoricalColumns>(
      `/historical-imports/${id}/columns`,
    );
    setColumns(detected);
  }, []);

  useEffect(() => {
    if (!hasPermission("historical_import.view")) return;
    void Promise.all([
      apiFetch<BranchSummary[]>("/branches"),
      apiFetch<PagedHistoricalImports>("/historical-imports?limit=100"),
    ])
      .then(([available, result]) => {
        const imports = result.data;
        setBranches(available);
        setHistory(imports);
        if (available[0]) setBranchId(available[0].id);
        if (imports[0]) void loadDetail(imports[0].id);
      })
      .catch((caught: unknown) => setError(errorMessage(caught)));
  }, [hasPermission, loadDetail]);

  async function upload() {
    if (!file || !branchId) {
      setError("Select an authorized branch and a CSV or XLSX file.");
      return;
    }
    await action(async () => {
      const body = new FormData();
      body.set("branchId", branchId);
      body.set("headerRow", String(headerRow));
      body.set("dateOrder", dateOrder);
      body.set("dryRun", String(dryRun));
      body.set("file", file);
      const result = await apiFetch<HistoricalImportDetail>(
        "/historical-imports",
        {
          method: "POST",
          body,
        },
      );
      setFile(null);
      setMessage(
        dryRun
          ? "Dry-run validation saved. No historical or operational records were created."
          : "Execution batch validated. Review every exception before requesting approval.",
      );
      await refresh(result.id);
    });
  }

  async function detectColumns(
    nextWorksheet = worksheetName,
    nextHeader = headerRow,
  ) {
    if (!selected) return;
    await action(async () => {
      const query = new URLSearchParams({ headerRow: String(nextHeader) });
      if (nextWorksheet) query.set("worksheetName", nextWorksheet);
      const result = await apiFetch<HistoricalColumns>(
        `/historical-imports/${selected.id}/columns?${query}`,
      );
      setColumns(result);
      setWorksheetName(result.worksheetName ?? "");
      setMessage(
        "Columns detected. Review and save the mapping to revalidate rows.",
      );
    });
  }

  async function saveMapping() {
    if (!selected || !mapping.folderNumber) {
      setError("Folder Number is required in the mapping.");
      return;
    }
    await action(async () => {
      await apiFetch(`/historical-imports/${selected.id}/configuration`, {
        method: "PATCH",
        body: JSON.stringify({
          worksheetName: worksheetName || undefined,
          headerRow,
          dateOrder,
          mapping: JSON.stringify(mapping),
        }),
      });
      setMessage("Mapping saved and every source row revalidated.");
      await refresh(selected.id);
    });
  }

  async function workflow(path: string, success: string, confirmText?: string) {
    if (!selected || (confirmText && !window.confirm(confirmText))) return;
    await action(async () => {
      await apiFetch(`/historical-imports/${selected.id}/${path}`, {
        method: "POST",
      });
      setMessage(success);
      await refresh(selected.id);
    });
  }

  async function resolveReview(rowId: string) {
    if (!selected) return;
    const note = window.prompt(
      "Record the review decision. Unmatched names remain preserved without creating or assigning accounts.",
    );
    if (!note?.trim()) return;
    await action(async () => {
      await apiFetch(
        `/historical-imports/${selected.id}/rows/${rowId}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({ note: note.trim() }),
        },
      );
      setMessage(
        "Review decision recorded. The row is now eligible for approval.",
      );
      await refresh(selected.id);
    });
  }

  async function refresh(id?: string) {
    const imports = await loadHistory();
    const target = id ?? selected?.id ?? imports[0]?.id;
    if (target) await loadDetail(target);
  }

  async function action(callback: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await callback();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }

  async function download(path: string, fileName: string) {
    try {
      const blob = await apiDownload(path);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  if (!hasPermission("historical_import.view")) {
    return (
      <p className="mt-7 rounded-2xl border bg-white p-6">
        You do not have access to historical imports.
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

      {hasPermission("historical_import.create") && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-semibold">Upload historical source</h2>
          <p className="mt-1 text-sm text-slate-600">
            Start with a dry run. Files are private, limited to CSV/XLSX and 10
            MB, and never create Payment-in or Payment-out transactions.
          </p>
          <div className="mt-4 grid gap-4 lg:grid-cols-4">
            <label className="text-sm font-semibold text-slate-700">
              Branch
              <select
                value={branchId}
                onChange={(event) => setBranchId(event.target.value)}
                className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 font-normal"
              >
                <option value="">Select branch</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.code} · {branch.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm font-semibold text-slate-700">
              Header row
              <input
                type="number"
                min={1}
                max={100}
                value={headerRow}
                onChange={(event) => setHeaderRow(Number(event.target.value))}
                className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 font-normal"
              />
            </label>
            <label className="text-sm font-semibold text-slate-700">
              Date order
              <select
                value={dateOrder}
                onChange={(event) =>
                  setDateOrder(event.target.value as "DMY" | "MDY" | "YMD")
                }
                className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 font-normal"
              >
                <option value="DMY">Day / Month / Year</option>
                <option value="MDY">Month / Day / Year</option>
                <option value="YMD">Year / Month / Day</option>
              </select>
            </label>
            <label className="flex items-center gap-2 self-end rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold">
              <input
                type="checkbox"
                checked={dryRun}
                onChange={(event) => setDryRun(event.target.checked)}
              />
              Dry run only
            </label>
          </div>
          <label
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              setFile(event.dataTransfer.files[0] ?? null);
            }}
            className="mt-4 flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50 p-5 text-center"
          >
            <strong>{file?.name ?? "Drop CSV/XLSX here or browse"}</strong>
            <span className="mt-1 text-sm text-slate-500">
              No macros, XLS, XLSM or unrestricted spreadsheets.
            </span>
            <input
              className="sr-only"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <button
            type="button"
            disabled={busy || !file || !branchId}
            onClick={() => void upload()}
            className="mt-4 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
          >
            Upload and validate
          </button>
        </section>
      )}

      <section className="grid gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 p-4">
            <h2 className="font-semibold">Import history</h2>
          </div>
          <div className="max-h-[900px] divide-y divide-slate-100 overflow-y-auto">
            {history.length === 0 && (
              <p className="p-5 text-sm text-slate-500">
                No authorized imports found.
              </p>
            )}
            {history.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => void loadDetail(item.id)}
                className={`w-full p-4 text-left hover:bg-slate-50 ${selected?.id === item.id ? "bg-emerald-50" : ""}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <strong className="break-all text-sm">
                    {item.sourceFileName}
                  </strong>
                  <Badge status={item.status} />
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  {item.branch.code} · {item.dryRun ? "DRY RUN" : "EXECUTION"} ·{" "}
                  {formatDate(item.createdAt)}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {item.importedRows}/{item.totalRows} imported
                </p>
              </button>
            ))}
          </div>
        </div>

        <div className="min-w-0 space-y-5">
          {!selected && (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-slate-500">
              Select an import batch.
            </div>
          )}
          {selected && (
            <>
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold">
                      {selected.sourceFileName}
                    </h2>
                    <p className="mt-1 text-sm text-slate-600">
                      {selected.branch.code} · {selected.worksheetName ?? "CSV"}{" "}
                      · created by {selected.createdBy.firstName}{" "}
                      {selected.createdBy.lastName}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Badge status={selected.status} />
                    {selected.dryRun && <Badge status="DRY_RUN" />}
                  </div>
                </div>
                <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
                  <Metric label="Rows" value={selected.totalRows} />
                  <Metric label="Valid" value={selected.validRows} />
                  <Metric label="Review" value={selected.reviewRows} />
                  <Metric label="Invalid" value={selected.invalidRows} />
                  <Metric label="Duplicates" value={selected.duplicateRows} />
                  <Metric label="Conflicts" value={selected.conflictRows} />
                  <Metric label="Imported" value={selected.importedRows} />
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="rounded-lg border px-3 py-2 text-sm font-semibold"
                    onClick={() =>
                      void download(
                        `/historical-imports/${selected.id}/validation.csv`,
                        `${selected.sourceFileName}-validation.csv`,
                      )
                    }
                  >
                    Download validation
                  </button>
                  {hasPermission("historical_import.source.download") && (
                    <button
                      type="button"
                      className="rounded-lg border px-3 py-2 text-sm font-semibold"
                      onClick={() =>
                        void download(
                          `/historical-imports/${selected.id}/source`,
                          selected.sourceFileName,
                        )
                      }
                    >
                      Download private source
                    </button>
                  )}
                  {selected.status === "VALIDATED" &&
                    !selected.dryRun &&
                    hasPermission("historical_import.create") && (
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded-lg bg-amber-600 px-3 py-2 text-sm font-semibold text-white"
                        onClick={() =>
                          void workflow(
                            "request-approval",
                            "Approval requested.",
                          )
                        }
                      >
                        Request approval
                      </button>
                    )}
                  {selected.status === "PENDING_APPROVAL" &&
                    hasPermission("historical_import.approve") && (
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded-lg bg-cyan-700 px-3 py-2 text-sm font-semibold text-white"
                        onClick={() =>
                          void workflow("approve", "Import approved.")
                        }
                      >
                        Approve
                      </button>
                    )}
                  {selected.status === "APPROVED" &&
                    hasPermission("historical_import.execute") && (
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white"
                        onClick={() =>
                          void workflow(
                            "execute",
                            "Import execution completed.",
                            "Execute this approved import? Valid rows will become immutable historical records and reserve folder numbers.",
                          )
                        }
                      >
                        Execute import
                      </button>
                    )}
                </div>
              </section>

              {selected.status === "VALIDATED" &&
                hasPermission("historical_import.create") &&
                columns && (
                  <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                    <h3 className="font-semibold">
                      Worksheet and column mapping
                    </h3>
                    <p className="mt-1 text-sm text-slate-600">
                      Unmapped values stay in the preserved original row. Saving
                      re-runs validation; it does not import records.
                    </p>
                    <div className="mt-4 grid gap-3 sm:grid-cols-3">
                      <label className="text-sm font-semibold">
                        Worksheet
                        <select
                          className="mt-2 w-full rounded-xl border px-3 py-2 font-normal"
                          value={worksheetName}
                          onChange={(event) => {
                            setWorksheetName(event.target.value);
                            void detectColumns(event.target.value, headerRow);
                          }}
                        >
                          <option value="">CSV / first worksheet</option>
                          {columns.worksheetNames.map((name) => (
                            <option key={name}>{name}</option>
                          ))}
                        </select>
                      </label>
                      <label className="text-sm font-semibold">
                        Header row
                        <input
                          className="mt-2 w-full rounded-xl border px-3 py-2 font-normal"
                          type="number"
                          min={1}
                          max={100}
                          value={headerRow}
                          onChange={(event) =>
                            setHeaderRow(Number(event.target.value))
                          }
                        />
                      </label>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void detectColumns()}
                        className="self-end rounded-xl border px-4 py-2 text-sm font-semibold"
                      >
                        Detect columns
                      </button>
                    </div>
                    <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      {fields.map((field) => (
                        <label
                          key={field}
                          className="text-xs font-semibold uppercase tracking-wide text-slate-500"
                        >
                          {label(field)}
                          {field === "folderNumber" && " *"}
                          <select
                            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-2 text-sm font-normal normal-case text-slate-900"
                            value={mapping[field] ?? ""}
                            onChange={(event) =>
                              setMapping((current) => ({
                                ...current,
                                [field]: event.target.value,
                              }))
                            }
                          >
                            <option value="">Not mapped</option>
                            {columns.headers.map((header) => (
                              <option key={header} value={header}>
                                {header}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={busy || !mapping.folderNumber}
                      onClick={() => void saveMapping()}
                      className="mt-5 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      Save mapping and revalidate
                    </button>
                  </section>
                )}

              <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b p-4">
                  <h3 className="font-semibold">Row validation</h3>
                  {selected.rowsTruncated && (
                    <p className="mt-1 text-xs text-amber-700">
                      Showing the first 500 rows. Download validation for the
                      complete result.
                    </p>
                  )}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[820px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Row</th>
                        <th className="px-4 py-3">Folder</th>
                        <th className="px-4 py-3">Customer / passenger</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Issues</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selected.rows.map((row) => {
                        const value = row.normalizedValues ?? {};
                        const issues = [
                          ...(row.validationErrors ?? []),
                          ...(row.validationWarnings ?? []),
                        ];
                        return (
                          <tr key={row.id}>
                            <td className="px-4 py-3">{row.rowNumber}</td>
                            <td className="px-4 py-3 font-semibold">
                              {text(value.folderNumber)}
                            </td>
                            <td className="px-4 py-3">
                              {text(value.customerName) ||
                                text(value.leadPassengerName) ||
                                "—"}
                            </td>
                            <td className="px-4 py-3">
                              <Badge status={row.status} />
                            </td>
                            <td className="max-w-xl px-4 py-3 text-xs text-slate-600">
                              {issues.join(" · ") || "Ready"}
                              {row.reviewNote && (
                                <p className="mt-1 font-semibold text-emerald-700">
                                  Reviewed: {row.reviewNote}
                                </p>
                              )}
                              {selected.status === "VALIDATED" &&
                                row.status === "REQUIRES_REVIEW" &&
                                hasPermission("historical_import.approve") && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void resolveReview(row.id)}
                                    className="mt-2 rounded-lg border border-amber-300 px-2.5 py-1.5 font-semibold text-amber-800 disabled:opacity-50"
                                  >
                                    Record review decision
                                  </button>
                                )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

function Badge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold ring-1 ring-inset ${statusColor[status] ?? "bg-slate-100 text-slate-700 ring-slate-200"}`}
    >
      {status.replaceAll("_", " ")}
    </span>
  );
}

function Metric({ label: title, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-slate-50 p-3">
      <p className="text-xs uppercase text-slate-500">{title}</p>
      <p className="mt-1 text-xl font-semibold">{value}</p>
    </div>
  );
}

function label(value: string) {
  return value
    .replace(/[A-Z]/g, (letter) => ` ${letter}`)
    .replace(/^./, (letter) => letter.toUpperCase());
}

function text(value: unknown) {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : "";
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function errorMessage(caught: unknown) {
  return caught instanceof ApiError
    ? caught.message
    : "Unable to complete the historical import action.";
}
