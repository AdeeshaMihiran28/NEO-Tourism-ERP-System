import { HistoricalImportWorkspace } from "@/components/historical-import-workspace";

export default function Page() {
  return (
    <main className="mx-auto max-w-[1500px] px-5 py-8 sm:px-8">
      <header>
        <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">Admin & Operations</p>
        <h1 className="mt-2 text-3xl font-semibold text-slate-950">Historical data migration</h1>
        <p className="mt-2 text-slate-600">Validate, approve and import protected historical CSV/XLSX records without changing live bookings or payment ledgers.</p>
      </header>
      <HistoricalImportWorkspace />
    </main>
  );
}
