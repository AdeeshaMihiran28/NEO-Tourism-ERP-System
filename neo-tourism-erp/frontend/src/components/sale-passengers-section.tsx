"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiDownload, apiFetch, ApiError } from "@/lib/api/client";
import type {
  PassengerType,
  PassportExtraction,
  SaleSubmissionPassenger,
} from "@/types/sale";

interface PassengerFields {
  title: string;
  firstName: string;
  middleName: string;
  lastName: string;
  passengerType: PassengerType;
  dateOfBirth: string;
  nationality: string;
  passportNumber: string;
  passportExpiryDate: string;
}

type ReusablePassenger = Omit<SaleSubmissionPassenger, "passportDocument">;

const emptyFields: PassengerFields = {
  title: "",
  firstName: "",
  middleName: "",
  lastName: "",
  passengerType: "ADULT",
  dateOfBirth: "",
  nationality: "",
  passportNumber: "",
  passportExpiryDate: "",
};

function fieldsFrom(passenger: SaleSubmissionPassenger): PassengerFields {
  return {
    title: passenger.title,
    firstName: passenger.firstName,
    middleName: passenger.middleName ?? "",
    lastName: passenger.lastName,
    passengerType: passenger.passengerType,
    dateOfBirth: passenger.dateOfBirth?.slice(0, 10) ?? "",
    nationality: passenger.nationality ?? "",
    passportNumber: passenger.passportNumber ?? "",
    passportExpiryDate: passenger.passportExpiryDate?.slice(0, 10) ?? "",
  };
}

function payload(fields: PassengerFields) {
  return {
    ...fields,
    middleName: fields.middleName || null,
    dateOfBirth: fields.dateOfBirth || null,
    nationality: fields.nationality || null,
    passportNumber: fields.passportNumber || null,
    passportExpiryDate: fields.passportExpiryDate || null,
  };
}

function statusClass(status: SaleSubmissionPassenger["verificationStatus"]) {
  if (status === "VERIFIED") return "bg-emerald-50 text-emerald-800";
  if (status === "REVIEW_REQUIRED") return "bg-amber-50 text-amber-800";
  return "bg-slate-100 text-slate-700";
}

export function SalePassengersSection({
  submissionId,
  passengers,
  canEdit,
  onReload,
}: {
  submissionId: string;
  passengers: SaleSubmissionPassenger[];
  canEdit: boolean;
  onReload: () => Promise<void>;
}) {
  const [available, setAvailable] = useState<ReusablePassenger[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fields, setFields] = useState<PassengerFields>(emptyFields);
  const [extraction, setExtraction] = useState<PassportExtraction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!canEdit) return;
    apiFetch<ReusablePassenger[]>(
      `/sale-submissions/${submissionId}/passengers/available`,
    )
      .then(setAvailable)
      .catch((caught) =>
        setError(
          caught instanceof ApiError
            ? caught.message
            : "Unable to load reusable passengers.",
        ),
      );
  }, [canEdit, submissionId, passengers.length]);

  function startCreate() {
    setEditingId("new");
    setFields(emptyFields);
    setExtraction(null);
    setError("");
  }

  function startEdit(passenger: SaleSubmissionPassenger) {
    setEditingId(passenger.id);
    setFields(fieldsFrom(passenger));
    setExtraction(passenger.passportDocument?.extraction ?? null);
    setError("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await apiFetch(
        editingId === "new"
          ? `/sale-submissions/${submissionId}/passengers`
          : `/sale-submissions/${submissionId}/passengers/${editingId}`,
        {
          method: editingId === "new" ? "POST" : "PATCH",
          body: JSON.stringify(payload(fields)),
        },
      );
      setEditingId(null);
      setExtraction(null);
      await onReload();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "Unable to save passenger.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function reuse(customerPassengerId: string) {
    setBusy(true);
    setError("");
    try {
      await apiFetch(`/sale-submissions/${submissionId}/passengers`, {
        method: "POST",
        body: JSON.stringify({ customerPassengerId }),
      });
      await onReload();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "Unable to reuse passenger.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function remove(passengerId: string) {
    if (!window.confirm("Remove this passenger from the draft Payment Card?")) return;
    setBusy(true);
    try {
      await apiFetch(
        `/sale-submissions/${submissionId}/passengers/${passengerId}`,
        { method: "DELETE" },
      );
      await onReload();
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "Unable to remove passenger.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function upload(passenger: SaleSubmissionPassenger, file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      const updated = await apiFetch<SaleSubmissionPassenger>(
        `/sale-submissions/${submissionId}/passengers/${passenger.id}/passport`,
        { method: "POST", body },
      );
      startEdit(updated);
      const values = updated.passportDocument?.extraction;
      if (values) {
        setFields((current) => ({
          ...current,
          lastName: values.surname ?? current.lastName,
          nationality: values.nationality ?? current.nationality,
          passportNumber: values.passportNumber ?? current.passportNumber,
          dateOfBirth: values.dateOfBirth ?? current.dateOfBirth,
          passportExpiryDate:
            values.passportExpiryDate ?? current.passportExpiryDate,
        }));
      }
      await onReload();
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to scan passport image.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (!editingId || editingId === "new") return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(
        `/sale-submissions/${submissionId}/passengers/${editingId}/verify`,
        {
          method: "PATCH",
          body: JSON.stringify({ ...payload(fields), confirmAccurate: true }),
        },
      );
      setEditingId(null);
      setExtraction(null);
      await onReload();
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to verify passenger.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function viewPassport(passenger: SaleSubmissionPassenger) {
    if (!passenger.passportDocument) return;
    try {
      const blob = await apiDownload(
        `/sale-submissions/${submissionId}/passengers/${passenger.id}/passport/${passenger.passportDocument.id}`,
      );
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : "Unable to view passport.",
      );
    }
  }

  const linkedIds = new Set(passengers.map((item) => item.customerPassengerId));

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-950">Passengers</h2>
          <p className="mt-1 text-sm text-slate-600">
            The payer and passengers remain separate. Passport values require manual
            verification.
          </p>
        </div>
        {canEdit && !editingId && (
          <button
            type="button"
            onClick={startCreate}
            className="rounded-xl bg-cyan-700 px-4 py-2 text-sm font-semibold text-white"
          >
            Add passenger
          </button>
        )}
      </div>

      {error && (
        <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      )}

      {canEdit && available.some((item) => !linkedIds.has(item.id)) && (
        <div className="mt-4 rounded-xl border border-cyan-100 bg-cyan-50/50 p-4">
          <p className="text-sm font-semibold text-slate-900">
            Reuse a verified passenger
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {available
              .filter((item) => !linkedIds.has(item.id))
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void reuse(item.id)}
                  className="rounded-lg border border-cyan-200 bg-white px-3 py-2 text-sm font-semibold text-cyan-800"
                >
                  {item.firstName} {item.lastName}
                </button>
              ))}
          </div>
        </div>
      )}

      {editingId && (
        <form onSubmit={save} className="mt-5 rounded-xl border border-cyan-200 bg-cyan-50/30 p-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Title" required value={fields.title} onChange={(title) => setFields({ ...fields, title })} />
            <Field label="First name" required value={fields.firstName} onChange={(firstName) => setFields({ ...fields, firstName })} />
            <Field label="Middle name" value={fields.middleName} onChange={(middleName) => setFields({ ...fields, middleName })} />
            <Field label="Surname" required value={fields.lastName} onChange={(lastName) => setFields({ ...fields, lastName })} />
            <label className="text-sm font-medium text-slate-700">
              Passenger type
              <select
                value={fields.passengerType}
                onChange={(event) => setFields({ ...fields, passengerType: event.target.value as PassengerType })}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5"
              >
                <option value="ADULT">Adult</option>
                <option value="CHILD">Child</option>
                <option value="INFANT">Infant</option>
              </select>
            </label>
            <Field label="Date of birth" type="date" value={fields.dateOfBirth} onChange={(dateOfBirth) => setFields({ ...fields, dateOfBirth })} />
            <Field label="Nationality" value={fields.nationality} onChange={(nationality) => setFields({ ...fields, nationality })} />
            <Field label="Passport number" value={fields.passportNumber} onChange={(passportNumber) => setFields({ ...fields, passportNumber })} />
            <Field label="Passport expiry" type="date" value={fields.passportExpiryDate} onChange={(passportExpiryDate) => setFields({ ...fields, passportExpiryDate })} />
          </div>

          {extraction && (
            <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-semibold">Passport extraction requires review</p>
              {extraction.givenNames && (
                <p className="mt-1">
                  MRZ given names: {extraction.givenNames}. Allocate first and middle
                  names manually.
                </p>
              )}
              <p className="mt-1">
                OCR confidence: {extraction.confidence.toFixed(1)}% · MRZ checks: {extraction.mrzChecksumValid === true ? "valid" : extraction.mrzChecksumValid === false ? "invalid" : "not detected"}
              </p>
              {extraction.warnings.map((warning) => (
                <p key={warning} className="mt-1">• {warning}</p>
              ))}
            </div>
          )}

          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setEditingId(null)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold">Cancel</button>
            <button disabled={busy} className="rounded-xl border border-cyan-300 bg-white px-4 py-2 text-sm font-semibold text-cyan-800 disabled:opacity-50">Save details</button>
            {editingId !== "new" && extraction && (
              <button type="button" disabled={busy} onClick={() => void verify()} className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Confirm and verify</button>
            )}
          </div>
        </form>
      )}

      <div className="mt-5 space-y-3">
        {passengers.map((passenger) => (
          <article key={passenger.id} className="rounded-xl border border-slate-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-slate-950">
                    {passenger.title} {passenger.firstName} {passenger.middleName ?? ""} {passenger.lastName}
                  </p>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusClass(passenger.verificationStatus)}`}>
                    {passenger.verificationStatus.replaceAll("_", " ")}
                  </span>
                </div>
                <p className="mt-1 text-sm text-slate-600">
                  {passenger.passengerType} · Age at travel {passenger.ageAtTravel ?? "not available"} · Passport {passenger.passportNumber ?? "not recorded"}
                </p>
                {passenger.classificationReviewNote && (
                  <p className="mt-1 text-xs text-amber-700">{passenger.classificationReviewNote}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-3 text-sm font-semibold">
                {passenger.passportDocument && (
                  <button type="button" onClick={() => void viewPassport(passenger)} className="text-cyan-700">View passport</button>
                )}
                {canEdit && (
                  <>
                    <label className="cursor-pointer text-cyan-700">
                      Scan passport
                      <input type="file" accept="image/jpeg,image/png" className="sr-only" disabled={busy} onChange={(event) => void upload(passenger, event.target.files?.[0])} />
                    </label>
                    <button type="button" onClick={() => startEdit(passenger)} className="text-cyan-700">Edit</button>
                    <button type="button" onClick={() => void remove(passenger.id)} className="text-red-700">Remove</button>
                  </>
                )}
              </div>
            </div>
          </article>
        ))}
        {!passengers.length && (
          <p className="rounded-xl bg-slate-50 p-6 text-center text-sm text-slate-500">
            No passengers added. Add at least one passenger before submission.
          </p>
        )}
      </div>
    </section>
  );
}

function Field({
  label,
  value,
  onChange,
  required = false,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  type?: string;
}) {
  return (
    <label className="text-sm font-medium text-slate-700">
      {label}
      <input
        required={required}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5"
      />
    </label>
  );
}
