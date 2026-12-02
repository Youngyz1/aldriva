"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import {
  clearActiveInvitationDraftId,
  deleteInvitationLocalDraft,
  getActiveInvitationDraftId,
  loadInvitationLocalDraft,
  saveInvitationLocalDraft,
  setActiveInvitationDraftId,
} from "@/lib/invitation-local-draft";
import { isDraftEnvelopeExpired } from "@/lib/local-draft-envelope";
import { INVITATION_TEMPLATE_REGISTRY } from "@/lib/invitation-template-registry";
import {
  normalizeVisitorDraftSummary,
  persistVisitorDraftHandoff,
  type VisitorDraftHandoffResult,
} from "@/lib/visitor-assistant/draft-handoff-ui";
import type { VisitorDraftSummary } from "@/lib/visitor-assistant/ui-helpers";

interface VisitorDraftConfirmationCardProps {
  summary: VisitorDraftSummary;
  locale: "en" | "fr";
  onUpdate: (summary: VisitorDraftSummary) => void;
  onCancel: () => void;
}

interface EditableDraftFields {
  title: string;
  templateId: string;
  eventDate: string;
  venue: string;
  city: string;
}

const PUBLISHED_TEMPLATES = Object.values(INVITATION_TEMPLATE_REGISTRY).filter(
  (template) => template.publicationStatus === "published"
);

const CARD_COPY = {
  en: {
    regionLabel: "Private invitation draft summary",
    heading: "Review your invitation details",
    templateLabel: "Template",
    titleLabel: "Title",
    dateLabel: "Date",
    venueLabel: "Venue",
    cityLabel: "City",
    privacyNote:
      "This stays a private draft. It will not be published or sent automatically.",
    continueBtn: "Continue to save draft",
    savingBtn: "Saving draft…",
    editBtn: "Edit details",
    cancelBtn: "Cancel handoff",
    cancelEditBtn: "Cancel editing",
    reviewBtn: "Review updated details",
    conflictHeading: "An unexpired draft already exists in this browser.",
    resumeBtn: "Resume existing draft",
    replaceBtn: "Replace existing draft",
    replaceNotice:
      "Confirm again to replace the existing draft. Its local copy will be removed.",
    confirmReplaceBtn: "Confirm and replace draft",
    backBtn: "Keep existing draft",
    storageError:
      "Browser storage is unavailable or full. Nothing was saved. You can still choose a template and continue there.",
    authError:
      "We could not check your sign-in status. Nothing was saved. Please try again.",
    fallbackLink: "Open invitation templates",
    invalidError: "Please review the invitation details before saving.",
  },
  fr: {
    regionLabel: "Résumé du brouillon d'invitation privée",
    heading: "Vérifiez les informations de l'invitation",
    templateLabel: "Modèle",
    titleLabel: "Titre",
    dateLabel: "Date",
    venueLabel: "Lieu",
    cityLabel: "Ville",
    privacyNote:
      "Cette invitation reste un brouillon privé. Elle ne sera ni publiée ni envoyée automatiquement.",
    continueBtn: "Continuer pour enregistrer le brouillon",
    savingBtn: "Enregistrement…",
    editBtn: "Modifier les informations",
    cancelBtn: "Annuler le transfert",
    cancelEditBtn: "Annuler les modifications",
    reviewBtn: "Vérifier les informations modifiées",
    conflictHeading: "Un brouillon non expiré existe déjà dans ce navigateur.",
    resumeBtn: "Reprendre le brouillon existant",
    replaceBtn: "Remplacer le brouillon existant",
    replaceNotice:
      "Confirmez une seconde fois pour remplacer le brouillon existant. Sa copie locale sera supprimée.",
    confirmReplaceBtn: "Confirmer et remplacer le brouillon",
    backBtn: "Garder le brouillon existant",
    storageError:
      "Le stockage du navigateur est indisponible ou plein. Rien n'a été enregistré. Vous pouvez tout de même choisir un modèle et continuer depuis cette page.",
    authError:
      "Impossible de vérifier votre connexion. Rien n'a été enregistré. Veuillez réessayer.",
    fallbackLink: "Ouvrir les modèles d'invitation",
    invalidError:
      "Veuillez vérifier les informations de l'invitation avant l'enregistrement.",
  },
} as const;

function toEditableFields(summary: VisitorDraftSummary): EditableDraftFields {
  return {
    title: summary.title,
    templateId: summary.templateId,
    eventDate: summary.eventDate?.slice(0, 10) ?? "",
    venue: summary.venue ?? "",
    city: summary.city ?? "",
  };
}

export function VisitorDraftConfirmationCard({
  summary,
  locale,
  onUpdate,
  onCancel,
}: VisitorDraftConfirmationCardProps) {
  const router = useRouter();
  const t = CARD_COPY[locale];
  const [isSaving, setIsSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editFields, setEditFields] = useState(() => toEditableFields(summary));
  const [errorKind, setErrorKind] = useState<"none" | "storage" | "invalid" | "auth">("none");
  const [existingConflict, setExistingConflict] = useState<{
    existingDraftId: string;
    templateId: string;
    awaitingSecondClick: boolean;
  } | null>(null);

  const isSavingRef = useRef(false);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const replaceConfirmRef = useRef<HTMLButtonElement | null>(null);
  const summaryHeadingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    if (isEditing) titleInputRef.current?.focus();
  }, [isEditing]);

  useEffect(() => {
    setEditFields(toEditableFields(summary));
  }, [summary]);

  useEffect(() => {
    if (existingConflict?.awaitingSecondClick) replaceConfirmRef.current?.focus();
  }, [existingConflict?.awaitingSecondClick]);

  const persistAndNavigate = async (replaceExistingDraftId?: string) => {
    if (isSavingRef.current) return;
    isSavingRef.current = true;
    setIsSaving(true);
    setErrorKind("none");

    const result: VisitorDraftHandoffResult = await persistVisitorDraftHandoff({
      summary,
      locale,
      replaceExistingDraftId,
      dependencies: {
        getSignedIn: async () => {
          const { data, error } = await supabase.auth.getUser();
          if (error) throw error;
          return Boolean(data.user);
        },
        getActiveDraftId: getActiveInvitationDraftId,
        setActiveDraftId: setActiveInvitationDraftId,
        clearActiveDraftId: clearActiveInvitationDraftId,
        probeStorage: () => {
          const key = `__visitor-draft-handoff-probe-${Date.now()}-${Math.random()}`;
          window.localStorage.setItem(key, "1");
          window.localStorage.removeItem(key);
        },
        loadDraft: loadInvitationLocalDraft,
        saveDraft: saveInvitationLocalDraft,
        deleteDraft: (draftId) => deleteInvitationLocalDraft(draftId, []),
        isExpired: isDraftEnvelopeExpired,
        createDraftId: () =>
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      },
    });

    if (result.kind === "saved") {
      router.push(result.targetPath);
      return;
    }
    if (result.kind === "conflict") {
      setExistingConflict({
        existingDraftId: result.existingDraftId,
        templateId: result.templateId,
        awaitingSecondClick: false,
      });
    } else if (result.kind === "invalid") {
      setErrorKind("invalid");
    } else if (result.kind === "auth_error") {
      setErrorKind("auth");
    } else {
      setErrorKind("storage");
    }

    isSavingRef.current = false;
    setIsSaving(false);
  };

  const reviewEditedFields = () => {
    const normalized = normalizeVisitorDraftSummary({
      title: editFields.title,
      templateId: editFields.templateId,
      eventDate: editFields.eventDate || null,
      venue: editFields.venue,
      city: editFields.city,
    });
    if (!normalized) {
      setErrorKind("invalid");
      return;
    }

    setErrorKind("none");
    onUpdate(normalized);
    setIsEditing(false);
    window.requestAnimationFrame(() => summaryHeadingRef.current?.focus());
  };

  return (
    <section
      aria-labelledby="visitor-draft-summary-heading"
      className="min-w-0 rounded-xl border border-border bg-card p-3.5 text-sm text-card-foreground"
    >
      <h3
        id="visitor-draft-summary-heading"
        ref={summaryHeadingRef}
        tabIndex={-1}
        className="text-sm font-semibold text-foreground focus:outline-none"
      >
        {isEditing ? t.editBtn : t.heading}
      </h3>

      {!isEditing ? (
        <>
          <dl className="mt-3 grid grid-cols-[minmax(4.5rem,auto)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">{t.templateLabel}</dt>
            <dd className="min-w-0 break-words text-right font-medium">{summary.templateName}</dd>
            <dt className="text-muted-foreground">{t.titleLabel}</dt>
            <dd className="min-w-0 break-words text-right font-medium">{summary.title}</dd>
            {summary.eventDate && (
              <>
                <dt className="text-muted-foreground">{t.dateLabel}</dt>
                <dd className="min-w-0 break-words text-right font-medium">{summary.eventDate.slice(0, 10)}</dd>
              </>
            )}
            {summary.venue && (
              <>
                <dt className="text-muted-foreground">{t.venueLabel}</dt>
                <dd className="min-w-0 break-words text-right font-medium">{summary.venue}</dd>
              </>
            )}
            {summary.city && (
              <>
                <dt className="text-muted-foreground">{t.cityLabel}</dt>
                <dd className="min-w-0 break-words text-right font-medium">{summary.city}</dd>
              </>
            )}
          </dl>

          <p className="mt-3 leading-relaxed text-muted-foreground">{t.privacyNote}</p>
        </>
      ) : (
        <div className="mt-3 grid min-w-0 gap-3">
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            <span>{t.titleLabel}</span>
            <input
              ref={titleInputRef}
              type="text"
              maxLength={140}
              value={editFields.title}
              onChange={(event) => setEditFields((current) => ({ ...current, title: event.target.value }))}
              className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            <span>{t.templateLabel}</span>
            <select
              value={editFields.templateId}
              onChange={(event) => setEditFields((current) => ({ ...current, templateId: event.target.value }))}
              className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {PUBLISHED_TEMPLATES.map((template) => (
                <option key={template.id} value={template.id}>{template.name}</option>
              ))}
            </select>
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            <span>{t.dateLabel}</span>
            <input
              type="date"
              value={editFields.eventDate}
              onChange={(event) => setEditFields((current) => ({ ...current, eventDate: event.target.value }))}
              className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            <span>{t.venueLabel}</span>
            <input
              type="text"
              maxLength={200}
              value={editFields.venue}
              onChange={(event) => setEditFields((current) => ({ ...current, venue: event.target.value }))}
              className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            <span>{t.cityLabel}</span>
            <input
              type="text"
              maxLength={120}
              value={editFields.city}
              onChange={(event) => setEditFields((current) => ({ ...current, city: event.target.value }))}
              className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
        </div>
      )}

      {errorKind !== "none" && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          <p>
            {errorKind === "storage" ? t.storageError : errorKind === "auth" ? t.authError : t.invalidError}
          </p>
          {errorKind === "storage" && (
            <Link
              href="/invitations/templates"
              className="mt-1 inline-block min-h-11 py-3 font-semibold underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t.fallbackLink}
            </Link>
          )}
        </div>
      )}

      {existingConflict && !isEditing && (
        <div className="mt-3 space-y-2 rounded-lg border border-border bg-muted p-3 text-sm">
          <p className="font-medium" role="status" aria-live="polite">{t.conflictHeading}</p>
          {existingConflict.awaitingSecondClick && (
            <p className="text-muted-foreground" role="status" aria-live="polite">{t.replaceNotice}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/invitations/templates/${encodeURIComponent(existingConflict.templateId)}/create`}
              className="inline-flex min-h-11 items-center rounded-lg border border-input bg-background px-3 py-2 font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t.resumeBtn}
            </Link>
            {!existingConflict.awaitingSecondClick ? (
              <button
                type="button"
                onClick={() =>
                  setExistingConflict((current) =>
                    current ? { ...current, awaitingSecondClick: true } : null
                  )
                }
                className="inline-flex min-h-11 items-center rounded-lg bg-primary px-3 py-2 font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {t.replaceBtn}
              </button>
            ) : (
              <button
                ref={replaceConfirmRef}
                type="button"
                disabled={isSaving}
                onClick={() => void persistAndNavigate(existingConflict.existingDraftId)}
                className="inline-flex min-h-11 items-center rounded-lg bg-destructive px-3 py-2 font-semibold text-destructive-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
              >
                {isSaving ? t.savingBtn : t.confirmReplaceBtn}
              </button>
            )}
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setExistingConflict(null)}
              className="inline-flex min-h-11 items-center rounded-lg px-3 py-2 font-medium text-foreground hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
            >
              {t.backBtn}
            </button>
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {isEditing ? (
          <>
            <button
              type="button"
              onClick={reviewEditedFields}
              className="inline-flex min-h-11 items-center rounded-xl bg-primary px-3 py-2 font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t.reviewBtn}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditFields(toEditableFields(summary));
                setErrorKind("none");
                setIsEditing(false);
                window.requestAnimationFrame(() => summaryHeadingRef.current?.focus());
              }}
              className="inline-flex min-h-11 items-center rounded-xl px-3 py-2 font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t.cancelEditBtn}
            </button>
          </>
        ) : existingConflict ? null : (
          <>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void persistAndNavigate()}
              className="inline-flex min-h-11 items-center rounded-xl bg-primary px-3 py-2 font-semibold text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
            >
              {isSaving ? t.savingBtn : t.continueBtn}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => {
                setEditFields(toEditableFields(summary));
                setErrorKind("none");
                setIsEditing(true);
              }}
              className="inline-flex min-h-11 items-center rounded-xl border border-input bg-background px-3 py-2 font-medium text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
            >
              {t.editBtn}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={onCancel}
              className="inline-flex min-h-11 items-center rounded-xl px-3 py-2 font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
            >
              {t.cancelBtn}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
