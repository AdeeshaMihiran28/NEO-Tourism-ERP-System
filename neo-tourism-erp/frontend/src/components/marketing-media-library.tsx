"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { apiDownload, apiFetch } from "@/lib/api/client";

type Asset = {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  width: number | null;
  height: number | null;
  category: string | null;
  tags: string[];
  archivedAt: string | null;
  createdAt: string;
  uploadedBy: { firstName: string; lastName: string };
  reused?: boolean;
};

export function MarketingMediaLibrary() {
  const { hasPermission } = useAuth();
  const [assets, setAssets] = useState<Asset[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [category, setCategory] = useState("");
  const [tags, setTags] = useState("");
  const [description, setDescription] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [preview, setPreview] = useState<{
    id: string;
    url: string;
    type: string;
  } | null>(null);
  const load = useCallback(async () => {
    try {
      setAssets(
        await apiFetch<Asset[]>(`/marketing/assets?archived=${showArchived}`),
      );
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load media.");
    }
  }, [showArchived]);
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  async function upload(files: File[]) {
    if (!files.length || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const results: Asset[] = [];
      for (const file of files) {
        const body = new FormData();
        body.append("file", file);
        if (category) body.append("category", category);
        if (tags) body.append("tags", tags);
        if (description) body.append("description", description);
        results.push(
          await apiFetch<Asset>("/marketing/assets", { method: "POST", body }),
        );
      }
      setNotice(
        `${results.length} file(s) processed; ${results.filter((x) => x.reused).length} reused without another copy.`,
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function open(asset: Asset) {
    try {
      const blob = await apiDownload(`/marketing/assets/${asset.id}/file`);
      setPreview({
        id: asset.id,
        url: URL.createObjectURL(blob),
        type: asset.mimeType,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Preview failed.");
    }
  }

  async function archive(asset: Asset) {
    try {
      await apiFetch(`/marketing/assets/${asset.id}/archive`, {
        method: "PATCH",
        body: JSON.stringify({ archived: !asset.archivedAt }),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed.");
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8">
      <p className="text-sm font-bold uppercase tracking-[.2em] text-violet-700">
        Neo Marketing
      </p>
      <h1 className="mt-1 text-3xl font-semibold">Media Library</h1>
      <p className="mt-2 text-sm text-slate-600">
        Upload once, then choose the same asset in multiple content versions.
        Private previews require ERP access.
      </p>
      {hasPermission("marketing.content.create") && (
        <>
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              maxLength={80}
              placeholder="Category (optional)"
              className="rounded-xl border p-3 text-sm"
            />
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              maxLength={500}
              placeholder="Tags, separated by commas"
              className="rounded-xl border p-3 text-sm"
            />
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={500}
              placeholder="Description (optional)"
              className="rounded-xl border p-3 text-sm"
            />
          </div>
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void upload(Array.from(e.dataTransfer.files));
            }}
            className="mt-6 flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-violet-300 bg-violet-50 p-5 text-center text-sm text-violet-900"
          >
            <strong>
              {busy
                ? "Uploading…"
                : "Drop images or short MP4 clips here, or choose files"}
            </strong>
            <span className="mt-1 text-xs">
              JPEG, PNG, WebP, MP4 · 10 MB per file
            </span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4"
              multiple
              disabled={busy}
              className="mt-3 max-w-full text-xs"
              onChange={(e) => {
                void upload(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </label>
        </>
      )}
      <label className="mt-5 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={showArchived}
          onChange={(e) => setShowArchived(e.target.checked)}
        />{" "}
        Show archived assets
      </label>
      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-red-700">
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="mt-4 rounded-xl bg-emerald-50 p-3 text-emerald-800"
        >
          {notice}
        </p>
      )}
      <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {assets.map((asset) => (
          <article
            key={asset.id}
            className="rounded-2xl border bg-white p-4 shadow-sm"
          >
            <p className="truncate font-semibold" title={asset.fileName}>
              {asset.fileName}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {asset.mimeType} · {(asset.fileSize / 1024 / 1024).toFixed(2)} MB
              {asset.width && asset.height
                ? ` · ${asset.width} × ${asset.height}`
                : ""}
            </p>
            <p className="mt-2 text-xs text-slate-500">
              {asset.uploadedBy.firstName} {asset.uploadedBy.lastName} ·{" "}
              {new Date(asset.createdAt).toLocaleString()}
            </p>
            {asset.archivedAt && (
              <p className="mt-2 text-xs font-semibold text-amber-700">
                Archived
              </p>
            )}
            <div className="mt-3 flex gap-3 text-sm font-semibold">
              <button
                type="button"
                onClick={() => void open(asset)}
                className="text-violet-700"
              >
                Preview
              </button>
              {hasPermission("marketing.content.edit") && (
                <button
                  type="button"
                  onClick={() => void archive(asset)}
                  className="text-slate-600"
                >
                  {asset.archivedAt ? "Restore" : "Archive"}
                </button>
              )}
            </div>
            {preview?.id === asset.id && (
              <div className="mt-3 overflow-hidden rounded-xl bg-slate-50 p-2">
                {preview.type.startsWith("image/") ? (
                  <img
                    src={preview.url}
                    alt={asset.fileName}
                    className="max-h-72 w-full object-contain"
                  />
                ) : (
                  <video
                    controls
                    src={preview.url}
                    className="max-h-72 w-full"
                  />
                )}
              </div>
            )}
          </article>
        ))}
      </div>
      {!assets.length && !error && (
        <p className="mt-8 rounded-2xl border bg-white p-8 text-center text-slate-500">
          No media assets yet.
        </p>
      )}
    </main>
  );
}
