"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { apiFetch } from "@/lib/api/client";
import type { ContentDetail, ContentOptions } from "@/types/marketing-content";

export function MarketingContentDetail({ id }: { id: string }) {
  const { hasPermission } = useAuth();
  const [content, setContent] = useState<ContentDetail | null>(null);
  const [options, setOptions] = useState<ContentOptions | null>(null);
  const [assets, setAssets] = useState<
    Array<{ id: string; fileName: string; mimeType: string }>
  >([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setContent(await apiFetch<ContentDetail>(`/marketing/content/${id}`));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load content.");
    }
  }, [id]);
  useEffect(() => {
    void Promise.resolve().then(load);
    if (hasPermission("marketing.content.assign"))
      void apiFetch<ContentOptions>("/marketing/content/options").then(
        setOptions,
      );
    if (hasPermission("marketing.content.version.create"))
      void apiFetch<Array<{ id: string; fileName: string; mimeType: string }>>(
        "/marketing/assets",
      )
        .then(setAssets)
        .catch(() => setAssets([]));
  }, [hasPermission, load]);
  async function action(path: string, method = "POST", body: object = {}) {
    try {
      await apiFetch(`/marketing/content/${id}/${path}`, {
        method,
        body: JSON.stringify(body),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.");
    }
  }
  async function version(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const fields = clean(Object.fromEntries(form.entries()));
    delete fields.selectedChannels;
    await action("versions", "POST", {
      ...fields,
      selectedChannels: form.getAll("selectedChannels").map(String),
    });
    e.currentTarget.reset();
  }
  async function comment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget).entries());
    await action("comments", "POST", data);
    e.currentTarget.reset();
  }
  async function schedule(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget).entries());
    await action("publications", "POST", {
      channel: data.channel,
      scheduledAt: new Date(String(data.scheduledAt)).toISOString(),
      mode: data.mode,
      ...(data.mode === "MOCK" ? { mockScenario: data.mockScenario } : {}),
    });
    e.currentTarget.reset();
  }
  async function publish(publication: ContentDetail["publications"][number]) {
    try {
      await apiFetch(
        `/marketing/publications/${publication.id}/${publication.mode === "MOCK" ? "mock-run" : "publish"}`,
        {
          method: "POST",
          body: "{}",
        },
      );
      await load();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Publication confirmation failed.",
      );
    }
  }
  if (!content) return <main className="p-8">{error || "Loading…"}</main>;
  const currentApproval = content.approvals.find(
    (x) => x.contentVersion.id === content.currentVersion?.id,
  );
  return (
    <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8">
      <Link
        href="/marketing/content"
        className="text-sm font-semibold text-violet-700"
      >
        ← NEO FLOW
      </Link>
      <div className="mt-4 flex flex-wrap justify-between gap-4">
        <div>
          <p className="font-mono text-sm text-slate-500">
            {content.contentCode}
          </p>
          <h1 className="text-3xl font-semibold">{content.title}</h1>
        </div>
        <Stage value={content.stage} />
      </div>
      {content.reviewRequired && (
        <p className="mt-5 rounded-xl bg-amber-100 p-4 font-semibold text-amber-900">
          Creative review required
          <br />
          <span className="font-normal">{content.dealReviewReason}</span>
        </p>
      )}
      {error && (
        <p className="mt-4 rounded-xl bg-red-50 p-4 text-red-700">{error}</p>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        {content.stage === "IDEA" &&
          hasPermission("marketing.content.edit") && (
            <button
              onClick={() =>
                void action("stage", "PATCH", { stage: "CREATING" })
              }
              className="button"
            >
              Start Creating
            </button>
          )}
        {content.stage === "CREATING" &&
          hasPermission("marketing.content.submit_review") && (
            <button
              onClick={() => void action("submit-review")}
              className="button-primary"
            >
              Submit for Review
            </button>
          )}
      </div>
      {hasPermission("marketing.content.assign") && (
        <label className="mt-5 block max-w-sm text-sm">
          Assign creative
          <select
            value={content.assignedUser?.id ?? ""}
            onChange={(e) =>
              e.target.value &&
              void action("assign", "POST", { userId: e.target.value })
            }
            className="mt-1 w-full rounded-xl border p-3"
          >
            <option value="">Unassigned</option>
            {options?.users.map((x) => (
              <option value={x.id} key={x.id}>
                {x.firstName} {x.lastName}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="mt-7 grid gap-5 lg:grid-cols-2">
        <Panel title="Content Information">
          <Rows
            rows={[
              ["Type", content.contentType.replaceAll("_", " ")],
              [
                "Assigned",
                content.assignedUser
                  ? `${content.assignedUser.firstName} ${content.assignedUser.lastName}`
                  : "Unassigned",
              ],
              [
                "Deadline",
                content.deadline
                  ? new Date(content.deadline).toLocaleDateString("en-GB")
                  : "—",
              ],
              ["Priority", content.priority],
              ["Campaign", content.campaign?.name ?? "—"],
              ["Deal", content.deal?.dealCode ?? "—"],
              ["Description", content.description ?? "—"],
            ]}
          />
        </Panel>
        <Panel title="Creative Preview">
          <p className="text-sm text-slate-500">Current Version</p>
          <p className="text-3xl font-bold">
            {content.currentVersion
              ? `V${content.currentVersion.versionNumber}`
              : "No version"}
          </p>
          {content.versions[0] && (
            <div className="mt-4 space-y-2 text-sm">
              <p>
                <strong>File:</strong>{" "}
                {content.versions[0].fileName ?? "Metadata/copy only"}
              </p>
              {content.versions[0].caption && (
                <p>
                  <strong>Caption:</strong> {content.versions[0].caption}
                </p>
              )}
              {!!content.versions[0].selectedChannels.length && (
                <p>
                  <strong>Selected destinations:</strong>{" "}
                  {content.versions[0].selectedChannels.join(", ")}
                </p>
              )}
              {content.versions[0].facebookCaption && (
                <p>
                  <strong>Facebook:</strong>{" "}
                  {content.versions[0].facebookCaption}
                </p>
              )}
              {content.versions[0].instagramCaption && (
                <p>
                  <strong>Instagram:</strong>{" "}
                  {content.versions[0].instagramCaption}
                </p>
              )}
              {content.versions[0].copyText && (
                <p className="whitespace-pre-wrap">
                  <strong>Copy:</strong> {content.versions[0].copyText}
                </p>
              )}
            </div>
          )}
        </Panel>
        <Panel title="Approval">
          <p className="font-semibold">
            {currentApproval?.status ?? "Not submitted"}
          </p>
          {currentApproval?.reviewer && (
            <p className="mt-2 text-sm">
              Reviewer: {currentApproval.reviewer.firstName}{" "}
              {currentApproval.reviewer.lastName}
            </p>
          )}
          {currentApproval?.comment && (
            <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm">
              {currentApproval.comment}
            </p>
          )}
        </Panel>
        <Panel title="Publication">
          {content.stage === "READY" &&
            hasPermission("marketing.calendar.create") && (
              <form onSubmit={schedule} className="mb-4 grid gap-3">
                <select
                  name="channel"
                  required
                  className="rounded-xl border p-3"
                >
                  {[
                    "WEBSITE",
                    "FACEBOOK",
                    "INSTAGRAM",
                    "EMAIL",
                    "PAID_ADS",
                    "NEOTRIO",
                    "OTHER",
                  ]
                    .filter(
                      (channel) =>
                        !content.currentVersion?.selectedChannels.length ||
                        content.currentVersion.selectedChannels.includes(
                          channel,
                        ),
                    )
                    .map((channel) => (
                      <option key={channel}>{channel}</option>
                    ))}
                </select>
                <select
                  name="mode"
                  className="rounded-xl border p-3"
                  defaultValue="MANUAL_UNVERIFIED"
                >
                  <option value="MANUAL_UNVERIFIED">
                    Manual record (external result unverified)
                  </option>
                  <option value="MOCK">Mock publishing (local only)</option>
                </select>
                <select
                  name="mockScenario"
                  className="rounded-xl border p-3"
                  defaultValue="SUCCESS"
                >
                  <option value="SUCCESS">Mock success</option>
                  <option value="RATE_LIMIT">Simulate rate limit</option>
                  <option value="EXPIRED_AUTH">
                    Simulate expired authorization
                  </option>
                  <option value="UNSUPPORTED_MEDIA">
                    Simulate unsupported media
                  </option>
                </select>
                <input
                  name="scheduledAt"
                  type="datetime-local"
                  required
                  className="rounded-xl border p-3"
                />
                <button className="button-primary">
                  Schedule approved version
                </button>
              </form>
            )}
          <div className="space-y-3">
            {content.publications.map((publication) => (
              <div
                key={publication.id}
                className="rounded-xl bg-slate-50 p-3 text-sm"
              >
                <p className="font-semibold">
                  {publication.channel} ·{" "}
                  {publication.mode === "MOCK" ? "MOCK" : "MANUAL, UNVERIFIED"}{" "}
                  · {publication.status}
                </p>
                <p className="text-xs text-slate-500">
                  {publication.publishedAt
                    ? `${publication.mode === "MOCK" ? "Mock processed" : "Manually reported"} ${new Date(publication.publishedAt).toLocaleString("en-GB")}`
                    : publication.scheduledAt
                      ? `Scheduled ${new Date(publication.scheduledAt).toLocaleString("en-GB")}`
                      : "Not scheduled"}
                </p>
                {publication.lastError && (
                  <p className="mt-1 text-xs text-rose-700">
                    Mock failure: {publication.lastError}
                  </p>
                )}
                {(publication.status === "SCHEDULED" ||
                  (publication.mode === "MOCK" &&
                    publication.status === "FAILED")) &&
                  hasPermission("marketing.content.publish") && (
                    <button
                      onClick={() => void publish(publication)}
                      className="mt-2 font-semibold text-emerald-700"
                    >
                      {publication.mode === "MOCK"
                        ? "Run mock publication"
                        : "Record manual publication"}
                    </button>
                  )}
              </div>
            ))}
            {!content.publications.length && (
              <p className="text-sm text-slate-500">
                No publication scheduled.
              </p>
            )}
          </div>
        </Panel>
        <Panel title="Add Version">
          {hasPermission("marketing.content.version.create") ? (
            <form onSubmit={version} className="space-y-3">
              <label className="block text-sm">
                Media asset
                <select
                  name="assetId"
                  className="mt-1 w-full rounded-xl border p-3"
                >
                  <option value="">Copy or caption only</option>
                  {assets.map((asset) => (
                    <option key={asset.id} value={asset.id}>
                      {asset.fileName} ({asset.mimeType})
                    </option>
                  ))}
                </select>
              </label>
              <Link
                href="/marketing/media"
                className="text-sm font-semibold text-violet-700"
              >
                Open Media Library
              </Link>
              <label className="block text-sm">
                Caption
                <textarea
                  name="caption"
                  className="mt-1 w-full rounded-xl border p-3"
                />
              </label>
              <fieldset className="rounded-xl border p-3 text-sm">
                <legend className="font-semibold">
                  Destinations for this version
                </legend>
                <div className="flex gap-5">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="selectedChannels"
                      value="FACEBOOK"
                    />
                    Facebook
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="selectedChannels"
                      value="INSTAGRAM"
                    />
                    Instagram
                  </label>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Selections are included in approval. New selections require a
                  new version.
                </p>
              </fieldset>
              <label className="block text-sm">
                Facebook caption override
                <textarea
                  name="facebookCaption"
                  className="mt-1 w-full rounded-xl border p-3"
                />
              </label>
              <label className="block text-sm">
                Instagram caption override
                <textarea
                  name="instagramCaption"
                  className="mt-1 w-full rounded-xl border p-3"
                />
              </label>
              <label className="block text-sm">
                Copy text
                <textarea
                  name="copyText"
                  className="mt-1 w-full rounded-xl border p-3"
                />
              </label>
              <button className="button-primary">Create New Version</button>
            </form>
          ) : (
            <p className="text-sm text-slate-500">
              You cannot upload versions.
            </p>
          )}
        </Panel>
        <Panel title="Version History">
          <div className="space-y-3">
            {content.versions.map((v) => (
              <div key={v.id} className="rounded-xl bg-slate-50 p-3">
                <div className="flex justify-between">
                  <strong>V{v.versionNumber}</strong>
                  <span className="text-xs">
                    {new Date(v.createdAt).toLocaleString("en-GB")}
                  </span>
                </div>
                <p className="text-sm">
                  {v.fileName ?? "Copy / caption version"}
                </p>
                <p className="text-xs text-slate-500">
                  {v.approvals[0]?.status ?? "NOT SUBMITTED"}
                </p>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Comments">
          <div className="space-y-3">
            {content.comments.map((c) => (
              <div key={c.id} className="rounded-xl bg-slate-50 p-3">
                <p className="text-sm">{c.comment}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {c.user.firstName} {c.user.lastName}
                </p>
              </div>
            ))}
          </div>
          {hasPermission("marketing.content.comment") && (
            <form onSubmit={comment} className="mt-4 flex gap-2">
              <input
                required
                name="comment"
                placeholder="Add collaboration comment"
                className="min-w-0 flex-1 rounded-xl border p-3"
              />
              <button className="button">Add</button>
            </form>
          )}
        </Panel>
      </div>
    </main>
  );
}
function Panel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border bg-white p-6">
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
function Rows({ rows }: { rows: string[][] }) {
  return (
    <dl className="space-y-3">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs font-bold uppercase text-slate-500">{k}</dt>
          <dd className="mt-1 whitespace-pre-wrap text-sm">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
function Stage({ value }: { value: string }) {
  return (
    <span className="h-fit rounded-full bg-violet-100 px-4 py-2 text-sm font-bold text-violet-800">
      {value}
    </span>
  );
}
function clean(value: Record<string, FormDataEntryValue>) {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => String(item).trim() !== ""),
  );
}
