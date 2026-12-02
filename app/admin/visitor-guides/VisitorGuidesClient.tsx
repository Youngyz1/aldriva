"use client";

import { useMemo, useState } from "react";
import {
  IconAlertTriangle,
  IconCheck,
  IconEdit,
  IconPlus,
  IconWorldOff,
} from "@tabler/icons-react";
import { detectGuideFeeWarnings } from "@/lib/visitor-assistant/guide-admin";
import { VisitorAssistantHealthPanel } from "@/components/admin/visitor-guides/VisitorAssistantHealthPanel";

export interface VisitorGuideRow {
  id: string;
  slug: string;
  category: string;
  status: "draft" | "published";
  title_en: string;
  body_en: string;
  keywords_en: string[];
  title_fr: string;
  body_fr: string;
  keywords_fr: string[];
  sort_order: number;
  updated_by: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

interface FormState {
  slug: string;
  category: string;
  status: "draft" | "published";
  title_en: string;
  body_en: string;
  keywords_en: string;
  title_fr: string;
  body_fr: string;
  keywords_fr: string;
  sort_order: string;
}

const EMPTY_FORM: FormState = {
  slug: "",
  category: "platform",
  status: "draft",
  title_en: "",
  body_en: "",
  keywords_en: "",
  title_fr: "",
  body_fr: "",
  keywords_fr: "",
  sort_order: "0",
};

function rowToForm(row: VisitorGuideRow): FormState {
  return {
    slug: row.slug,
    category: row.category,
    status: row.status,
    title_en: row.title_en,
    body_en: row.body_en,
    keywords_en: (row.keywords_en ?? []).join(", "),
    title_fr: row.title_fr,
    body_fr: row.body_fr,
    keywords_fr: (row.keywords_fr ?? []).join(", "),
    sort_order: String(row.sort_order ?? 0),
  };
}

function splitKeywords(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function VisitorGuidesClient({
  initialGuides,
}: {
  initialGuides: VisitorGuideRow[];
}) {
  const [guides, setGuides] = useState<VisitorGuideRow[]>(initialGuides);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const liveWarnings = useMemo(
    () =>
      detectGuideFeeWarnings({
        title_en: form.title_en,
        body_en: form.body_en,
        title_fr: form.title_fr,
        body_fr: form.body_fr,
      }),
    [form.title_en, form.body_en, form.title_fr, form.body_fr]
  );

  function openCreate() {
    setEditingId("new");
    setForm(EMPTY_FORM);
    setError("");
    setNotice("");
  }

  function openEdit(row: VisitorGuideRow) {
    setEditingId(row.id);
    setForm(rowToForm(row));
    setError("");
    setNotice("");
  }

  async function saveForm(targetStatus: "draft" | "published") {
    setSaving(true);
    setError("");
    setNotice("");

    const payload = {
      slug: form.slug.trim().toLowerCase(),
      category: form.category.trim().toLowerCase(),
      status: targetStatus,
      title_en: form.title_en,
      body_en: form.body_en,
      keywords_en: splitKeywords(form.keywords_en),
      title_fr: form.title_fr,
      body_fr: form.body_fr,
      keywords_fr: splitKeywords(form.keywords_fr),
      sort_order: Number.parseInt(form.sort_order, 10) || 0,
    };

    try {
      const isNew = editingId === "new";
      const url = isNew
        ? "/api/admin/visitor-guides"
        : `/api/admin/visitor-guides/${editingId}`;
      const res = await fetch(url, {
        method: isNew ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        guide?: VisitorGuideRow;
        error?: string;
        errors?: Record<string, string>;
      };

      if (!res.ok || !data.guide) {
        const fieldMsg = data.errors ? Object.values(data.errors)[0] : undefined;
        setError(fieldMsg || data.error || "Unable to save guide.");
        return;
      }

      if (isNew) {
        setGuides((prev) => [data.guide!, ...prev]);
      } else {
        setGuides((prev) => prev.map((g) => (g.id === data.guide!.id ? data.guide! : g)));
      }
      setEditingId(null);
      setNotice(
        targetStatus === "published"
          ? `Published "${data.guide.slug}".`
          : `Saved "${data.guide.slug}" as draft.`
      );
    } finally {
      setSaving(false);
    }
  }

  async function togglePublish(row: VisitorGuideRow) {
    const nextStatus = row.status === "published" ? "draft" : "published";
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/admin/visitor-guides/${row.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        guide?: VisitorGuideRow;
        error?: string;
        errors?: Record<string, string>;
      };
      if (!res.ok || !data.guide) {
        const fieldMsg = data.errors ? Object.values(data.errors)[0] : undefined;
        setError(fieldMsg || data.error || "Unable to update status.");
        return;
      }
      setGuides((prev) => prev.map((g) => (g.id === data.guide!.id ? data.guide! : g)));
      setNotice(
        nextStatus === "published"
          ? `Published "${data.guide.slug}".`
          : `Unpublished "${data.guide.slug}".`
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-950">
            Visitor Assistant Guides
          </h1>
          <p className="mt-1 text-sm text-zinc-600">
            Manage bilingual EN/FR guides. Only published guides are searchable by the public assistant.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 rounded-xl bg-orange-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-orange-800"
        >
          <IconPlus className="h-4 w-4" stroke={1.75} />
          New Guide
        </button>
      </header>

      <VisitorAssistantHealthPanel />

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {editingId !== null && (
        <section className="space-y-5 rounded-xl border border-zinc-200 bg-white p-6">
          <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
            <h2 className="text-lg font-semibold text-zinc-950">
              {editingId === "new" ? "Create Guide" : "Edit Guide"}
            </h2>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className="text-sm font-medium text-zinc-600 hover:text-zinc-900"
            >
              Cancel
            </button>
          </div>

          {liveWarnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <div className="flex items-start gap-2 font-semibold">
                <IconAlertTriangle className="mt-0.5 h-4 w-4 shrink-0" stroke={1.75} />
                <span>Fee / price warning (does not block saving)</span>
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-6 text-xs">
                {liveWarnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="block text-sm font-medium text-zinc-800">
              Slug
              <input
                type="text"
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value })}
                placeholder="invitations-overview"
                className="mt-1.5 w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm text-zinc-950"
              />
            </label>
            <label className="block text-sm font-medium text-zinc-800">
              Category
              <input
                type="text"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                placeholder="invitations"
                className="mt-1.5 w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm text-zinc-950"
              />
            </label>
            <label className="block text-sm font-medium text-zinc-800">
              Sort Order
              <input
                type="number"
                value={form.sort_order}
                onChange={(e) => setForm({ ...form, sort_order: e.target.value })}
                className="mt-1.5 w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm text-zinc-950"
              />
            </label>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
                English (EN)
              </h3>
              <label className="block text-sm font-medium text-zinc-800">
                Title (EN)
                <input
                  type="text"
                  value={form.title_en}
                  onChange={(e) => setForm({ ...form, title_en: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm text-zinc-950"
                />
              </label>
              <label className="block text-sm font-medium text-zinc-800">
                Body (EN, plain text)
                <textarea
                  rows={6}
                  value={form.body_en}
                  onChange={(e) => setForm({ ...form, body_en: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm text-zinc-950"
                />
              </label>
              <label className="block text-sm font-medium text-zinc-800">
                Keywords (EN, comma-separated)
                <input
                  type="text"
                  value={form.keywords_en}
                  onChange={(e) => setForm({ ...form, keywords_en: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm text-zinc-950"
                />
              </label>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
                Français (FR)
              </h3>
              <label className="block text-sm font-medium text-zinc-800">
                Titre (FR)
                <input
                  type="text"
                  value={form.title_fr}
                  onChange={(e) => setForm({ ...form, title_fr: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm text-zinc-950"
                />
              </label>
              <label className="block text-sm font-medium text-zinc-800">
                Contenu (FR, texte brut)
                <textarea
                  rows={6}
                  value={form.body_fr}
                  onChange={(e) => setForm({ ...form, body_fr: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm text-zinc-950"
                />
              </label>
              <label className="block text-sm font-medium text-zinc-800">
                Mots-clés (FR, séparés par des virgules)
                <input
                  type="text"
                  value={form.keywords_fr}
                  onChange={(e) => setForm({ ...form, keywords_fr: e.target.value })}
                  className="mt-1.5 w-full rounded-xl border border-zinc-300 px-3 py-2 text-sm text-zinc-950"
                />
              </label>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-3 border-t border-zinc-100 pt-4">
            <button
              type="button"
              disabled={saving}
              onClick={() => saveForm("draft")}
              className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
            >
              Save as Draft
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => saveForm("published")}
              className="rounded-xl bg-orange-700 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-800 disabled:opacity-50"
            >
              Save &amp; Publish
            </button>
          </div>
        </section>
      )}

      {guides.length === 0 ? (
        <p className="py-10 text-center text-sm text-zinc-500">
          No visitor guides created yet.
        </p>
      ) : (
        <div className="divide-y divide-zinc-200 border-t border-b border-zinc-200">
          {guides.map((guide) => (
            <article key={guide.id} className="space-y-3 py-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      guide.status === "published"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-zinc-200 text-zinc-700"
                    }`}
                  >
                    {guide.status === "published" ? "Published" : "Draft"}
                  </span>
                  <span className="font-mono text-xs text-zinc-500">{guide.slug}</span>
                  <span className="text-xs text-zinc-400">· {guide.category}</span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => openEdit(guide)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50"
                  >
                    <IconEdit className="h-3.5 w-3.5" stroke={1.75} />
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => togglePublish(guide)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
                  >
                    {guide.status === "published" ? (
                      <>
                        <IconWorldOff className="h-3.5 w-3.5" stroke={1.75} />
                        Unpublish
                      </>
                    ) : (
                      <>
                        <IconCheck className="h-3.5 w-3.5" stroke={1.75} />
                        Publish
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <p className="text-sm font-semibold text-zinc-950">
                    {guide.title_en || "—"}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-600">
                    {guide.body_en || "—"}
                  </p>
                </div>
                <div>
                  <p className="text-sm font-semibold text-zinc-950">
                    {guide.title_fr || "—"}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-600">
                    {guide.body_fr || "—"}
                  </p>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
