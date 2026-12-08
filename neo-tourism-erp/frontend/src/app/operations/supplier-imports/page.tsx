import { SupplierImportWorkspace } from "@/components/supplier-import-workspace";

export default function Page() {
  return (
    <main className="mx-auto max-w-7xl px-5 py-8 sm:px-8">
      <header className="max-w-3xl">
        <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">
          Admin &amp; Operations
        </p>
        <h1 className="mt-2 text-3xl font-semibold text-slate-950">
          Supplier Email Imports
        </h1>
        <p className="mt-2 text-slate-600">
          Parse supplier confirmations, compare them with Booking Folders and
          apply only reviewed data.
        </p>
      </header>
      <SupplierImportWorkspace />
    </main>
  );
}
