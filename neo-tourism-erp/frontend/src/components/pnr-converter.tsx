"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, ApiError } from "@/lib/api/client";
import type {
  PnrExtraction,
  PnrImportSummary,
  PnrPassenger,
  PnrPreviewResponse,
  PnrSegment,
} from "@/types/pnr";

type Target =
  | { kind: "sale"; saleSubmissionId: string; productId: string }
  | {
      kind: "booking";
      bookingId: string;
      suppliers: Array<{ id: string; label: string }>;
    };

function minutes(value: number | null) {
  if (value === null) return "Review required";
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return `${hours}h ${rest}m`;
}

function displayLocal(value: string) {
  return value.startsWith("UNRESOLVED") ? value : value.replace("T", " ");
}

export function PnrConverter({
  target,
  canApply,
  initialRawText = "",
  onApplied,
}: {
  target: Target;
  canApply: boolean;
  initialRawText?: string;
  onApplied?: () => Promise<void> | void;
}) {
  const [rawText, setRawText] = useState(initialRawText);
  const [providerPnr, setProviderPnr] = useState("");
  const [referenceYear, setReferenceYear] = useState(
    String(new Date().getFullYear()),
  );
  const [extraction, setExtraction] = useState<PnrExtraction | null>(null);
  const [differences, setDifferences] = useState<string[]>([]);
  const [history, setHistory] = useState<PnrImportSummary[]>([]);
  const [bookingSupplierId, setBookingSupplierId] = useState("");
  const [reviewNotes, setReviewNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const basePath = useMemo(
    () =>
      target.kind === "sale"
        ? `/sale-submissions/${target.saleSubmissionId}/products/${target.productId}/pnr`
        : `/bookings/${target.bookingId}/pnr`,
    [target],
  );

  const loadHistory = useCallback(async () => {
    try {
      setHistory(await apiFetch<PnrImportSummary[]>(`${basePath}/imports`));
    } catch {
      setHistory([]);
    }
  }, [basePath]);

  useEffect(() => {
    void Promise.resolve().then(loadHistory);
  }, [loadHistory]);

  async function convert() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await apiFetch<PnrPreviewResponse>(
        `${basePath}/preview`,
        {
          method: "POST",
          body: JSON.stringify({
            rawText,
            referenceYear: Number(referenceYear),
            ...(target.kind === "booking" && {
              bookingSupplierId: bookingSupplierId || null,
            }),
          }),
        },
      );
      setExtraction(response.extraction);
      setDifferences(response.differences);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to convert PNR text.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function retrieveProviderPnr() {
    if (!providerPnr.trim()) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await apiFetch<{ rawText: string; mode: string }>(
        `/integrations/amadeus/reservations/${encodeURIComponent(providerPnr.trim())}`,
      );
      setRawText(result.rawText);
      setExtraction(null);
      setDifferences([]);
      setMessage(
        `${result.mode} reservation text retrieved. Review and convert it before applying.`,
      );
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to retrieve the reservation.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!extraction) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const passengers = extraction.passengers.map((passenger) => ({
        sequence: passenger.sequence,
        title: passenger.title,
        firstName: passenger.firstName,
        middleName: passenger.middleName,
        lastName: passenger.lastName,
        passengerType: passenger.passengerType,
      }));
      const segments = extraction.segments.map((segment) => ({
        sequence: segment.sequence,
        marketingAirlineCode: segment.marketingAirlineCode,
        operatingCarrierCode: segment.operatingCarrierCode,
        flightNumber: segment.flightNumber,
        reservationClass: segment.reservationClass,
        cabinClass: segment.cabinClass,
        departureAirportCode: segment.departureAirportCode,
        departureLocal: segment.departureLocal,
        departureTerminal: segment.departureTerminal,
        arrivalAirportCode: segment.arrivalAirportCode,
        arrivalLocal: segment.arrivalLocal,
        arrivalTerminal: segment.arrivalTerminal,
        reservationStatus: segment.reservationStatus,
        bookedSeats: segment.bookedSeats,
        aircraft: segment.aircraft,
        baggageStatus: segment.baggageStatus,
        baggageAllowance: segment.baggageAllowance,
        handBaggage: segment.handBaggage,
        meal: segment.meal,
        additionalServices: segment.additionalServices,
      }));
      const result = await apiFetch<{ duplicate: boolean }>(
        `${basePath}/apply`,
        {
          method: "POST",
          body: JSON.stringify({
            rawText,
            referenceYear: Number(referenceYear),
            pnr: extraction.pnr,
            passengers,
            segments,
            ...(target.kind === "booking" && {
              bookingSupplierId: bookingSupplierId || null,
            }),
            reviewNotes: reviewNotes || null,
          }),
        },
      );
      setMessage(
        result.duplicate
          ? "This exact PNR version was already imported."
          : "Reviewed PNR applied successfully.",
      );
      await loadHistory();
      await onApplied?.();
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to apply PNR data.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function paste() {
    try {
      setRawText(await navigator.clipboard.readText());
    } catch {
      setError(
        "Clipboard access was blocked. Paste into the text area manually.",
      );
    }
  }

  function updatePassenger(index: number, patch: Partial<PnrPassenger>) {
    if (!extraction) return;
    setExtraction({
      ...extraction,
      passengers: extraction.passengers.map((passenger, item) =>
        item === index ? { ...passenger, ...patch } : passenger,
      ),
    });
  }

  function updateSegment(index: number, patch: Partial<PnrSegment>) {
    if (!extraction) return;
    setExtraction({
      ...extraction,
      segments: extraction.segments.map((segment, item) =>
        item === index ? { ...segment, ...patch } : segment,
      ),
    });
  }

  const itineraryText =
    extraction?.segments
      .map(
        (segment) =>
          `${segment.journeyType}: ${segment.marketingAirlineName ?? segment.marketingAirlineCode} ${segment.flightNumber}\n` +
          `${segment.departureAirportCode} ${displayLocal(segment.departureLocal)} -> ${segment.arrivalAirportCode} ${displayLocal(segment.arrivalLocal)}\n` +
          `Duration ${minutes(segment.durationMinutes)}${segment.baggageAllowance ? ` · Baggage ${segment.baggageAllowance}` : ""}`,
      )
      .join("\n\n") ?? "";

  return (
    <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 print:border-0 print:p-0">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-950">PNR Converter</h3>
          <p className="mt-1 text-xs text-slate-500">
            Amadeus cryptic text · manual review required · provider retrieval
            is fail-closed
          </p>
        </div>
        <div className="flex gap-2 print:hidden">
          <button
            type="button"
            onClick={() => void paste()}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold"
          >
            Paste
          </button>
          <button
            type="button"
            onClick={() => {
              setRawText("");
              setExtraction(null);
              setDifferences([]);
            }}
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold"
          >
            Clear
          </button>
        </div>
      </div>

      {error && (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
      {message && (
        <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {message}
        </p>
      )}

      <div className="mt-4 flex max-w-xl flex-col gap-2 sm:flex-row">
        <label className="sr-only" htmlFor={`${basePath}-provider-pnr`}>
          Existing provider PNR
        </label>
        <input
          id={`${basePath}-provider-pnr`}
          value={providerPnr}
          onChange={(event) => setProviderPnr(event.target.value.toUpperCase())}
          maxLength={8}
          placeholder="Existing PNR"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <button
          type="button"
          disabled={busy || !providerPnr.trim()}
          onClick={() => void retrieveProviderPnr()}
          className="rounded-lg border border-cyan-700 px-3 py-2 text-xs font-semibold text-cyan-800 disabled:opacity-50"
        >
          Retrieve from provider
        </button>
      </div>

      {target.kind === "booking" && target.suppliers.length > 0 && (
        <label className="mt-4 block text-sm font-semibold print:hidden">
          Link to flight product
          <select
            value={bookingSupplierId}
            onChange={(event) => {
              setBookingSupplierId(event.target.value);
              setExtraction(null);
              setDifferences([]);
            }}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
          >
            <option value="">Booking-level itinerary</option>
            {target.suppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.label}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="mt-4 grid gap-3 md:grid-cols-[1fr_9rem] print:hidden">
        <textarea
          aria-label="Raw PNR text"
          rows={8}
          maxLength={100000}
          value={rawText}
          onChange={(event) => setRawText(event.target.value)}
          className="w-full whitespace-pre-wrap rounded-xl border border-slate-300 p-3 font-mono text-xs"
          placeholder="Paste Amadeus reservation text"
        />
        <div>
          <label className="text-xs font-semibold text-slate-600">
            Travel year
            <input
              type="number"
              min={2000}
              max={2100}
              value={referenceYear}
              onChange={(event) => setReferenceYear(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
            />
          </label>
          <button
            type="button"
            disabled={busy || !rawText.trim()}
            onClick={() => void convert()}
            className="mt-3 w-full rounded-lg bg-cyan-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Converting…" : "Convert PNR"}
          </button>
        </div>
      </div>

      {extraction && (
        <div className="mt-5 space-y-5">
          {(extraction.warnings.length > 0 || differences.length > 0) && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              {[...extraction.warnings, ...differences].map((warning) => (
                <p key={warning}>• {warning}</p>
              ))}
            </div>
          )}

          <label className="block text-sm font-semibold">
            Booking reference
            <input
              maxLength={20}
              value={extraction.pnr ?? ""}
              onChange={(event) =>
                setExtraction({
                  ...extraction,
                  pnr: event.target.value.toUpperCase() || null,
                })
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 sm:w-64"
            />
          </label>

          <div>
            <h4 className="text-sm font-semibold">Passengers and matching</h4>
            <div className="mt-2 grid gap-2 md:grid-cols-2">
              {extraction.passengers.map((passenger, index) => (
                <div
                  key={passenger.sequence}
                  className="rounded-xl border border-slate-200 p-3"
                >
                  <div className="grid grid-cols-[5rem_1fr_1fr] gap-2">
                    <input
                      aria-label="Passenger title"
                      value={passenger.title ?? ""}
                      onChange={(event) =>
                        updatePassenger(index, {
                          title: event.target.value.toUpperCase() || null,
                        })
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                    />
                    <input
                      aria-label="Passenger first name"
                      value={passenger.firstName}
                      onChange={(event) =>
                        updatePassenger(index, {
                          firstName: event.target.value.toUpperCase(),
                        })
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                    />
                    <input
                      aria-label="Passenger last name"
                      value={passenger.lastName}
                      onChange={(event) =>
                        updatePassenger(index, {
                          lastName: event.target.value.toUpperCase(),
                        })
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                    />
                  </div>
                  <p
                    className={`mt-2 text-xs font-semibold ${passenger.matchStatus === "MATCHED" ? "text-emerald-700" : "text-amber-700"}`}
                  >
                    {passenger.matchStatus?.replaceAll("_", " ") ??
                      "REVIEW REQUIRED"}
                  </p>
                  {passenger.warnings.map((warning) => (
                    <p key={warning} className="mt-1 text-xs text-amber-700">
                      {warning}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div>
            <h4 className="text-sm font-semibold">Reviewed flight segments</h4>
            <div className="mt-2 space-y-3">
              {extraction.segments.map((segment, index) => (
                <article
                  key={segment.sequence}
                  className="rounded-xl border border-slate-200 p-3"
                >
                  <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                    <input
                      aria-label="Airline code"
                      value={segment.marketingAirlineCode}
                      onChange={(event) =>
                        updateSegment(index, {
                          marketingAirlineCode:
                            event.target.value.toUpperCase(),
                        })
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                    />
                    <input
                      aria-label="Flight number"
                      value={segment.flightNumber}
                      onChange={(event) =>
                        updateSegment(index, {
                          flightNumber: event.target.value.toUpperCase(),
                        })
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                    />
                    <input
                      aria-label="Departure airport"
                      value={segment.departureAirportCode}
                      onChange={(event) =>
                        updateSegment(index, {
                          departureAirportCode:
                            event.target.value.toUpperCase(),
                        })
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                    />
                    <input
                      aria-label="Departure date and time"
                      type="datetime-local"
                      value={segment.departureLocal}
                      onChange={(event) =>
                        updateSegment(index, {
                          departureLocal: event.target.value,
                        })
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                    />
                    <input
                      aria-label="Arrival airport"
                      value={segment.arrivalAirportCode}
                      onChange={(event) =>
                        updateSegment(index, {
                          arrivalAirportCode: event.target.value.toUpperCase(),
                        })
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                    />
                    <input
                      aria-label="Arrival date and time"
                      type="datetime-local"
                      value={segment.arrivalLocal}
                      onChange={(event) =>
                        updateSegment(index, {
                          arrivalLocal: event.target.value,
                        })
                      }
                      className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                    />
                  </div>
                  <p className="mt-2 text-sm text-slate-600">
                    {segment.marketingAirlineName ?? "Unknown airline"} ·{" "}
                    {segment.departureAirportName ??
                      segment.departureAirportCode}{" "}
                    to{" "}
                    {segment.arrivalAirportName ?? segment.arrivalAirportCode} ·{" "}
                    {minutes(segment.durationMinutes)}
                  </p>
                  {segment.warnings.map((warning) => (
                    <p key={warning} className="mt-1 text-xs text-amber-700">
                      {warning}
                    </p>
                  ))}
                </article>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-slate-950 p-5 text-white">
            <div className="flex flex-wrap justify-between gap-2">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-cyan-300">
                  Flight itinerary
                </p>
                <p className="mt-1 text-sm text-slate-300">
                  Customer-readable preview
                </p>
              </div>
              <div className="flex gap-2 print:hidden">
                <button
                  type="button"
                  onClick={() =>
                    void navigator.clipboard.writeText(itineraryText)
                  }
                  className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold"
                >
                  Copy
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold"
                >
                  Print / PDF
                </button>
              </div>
            </div>
            <div className="mt-4 space-y-4">
              {extraction.segments.map((segment) => (
                <article
                  key={`preview-${segment.sequence}`}
                  className="rounded-xl bg-white/5 p-4"
                >
                  <p className="text-xs font-bold uppercase text-cyan-300">
                    {segment.journeyType.replaceAll("_", " ")} · Journey{" "}
                    {segment.journeyIndex}
                  </p>
                  <p className="mt-1 text-lg font-semibold">
                    {segment.marketingAirlineName ??
                      segment.marketingAirlineCode}{" "}
                    {segment.flightNumber}
                  </p>
                  {segment.operatingCarrierCode &&
                    segment.operatingCarrierCode !==
                      segment.marketingAirlineCode && (
                      <p className="text-xs text-slate-300">
                        Operated by{" "}
                        {segment.operatingCarrierName ??
                          segment.operatingCarrierCode}
                      </p>
                    )}
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <p>
                      <strong>{segment.departureAirportCode}</strong> ·{" "}
                      {displayLocal(segment.departureLocal)}
                      <br />
                      <span className="text-sm text-slate-300">
                        {segment.departureAirportName ??
                          "Airport name requires review"}
                        {segment.departureTerminal
                          ? ` · Terminal ${segment.departureTerminal}`
                          : ""}
                      </span>
                    </p>
                    <p>
                      <strong>{segment.arrivalAirportCode}</strong> ·{" "}
                      {displayLocal(segment.arrivalLocal)}
                      {(segment.overnightDayOffset ?? 0) !== 0
                        ? ` · ${segment.overnightDayOffset! > 0 ? "+" : ""}${segment.overnightDayOffset} day`
                        : ""}
                      <br />
                      <span className="text-sm text-slate-300">
                        {segment.arrivalAirportName ??
                          "Airport name requires review"}
                        {segment.arrivalTerminal
                          ? ` · Terminal ${segment.arrivalTerminal}`
                          : ""}
                      </span>
                    </p>
                  </div>
                  <p className="mt-3 text-sm text-slate-300">
                    Duration {minutes(segment.durationMinutes)} · Cabin{" "}
                    {segment.cabinClass ?? "Unknown"} · Status{" "}
                    {segment.reservationStatus ?? "Unknown"} · Baggage{" "}
                    {segment.baggageAllowance ??
                      segment.baggageStatus.replaceAll("_", " ")}
                  </p>
                  {segment.layoverMinutes !== null && (
                    <p className="mt-2 text-sm font-semibold text-amber-300">
                      Connection: {minutes(segment.layoverMinutes)}
                    </p>
                  )}
                </article>
              ))}
            </div>
          </div>

          <label className="block text-sm font-semibold print:hidden">
            Review / revision notes
            <textarea
              rows={2}
              maxLength={1000}
              value={reviewNotes}
              onChange={(event) => setReviewNotes(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 p-2"
            />
          </label>
          {canApply && (
            <button
              type="button"
              disabled={busy || !extraction.segments.length}
              onClick={() => void apply()}
              className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 print:hidden"
            >
              Apply reviewed itinerary
            </button>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className="mt-5 border-t border-slate-200 pt-4">
          <h4 className="text-sm font-semibold">Import history</h4>
          <div className="mt-2 flex flex-wrap gap-2">
            {history.map((item) => (
              <span
                key={item.id}
                className={`rounded-full px-3 py-1 text-xs ${item.isCurrent ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"}`}
              >
                {item.pnr ?? "No PNR"} ·{" "}
                {target.kind === "booking"
                  ? (item.bookingSupplier?.description ?? "Booking level")
                  : "Sales product"}{" "}
                · {item.status} ·{" "}
                {new Date(item.importedAt).toLocaleString("en-GB")}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
