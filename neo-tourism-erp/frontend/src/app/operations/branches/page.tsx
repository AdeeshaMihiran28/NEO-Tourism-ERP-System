import { BranchManagementWorkspace } from "@/components/branch-management-workspace";

export default function Page() {
  return (
    <main className="mx-auto max-w-7xl px-5 py-8 sm:px-8">
      <header>
        <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">Administration</p>
        <h1 className="mt-2 text-3xl font-semibold text-slate-950">Branch management</h1>
        <p className="mt-2 text-slate-600">Configure operational branches and select an explicitly assigned active branch.</p>
      </header>
      <BranchManagementWorkspace />
    </main>
  );
}
