"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select } from "@/components/ui/select";
import { POS_IMPORT_NORMALIZED_KEYS } from "@/lib/pos/csv-import";
import type { PosImportNormalizedKey } from "@/lib/pos/csv-import";
import { encodeCsv } from "@/lib/pos/csv-export";
import { formatPosImportWarningCode } from "@/lib/pos/import-warning-label";

type Mapping = Partial<Record<PosImportNormalizedKey, string>>;

type InspectResult = {
  refused?: boolean;
  refusal?: { row_number: number; code: string; message: string; severity: string; field: string | null };
  errors?: Array<{ row_number: number; code: string; message: string; severity: string; field: string | null }>;
  headers?: string[];
  suggestedMapping?: Mapping;
  sha256?: string;
  sizeBytes?: number;
};

type StartResult = {
  refused?: boolean;
  refusal?: { row_number: number; code: string; message: string; severity: string; field: string | null };
  errors?: Array<{ row_number: number; code: string; message: string; severity: string; field: string | null }>;
  existing_committed?: boolean;
  existing_committed_at?: string | null;
  batchId?: string | null;
  rowCount?: number;
  errorsSummary?: { errors: number; warnings: number };
  chunks?: Array<{ index: number; rows: number; errors: number }>;
  code?: string;
  messageKey?: string;
  error?: string;
};

type FinalizeResult = {
  ok?: boolean;
  countsByStatus?: Record<string, number>;
  issues?: Array<{ row_number: number; severity: string; field: string | null; code: string; message: string }>;
  issuesTotal?: number;
  issuesLimit?: number;
  code?: string;
  messageKey?: string;
  error?: string;
};

type CommitWarningRow = { row_number: number; warnings: string[]; draft_incomplete_fields: string[] };

type CommitResult = {
  ok?: boolean;
  complete?: boolean;
  processed?: number;
  counts?: Record<string, unknown>;
  raw?: Record<string, unknown>;
  warningRowsCount?: number;
  warningRows?: CommitWarningRow[];
  warningsUnavailable?: boolean;
  code?: string;
  messageKey?: string;
  error?: string;
};

type Props = {
  businessId: string;
  settingsHref: string;
  inventoryHref: string;
};

const REQUIRED_KEYS = new Set<PosImportNormalizedKey>(["row_kind", "name"]);

function isMappingComplete(mapping: Mapping): boolean {
  if (!mapping.row_kind || !mapping.name) return false;
  if (!mapping.sku && !mapping.barcode) return false;
  return true;
}

function downloadText(filename: string, content: string, type = "text/csv;charset=utf-8") {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function templateCsv(): string {
  const header = [...POS_IMPORT_NORMALIZED_KEYS];
  const product: Record<PosImportNormalizedKey, string> = {
    row_kind: "product",
    name: "Example product",
    sku: "SKU-001",
    barcode: "",
    description: "Example product description for import template.",
    category: "General",
    unit: "each",
    item_type: "product",
    cost_price: "10.00",
    selling_price: "15.00",
    min_stock: "5",
    reorder_quantity: "10",
    opening_stock: "1",
    section: "",
    service_category: "",
    booking_mode: "",
    price_type: "one_time",
    publish: "0",
  };
  const service: Record<PosImportNormalizedKey, string> = {
    row_kind: "service",
    name: "Example service",
    sku: "SRV-001",
    barcode: "",
    description: "Example service description for import template.",
    category: "Services",
    unit: "",
    item_type: "service",
    cost_price: "",
    selling_price: "25.00",
    min_stock: "",
    reorder_quantity: "",
    opening_stock: "",
    section: "",
    service_category: "",
    booking_mode: "",
    price_type: "one_time",
    publish: "0",
  };
  const row = (obj: Record<PosImportNormalizedKey, string>) => header.map((k) => obj[k] ?? "");
  return encodeCsv([header, row(product), row(service)]);
}

export function PosImportFlow({ businessId, settingsHref, inventoryHref }: Props) {
  const t = useTranslations("Pos");
  const te = useTranslations("PosImportErrors");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<"choose" | "mapping" | "staging" | "preview" | "commit" | "done">("choose");
  const [file, setFile] = useState<File | null>(null);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Mapping>({});
  const [batchId, setBatchId] = useState<string | null>(null);
  const [rowCount, setRowCount] = useState(0);
  const [chunks, setChunks] = useState<Array<{ index: number; rows: number; errors: number }>>([]);
  const [stagedRows, setStagedRows] = useState(0);
  const [countsByStatus, setCountsByStatus] = useState<Record<string, number>>({});
  const [issues, setIssues] = useState<FinalizeResult["issues"]>([]);
  const [commitProcessed, setCommitProcessed] = useState(0);
  const commitProcessedRef = useRef(0);
  const [commitCounts, setCommitCounts] = useState<Record<string, unknown>>({});
  const [commitWarnings, setCommitWarnings] = useState<string[]>([]);
  const [commitWarningRows, setCommitWarningRows] = useState<CommitWarningRow[]>([]);
  const [commitWarningRowsCount, setCommitWarningRowsCount] = useState(0);
  const [commitWarningsUnavailable, setCommitWarningsUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const stagedTotal = rowCount;
  const commitTotal = rowCount;

  const canStart = useMemo(() => isMappingComplete(mapping) && !!file && !busy, [mapping, file, busy]);

  function resetAll() {
    setStep("choose");
    setFile(null);
    setHeaders([]);
    setMapping({});
    setBatchId(null);
    setRowCount(0);
    setChunks([]);
    setStagedRows(0);
    setCountsByStatus({});
    setIssues([]);
    setCommitProcessed(0);
    commitProcessedRef.current = 0;
    setCommitCounts({});
    setCommitWarnings([]);
    setCommitWarningRows([]);
    setCommitWarningRowsCount(0);
    setCommitWarningsUnavailable(false);
    setBusy(false);
    setError(null);
    setErrorCode(null);
    if (fileRef.current) fileRef.current.value = "";
  }

  function showError(code?: string | null, fallback?: string | null) {
    setErrorCode(code ?? null);
    if (code && code === "pos_settings_missing") {
      setError(te("pos_settings_missing"));
      return;
    }
    if (code) {
      const msg = formatPosImportWarningCode(te as any, code, "");
      if (msg) {
        setError(msg);
        return;
      }
    }
    setError(fallback || t("genericError"));
  }

  async function inspectFile() {
    if (!file) { setError(t("fileRequired")); return; }
    if (file.size > 2 * 1024 * 1024) { setError(t("fileTooLarge")); return; }
    setBusy(true);
    setError(null);
    setErrorCode(null);
    try {
      const form = new FormData();
      form.set("businessId", businessId);
      form.set("file", file);
      const res = await fetch("/api/pos/import/inspect", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as InspectResult & { code?: string; messageKey?: string; error?: string };
      if (!res.ok) { showError(data.code, data.error); return; }
      if (data.refused) {
        showError(data.refusal?.code ?? data.code, data.refusal?.message ?? data.error);
        return;
      }
      setHeaders(data.headers ?? []);
      setMapping(data.suggestedMapping ?? {});
      setStep("mapping");
    } catch {
      setError(t("genericError"));
    } finally {
      setBusy(false);
    }
  }

  async function startImport() {
    if (!file) return;
    if (!isMappingComplete(mapping)) { setError(t("genericError")); return; }
    setBusy(true);
    setError(null);
    setErrorCode(null);
    try {
      const form = new FormData();
      form.set("businessId", businessId);
      form.set("file", file);
      form.set("mapping", JSON.stringify(mapping));
      form.set("filename", file.name);
      const res = await fetch("/api/pos/import/start", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as StartResult;
      if (!res.ok) { showError(data.code, data.error); return; }
      if (data.refused) { showError(data.refusal?.code ?? data.code, data.refusal?.message ?? data.error); return; }
      if (data.existing_committed && !data.batchId) {
        showError("pos_import_file_already_committed", data.error);
        return;
      }
      const nextBatchId = String(data.batchId ?? "");
      setBatchId(nextBatchId);
      setRowCount(Number(data.rowCount ?? 0));
      setChunks(Array.isArray(data.chunks) ? data.chunks : []);
      setStep("staging");
      await stageAll(nextBatchId, Array.isArray(data.chunks) ? data.chunks : []);
    } catch {
      setError(t("genericError"));
    } finally {
      setBusy(false);
    }
  }

  async function stageAll(nextBatchId: string, nextChunks: Array<{ index: number; rows: number; errors: number }>) {
    setBusy(true);
    setError(null);
    setErrorCode(null);
    let doneRows = 0;
    try {
      for (const chunk of nextChunks) {
        const res = await fetch("/api/pos/import/stage", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ batchId: nextBatchId, chunkIndex: chunk.index }),
        });
        const data = (await res.json().catch(() => ({}))) as { code?: string; messageKey?: string; error?: string; rowCount?: number; ok?: boolean; refused?: boolean; refusal?: { code?: string; message?: string } };
        if (!res.ok) { showError(data.code, data.error); return; }
        if (data.refused) { showError(data.refusal?.code, data.refusal?.message); return; }
        doneRows += chunk.rows;
        setStagedRows(doneRows);
      }
      await finalizeBatch(nextBatchId);
    } catch {
      setError(t("genericError"));
    } finally {
      setBusy(false);
    }
  }

  async function finalizeBatch(nextBatchId: string) {
    setBusy(true);
    setError(null);
    setErrorCode(null);
    try {
      const res = await fetch("/api/pos/import/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId: nextBatchId }),
      });
      const data = (await res.json().catch(() => ({}))) as FinalizeResult;
      if (!res.ok) { showError(data.code, data.error); return; }
      setCountsByStatus(data.countsByStatus ?? {});
      setIssues(data.issues ?? []);
      setStep("preview");
    } catch {
      setError(t("genericError"));
    } finally {
      setBusy(false);
    }
  }

  async function commitBatch() {
    if (!batchId) return;
    setBusy(true);
    setError(null);
    setErrorCode(null);
    setStep("commit");
    try {
      let complete = false;
      let processed = commitProcessedRef.current;
      let lastCounts: Record<string, unknown> = {};
      const warnings: string[] = [...commitWarnings];
      while (!complete) {
        const res = await fetch("/api/pos/import/commit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ batchId }),
        });
        const data = (await res.json().catch(() => ({}))) as CommitResult;
        if (!res.ok) { showError(data.code, data.error); return; }
        complete = Boolean(data.complete);
        processed += Number(data.processed ?? 0);
        if (complete) {
          processed = Math.max(processed, commitTotal);
        }
        lastCounts = (data.counts ?? data.raw ?? {}) as Record<string, unknown>;
        commitProcessedRef.current = processed;
        setCommitProcessed(processed);
        setCommitCounts(lastCounts);
        const raw = (data.raw ?? {}) as Record<string, unknown>;
        const rawWarnings = raw.warnings;
        if (Array.isArray(rawWarnings)) {
          for (const w of rawWarnings) {
            if (typeof w === "string" && !warnings.includes(w)) warnings.push(w);
          }
        }
        if (typeof raw.warning === "string" && !warnings.includes(raw.warning)) warnings.push(raw.warning);
        setCommitWarnings([...warnings]);
        if (complete) {
          setCommitWarningRowsCount(Number(data.warningRowsCount ?? 0));
          setCommitWarningRows(Array.isArray(data.warningRows) ? data.warningRows : []);
          setCommitWarningsUnavailable(Boolean(data.warningsUnavailable));
        }
        if (!complete) {
          // Small yield to keep UI responsive.
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      setStep("done");
    } catch {
      showError(null, t("genericError"));
    } finally {
      setBusy(false);
    }
  }

  async function cancelBatch() {
    if (!batchId) { resetAll(); return; }
    setBusy(true);
    setError(null);
    setErrorCode(null);
    try {
      await fetch("/api/pos/import/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId }),
      });
    } catch {
      // ignore; user can start over
    } finally {
      resetAll();
    }
  }

  async function downloadErrorReport() {
    if (!batchId) return;
    setBusy(true);
    setError(null);
    setErrorCode(null);
    try {
      const res = await fetch("/api/pos/import/issues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId }),
      });
      const data = (await res.json().catch(() => ({}))) as { issues?: Array<{ row_number: number; severity: string; field: string | null; code: string; message: string }>; code?: string; error?: string };
      if (!res.ok) { showError(data.code, data.error); return; }
      const rows: unknown[][] = [["row_number", "severity", "field", "code", "message"]];
      for (const issue of data.issues ?? []) {
        rows.push([issue.row_number ?? "", issue.severity ?? "", issue.field ?? "", issue.code ?? "", issue.message ?? ""]);
      }
      downloadText("pos-import-errors.csv", encodeCsv(rows));
    } catch {
      setError(t("genericError"));
    } finally {
      setBusy(false);
    }
  }

  const mappingFields = POS_IMPORT_NORMALIZED_KEYS;
  const fieldLabelKey: Record<PosImportNormalizedKey, string> = {
    row_kind: "fieldRowKind",
    name: "fieldName",
    sku: "fieldSku",
    barcode: "fieldBarcode",
    description: "fieldDescription",
    category: "fieldCategory",
    unit: "fieldUnit",
    item_type: "fieldItemType",
    cost_price: "fieldCostPrice",
    selling_price: "fieldSellingPrice",
    min_stock: "fieldMinStock",
    reorder_quantity: "fieldReorderQuantity",
    opening_stock: "fieldOpeningStock",
    section: "fieldSection",
    service_category: "fieldServiceCategory",
    booking_mode: "fieldBookingMode",
    price_type: "fieldPriceType",
    publish: "fieldPublish",
  };

  const draftFieldLabel = (field: string): string => {
    const mapped = fieldLabelKey[field as PosImportNormalizedKey];
    if (mapped) return t(mapped as any);
    const extra: Record<string, string> = {
      description_length: "draftFieldDescriptionLength",
      organizer: "draftFieldOrganizer",
      organizer_role_required: "draftFieldOrganizerRoleRequired",
      price: "draftFieldPrice",
      price_precision: "draftFieldPricePrecision",
      price_range: "draftFieldPriceRange",
      title: "draftFieldTitle",
    };
    const key = extra[field];
    if (key) return t(key as any);
    return field;
  };

  return (
    <div className="space-y-8">
      <div>
        <Link href={settingsHref.replace(/\/settings$/, "")} className="text-sm text-zinc-600 hover:text-zinc-900">
          {t("backToPos")}
        </Link>
        <h1 className="mt-2 text-xl font-black">{t("importTitle")}</h1>
        <p className="mt-1 text-sm text-zinc-600">{t("importIntro")}</p>
      </div>

      <div className="max-w-3xl space-y-8">
        {step === "choose" ? (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="pos-import-file">{t("chooseFile")}</Label>
              <input
                id="pos-import-file"
                ref={fileRef}
                type="file"
                accept=".csv,text/csv"
                className="block w-full text-sm text-zinc-700 file:mr-3 file:rounded-xl file:border file:border-zinc-200 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-zinc-50"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setFile(f);
                  setError(null);
                  setErrorCode(null);
                }}
              />
              {file ? <p className="text-xs text-zinc-500">{t("fileSelected")}: {file.name}</p> : null}
            </div>
            <div className="flex flex-wrap gap-3">
              <Button type="button" onClick={inspectFile} disabled={busy || !file}>
                {busy ? t("inspecting") : t("inspectFile")}
              </Button>
              <Button type="button" variant="outline" onClick={() => downloadText("pos-import-template.csv", templateCsv())}>
                {t("downloadTemplate")}
              </Button>
            </div>
          </div>
        ) : null}

        {step === "mapping" ? (
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">{t("mappingTitle")}</h2>
              <p className="mt-1 text-sm text-zinc-600">{t("mappingIntro")}</p>
            </div>
            <div className="space-y-3">
              {mappingFields.map((key) => {
                const reqLabel = (key === "sku" || key === "barcode") ? `${t("required")} (${t("fieldSku")}/${t("fieldBarcode")})` : (REQUIRED_KEYS.has(key) ? t("required") : "");
                return (
                  <div key={key} className="grid gap-2 sm:grid-cols-[220px_1fr] sm:items-center">
                    <Label htmlFor={`map-${key}`}>
                      {t(fieldLabelKey[key] as any)} <span className="text-zinc-500">({key})</span>{reqLabel ? <span className="ml-2 text-xs text-zinc-500">{reqLabel}</span> : null}
                    </Label>
                    <Select
                      id={`map-${key}`}
                      value={mapping[key] ?? ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        setMapping((prev) => ({ ...prev, [key]: v || undefined }));
                      }}
                    >
                      <option value="">{t("notMapped")}</option>
                      {headers.map((h) => (
                        <option key={`${key}-${h}`} value={h}>{h}</option>
                      ))}
                    </Select>
                  </div>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-3">
              <Button type="button" onClick={startImport} disabled={!canStart}>
                {busy ? t("starting") : t("startImport")}
              </Button>
              <Button type="button" variant="outline" onClick={resetAll} disabled={busy}>{t("cancelImport")}</Button>
            </div>
          </div>
        ) : null}

        {step === "staging" ? (
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">{t("stagingTitle")}</h2>
              <p className="mt-1 text-sm text-zinc-600">{t("stagingIntro")}</p>
            </div>
            <Progress value={stagedTotal > 0 ? Math.min(100, (stagedRows / stagedTotal) * 100) : 0} />
            <p className="text-sm text-zinc-700">{t("stagingProgress", { done: stagedRows, total: stagedTotal })}</p>
            {error ? (
              <div className="flex flex-wrap gap-3">
                <Button type="button" onClick={() => batchId && stageAll(batchId, chunks)} disabled={busy}>{t("retry")}</Button>
                <Button type="button" variant="outline" onClick={cancelBatch} disabled={busy}>{t("cancelImport")}</Button>
              </div>
            ) : null}
          </div>
        ) : null}

        {step === "preview" ? (
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">{t("previewTitle")}</h2>
              <p className="mt-1 text-sm text-zinc-600">{t("previewIntro")}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="border-b border-zinc-200 pb-3"><div className="text-xs text-zinc-500">{t("statusValid")}</div><div className="text-lg font-semibold">{countsByStatus.valid ?? 0}</div></div>
              <div className="border-b border-zinc-200 pb-3"><div className="text-xs text-zinc-500">{t("statusWarning")}</div><div className="text-lg font-semibold">{countsByStatus.warning ?? 0}</div></div>
              <div className="border-b border-zinc-200 pb-3"><div className="text-xs text-zinc-500">{t("statusDraft")}</div><div className="text-lg font-semibold">{countsByStatus.draft_incomplete ?? 0}</div></div>
              <div className="border-b border-zinc-200 pb-3"><div className="text-xs text-zinc-500">{t("statusError")}</div><div className="text-lg font-semibold">{countsByStatus.error ?? 0}</div></div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold">{t("previewErrorsTitle")}</h3>
                <Button type="button" variant="outline" onClick={downloadErrorReport} disabled={busy}>{t("downloadErrors")}</Button>
              </div>
              <p className="text-xs text-zinc-500">{t("previewIssuesLimitNote")}</p>
              {(issues?.length ?? 0) === 0 ? (
                <p className="text-sm text-zinc-600">{t("noPreviewIssues")}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-zinc-200 text-zinc-500">
                        <th className="py-2 pr-3">{t("rowLabel")}</th>
                        <th className="py-2 pr-3">{t("columnSeverity")}</th>
                        <th className="py-2 pr-3">{t("fieldLabel")}</th>
                        <th className="py-2 pr-3">{t("columnCode")}</th>
                        <th className="py-2">{t("columnMessage")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(issues ?? []).map((issue, idx) => (
                        <tr key={`${issue.row_number}-${issue.code}-${idx}`} className="border-b border-zinc-100 align-top">
                          <td className="py-2 pr-3">{issue.row_number}</td>
                          <td className="py-2 pr-3">{issue.severity}</td>
                          <td className="py-2 pr-3">{issue.field ?? ""}</td>
                          <td className="py-2 pr-3">{issue.code}</td>
                          <td className="py-2">{issue.message}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              <Button type="button" onClick={commitBatch} disabled={busy}>{busy ? t("committing") : t("commitImport")}</Button>
              <Button type="button" variant="outline" onClick={cancelBatch} disabled={busy}>{t("cancelImport")}</Button>
            </div>
            <p className="text-xs text-zinc-500">{t("resumeInfo")}</p>
          </div>
        ) : null}

        {step === "commit" ? (
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">{t("committing")}</h2>
              <p className="mt-1 text-sm text-zinc-600">{t("resumeInfo")}</p>
            </div>
            <Progress value={commitTotal > 0 ? Math.min(100, (commitProcessed / commitTotal) * 100) : 0} />
            <p className="text-sm text-zinc-700">{t("commitProgress", { done: commitProcessed, total: commitTotal })}</p>
            {error ? (
              <div className="flex flex-wrap gap-3">
                <Button type="button" onClick={commitBatch} disabled={busy}>{t("retry")}</Button>
                <Button type="button" variant="outline" onClick={cancelBatch} disabled={busy}>{t("cancelImport")}</Button>
              </div>
            ) : null}
          </div>
        ) : null}

        {step === "done" ? (
          <div className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">{t("commitComplete")}</h2>
              <p className="mt-1 text-sm text-zinc-600">{t("commitCompleteBody")}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="border-b border-zinc-200 pb-3"><div className="text-xs text-zinc-500">{t("committedCount")}</div><div className="text-lg font-semibold">{String(Number(commitCounts.committed ?? 0))}</div></div>
              <div className="border-b border-zinc-200 pb-3"><div className="text-xs text-zinc-500">{t("statusDraft")}</div><div className="text-lg font-semibold">{String(Number(commitCounts.draft_incomplete ?? 0))}</div></div>
              <div className="border-b border-zinc-200 pb-3"><div className="text-xs text-zinc-500">{t("skippedCount")}</div><div className="text-lg font-semibold">{String(Number(commitCounts.skipped ?? 0))}</div></div>
              <div className="border-b border-zinc-200 pb-3"><div className="text-xs text-zinc-500">{t("statusError")}</div><div className="text-lg font-semibold">{String(Number(commitCounts.error ?? 0))}</div></div>
            </div>
            {(commitWarningsUnavailable || commitWarnings.length > 0 || commitWarningRowsCount > 0) ? (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold">{t("commitWarningsTitle")}</h3>
                {commitWarningsUnavailable ? (
                  <p className="text-sm text-amber-700">{t("commitWarningsUnavailableNotice")}</p>
                ) : (
                  <>
                    {commitWarnings.length > 0 ? (
                      <ul className="list-disc space-y-1 pl-5 text-zinc-700">
                        {commitWarnings.map((w) => <li key={w}>{formatPosImportWarningCode(te as any, w, t("unknownImportWarning"))}</li>)}
                      </ul>
                    ) : null}
                    {commitWarningRowsCount > 0 ? (
                      <div className="space-y-2">
                        <p className="text-sm text-zinc-700">{t("commitWarningsRows")}: {commitWarningRowsCount}</p>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-sm">
                            <thead>
                              <tr className="border-b border-zinc-200 text-zinc-500">
                                <th className="py-2 pr-3">{t("rowLabel")}</th>
                                <th className="py-2 pr-3">{t("statusWarning")}</th>
                                <th className="py-2">{t("draftIncompleteFields")}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {commitWarningRows.map((row, idx) => (
                                <tr key={`${row.row_number}-${idx}`} className="border-b border-zinc-100 align-top">
                                  <td className="py-2 pr-3">{row.row_number}</td>
                                  <td className="py-2 pr-3">
                                    {row.warnings.map((w) => (
                                      <div key={w}>{formatPosImportWarningCode(te as any, w, t("unknownImportWarning"))}</div>
                                    ))}
                                  </td>
                                  <td className="py-2">{row.draft_incomplete_fields.map(draftFieldLabel).join(", ")}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-3">
              <Link href={inventoryHref} className="inline-flex items-center rounded-xl border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50">{t("inventoryLink")}</Link>
              <Button type="button" onClick={resetAll}>{t("startAnother")}</Button>
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="space-y-2" role="alert">
            <p className="text-sm text-red-600">{error}</p>
            {errorCode === "pos_settings_missing" ? (
              <Link href={settingsHref} className="text-sm font-medium text-orange-700 hover:text-orange-800">{t("goToSettings")}</Link>
            ) : null}

          </div>
        ) : null}
      </div>
    </div>
  );
}
