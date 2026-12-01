"use client";

import { useState } from "react";
import Link from "next/link";
import {
  IconBook,
  IconPlus,
  IconTrash,
  IconEdit,
  IconAlertTriangle,
  IconCheck,
  IconLoader2,
  IconBuilding,
  IconMapPin,
  IconSpeakerphone,
  IconShield,
  IconPhoneCall,
  IconInfoCircle,
  IconSearch,
  IconX,
  IconDotsVertical,
  IconChevronDown,
  IconSettings,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  BusinessProfile,
  KnowledgeNote,
  LiveBusinessSettings,
  formatHoursDisplay,
  validateKnowledgeNoteContent,
} from "@/lib/ai/organizer-knowledge-shared";
import {
  saveBusinessProfileAction,
  createKnowledgeNoteAction,
  updateKnowledgeNoteAction,
  deleteKnowledgeNoteAction,
} from "@/lib/actions/organizer-knowledge";
import {
  KT,
  filterKnowledgeNotes,
  formatNotesCount,
  resolveKtLocale,
} from "@/lib/ai/knowledge-tab-strings";

interface KnowledgeTabProps {
  orgId: string;
  initialProfile?: BusinessProfile | null;
  initialNotes?: KnowledgeNote[];
  initialLiveSettings?: LiveBusinessSettings | null;
  canEdit?: boolean;
  locale?: string;
  showSettingsLink?: boolean;
}

const STARTER_TEMPLATES = [
  {
    title: "Cancellation Policy",
    prompt: "Tell the assistant your cancellation rules (e.g. free cancellation up to 48 hours before…)",
  },
  {
    title: "Security Deposit Policy",
    prompt: "Tell the assistant your deposit requirements (e.g. a refundable deposit of $X is held at pickup…)",
  },
  {
    title: "Fuel & Return Policy",
    prompt: "Tell the assistant how vehicles or items must be returned (e.g. returned with a full tank; missing fuel charged at…)",
  },
];

export default function KnowledgeTab({
  orgId,
  initialProfile = null,
  initialNotes = [],
  initialLiveSettings = null,
  canEdit = true,
  locale = "en",
  showSettingsLink = false,
}: KnowledgeTabProps) {
  const ktLocale = resolveKtLocale(locale);
  const t = KT[ktLocale];

  // ── Dismissible Notice State ───────────────────────────────────────────────
  const [warningDismissed, setWarningDismissed] = useState(false);

  // ── Profile State ──────────────────────────────────────────────────────────
  const [profile, setProfile] = useState<{
    what_business_does: string;
    location: string;
    tone_of_voice: string;
    house_rules: string;
    contact_routing: string;
  }>({
    what_business_does: initialProfile?.what_business_does || "",
    location: initialProfile?.location || "",
    tone_of_voice: initialProfile?.tone_of_voice || "",
    house_rules: initialProfile?.house_rules || "",
    contact_routing: initialProfile?.contact_routing || "",
  });

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // ── Notes State ────────────────────────────────────────────────────────────
  const [notes, setNotes] = useState<KnowledgeNote[]>(initialNotes);
  const [searchQuery, setSearchQuery] = useState("");
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<KnowledgeNote | null>(null);
  const [noteForm, setNoteForm] = useState({ title: "", body: "" });
  const [noteError, setNoteError] = useState<string | null>(null);
  const [submittingNote, setSubmittingNote] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filteredNotes = filterKnowledgeNotes(notes, searchQuery);

  // ── Handle Profile Save ───────────────────────────────────────────────────
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || savingProfile) return;

    setSavingProfile(true);
    setProfileSuccess(false);
    setProfileError(null);

    try {
      const res = await saveBusinessProfileAction(orgId, {
        ...profile,
        opening_hours: initialProfile?.opening_hours || "",
      });
      if (res.ok && res.data) {
        setProfile({
          what_business_does: res.data.what_business_does || "",
          location: res.data.location || "",
          tone_of_voice: res.data.tone_of_voice || "",
          house_rules: res.data.house_rules || "",
          contact_routing: res.data.contact_routing || "",
        });
        setProfileSuccess(true);
        setTimeout(() => setProfileSuccess(false), 4000);
      } else {
        setProfileError(res.error || t.profileSaveFailed);
      }
    } catch {
      setProfileError(t.profileUnexpectedError);
    } finally {
      setSavingProfile(false);
    }
  };

  // ── Handle Note Dialog ────────────────────────────────────────────────────
  const openCreateDialog = (prefill?: { title: string; body: string }) => {
    setEditingNote(null);
    setNoteForm(prefill || { title: "", body: "" });
    setNoteError(null);
    setIsDialogOpen(true);
  };

  const openEditDialog = (note: KnowledgeNote) => {
    setEditingNote(note);
    setNoteForm({ title: note.title, body: note.body });
    setNoteError(null);
    setIsDialogOpen(true);
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || submittingNote) return;

    const validation = validateKnowledgeNoteContent(noteForm.title, noteForm.body);
    if (!validation.valid) {
      setNoteError(validation.error || t.invalidNoteData);
      return;
    }

    setSubmittingNote(true);
    setNoteError(null);

    try {
      if (editingNote) {
        const res = await updateKnowledgeNoteAction(orgId, editingNote.id, noteForm);
        if (res.ok && res.data) {
          setNotes((prev) =>
            prev.map((n) => (n.id === editingNote.id ? (res.data as KnowledgeNote) : n))
          );
          setIsDialogOpen(false);
        } else {
          setNoteError(res.error || t.updateFailed);
        }
      } else {
        const res = await createKnowledgeNoteAction(orgId, noteForm);
        if (res.ok && res.data) {
          setNotes((prev) => [res.data as KnowledgeNote, ...prev]);
          setIsDialogOpen(false);
        } else {
          setNoteError(res.error || t.createFailed);
        }
      }
    } catch {
      setNoteError(t.unexpectedError);
    } finally {
      setSubmittingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!canEdit || deletingId) return;
    if (!confirm(t.deleteConfirm)) return;

    setDeletingId(noteId);
    try {
      const res = await deleteKnowledgeNoteAction(orgId, noteId);
      if (res.ok) {
        setNotes((prev) => prev.filter((n) => n.id !== noteId));
      } else {
        alert(res.error || t.deleteFailed);
      }
    } catch {
      alert(t.deleteFailed);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-8 py-2">
      {/* ── Dismissible Privacy Notice Line ── */}
      {!warningDismissed && (
        <div className="flex items-center justify-between gap-3 border-b border-border pb-3 text-sm text-muted-foreground">
          <div className="flex items-center gap-2 min-w-0">
            <IconInfoCircle className="h-4 w-4 shrink-0 text-primary" />
            <span className="truncate">{t.warningText}</span>
          </div>
          <button
            type="button"
            onClick={() => setWarningDismissed(true)}
            aria-label={t.dismissWarning}
            className="shrink-0 rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          >
            <IconX className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ── Section 1: Knowledge Notes ── */}
      <section className="space-y-4">
        <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-semibold tracking-tight text-foreground flex items-center gap-2">
                <IconBook className="h-5 w-5 text-primary" />
                {t.sectionTitle}
              </h2>
              <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                {formatNotesCount(notes.length, ktLocale)}
              </span>
              {showSettingsLink && (
                <Link
                  href={`/dashboard/org/${orgId}/ai/settings`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
                >
                  <IconSettings className="h-3.5 w-3.5" />
                  {t.aiSettingsLink}
                </Link>
              )}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{t.sectionDesc}</p>
          </div>

          {canEdit && (
            <Button
              type="button"
              onClick={() => openCreateDialog()}
              disabled={notes.length >= 100}
              className="gap-2 self-start sm:self-auto"
            >
              <IconPlus className="h-4 w-4" />
              {t.addNote}
            </Button>
          )}
        </div>

        {/* Search Toolbar (shown when notes exist) */}
        {notes.length > 0 && (
          <div className="relative max-w-sm">
            <IconSearch className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              aria-label={t.searchPlaceholder}
              className="pl-9 pr-9 rounded-xl"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label={t.clearSearch}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
              >
                <IconX className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Empty State vs Notes List */}
        {notes.length === 0 ? (
          <div className="py-8 text-center space-y-5">
            <div className="max-w-md mx-auto space-y-1.5">
              <h3 className="text-base font-semibold text-foreground">{t.emptyTitle}</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">{t.emptyDesc}</p>
            </div>

            {canEdit && (
              <div className="space-y-2.5">
                <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {t.starterLabel}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {STARTER_TEMPLATES.map((tmpl, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => openCreateDialog({ title: tmpl.title, body: "" })}
                      title={tmpl.prompt}
                      className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted transition-colors"
                    >
                      <IconPlus className="h-3.5 w-3.5 text-primary" />
                      {tmpl.title}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {canEdit && (
              <div>
                <Button type="button" onClick={() => openCreateDialog()} className="gap-2">
                  <IconPlus className="h-4 w-4" />
                  {t.addFirstNote}
                </Button>
              </div>
            )}
          </div>
        ) : filteredNotes.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">{t.noSearchResults}</p>
        ) : (
          <ul className="divide-y divide-border">
            {filteredNotes.map((note) => (
              <li
                key={note.id}
                className="flex items-start justify-between gap-4 py-3.5"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <IconBook className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="text-sm font-medium text-foreground">
                        {note.title}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {note.updated_at
                          ? new Date(note.updated_at).toLocaleDateString()
                          : t.recentlyAdded}
                      </span>
                    </div>
                    <p className="text-sm text-muted-foreground line-clamp-2 whitespace-pre-wrap">
                      {note.body}
                    </p>
                  </div>
                </div>

                {canEdit && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={deletingId === note.id}
                        aria-label={t.noteActionsMenu}
                        className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
                      >
                        {deletingId === note.id ? (
                          <IconLoader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <IconDotsVertical className="h-4 w-4" />
                        )}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => openEditDialog(note)} className="gap-2">
                        <IconEdit className="h-4 w-4" />
                        {t.editNote}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => handleDeleteNote(note.id)}
                        className="gap-2 text-destructive focus:text-destructive"
                      >
                        <IconTrash className="h-4 w-4" />
                        {t.deleteNote}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ── Section 2: Business Profile (Collapsed by default) ── */}
      <details className="group border-t border-border pt-4">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-2 select-none">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <IconBuilding className="h-4 w-4 shrink-0 text-primary" />
              <span className="text-base font-semibold text-foreground">{t.profileTitle}</span>
              {!canEdit && (
                <span className="rounded-lg bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                  {t.readOnlyRole}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">{t.profileDesc}</p>
          </div>
          <IconChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>

        <form onSubmit={handleSaveProfile} className="mt-4 space-y-6 pb-2">
          <div className="grid gap-6 sm:grid-cols-2">
            {/* What the business does */}
            <div className="space-y-2 sm:col-span-2">
              <label className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                {t.whatBusinessDoesLabel}
              </label>
              <Textarea
                value={profile.what_business_does}
                onChange={(e) => setProfile({ ...profile, what_business_does: e.target.value })}
                disabled={!canEdit || savingProfile}
                rows={2}
                placeholder={t.whatBusinessDoesPlaceholder}
                className="resize-none"
              />
              <p className="text-xs text-muted-foreground">{t.whatBusinessDoesHelp}</p>
            </div>

            {/* Location */}
            <div className="space-y-2">
              <label className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <IconMapPin className="h-4 w-4 text-muted-foreground" />
                {t.locationLabel}
              </label>
              <Input
                value={profile.location}
                onChange={(e) => setProfile({ ...profile, location: e.target.value })}
                disabled={!canEdit || savingProfile}
                placeholder={t.locationPlaceholder}
              />
              <p className="text-xs text-muted-foreground">{t.locationHelp}</p>
            </div>

            {/* Tone of voice */}
            <div className="space-y-2">
              <label className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <IconSpeakerphone className="h-4 w-4 text-muted-foreground" />
                {t.toneLabel}
              </label>
              <Input
                value={profile.tone_of_voice}
                onChange={(e) => setProfile({ ...profile, tone_of_voice: e.target.value })}
                disabled={!canEdit || savingProfile}
                placeholder={t.tonePlaceholder}
              />
              <p className="text-xs text-muted-foreground">{t.toneHelp}</p>
            </div>

            {/* Contact routing */}
            <div className="space-y-2">
              <label className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <IconPhoneCall className="h-4 w-4 text-muted-foreground" />
                {t.contactRoutingLabel}
              </label>
              <Input
                value={profile.contact_routing}
                onChange={(e) => setProfile({ ...profile, contact_routing: e.target.value })}
                disabled={!canEdit || savingProfile}
                placeholder={t.contactRoutingPlaceholder}
              />
              <p className="text-xs text-muted-foreground">{t.contactRoutingHelp}</p>
            </div>

            {/* House rules */}
            <div className="space-y-2 sm:col-span-2">
              <label className="text-sm font-semibold text-foreground flex items-center gap-1.5">
                <IconShield className="h-4 w-4 text-muted-foreground" />
                {t.houseRulesLabel}
              </label>
              <Textarea
                value={profile.house_rules}
                onChange={(e) => setProfile({ ...profile, house_rules: e.target.value })}
                disabled={!canEdit || savingProfile}
                rows={2}
                placeholder={t.houseRulesPlaceholder}
                className="resize-none"
              />
              <p className="text-xs text-muted-foreground">{t.houseRulesHelp}</p>
            </div>
          </div>

          <div className="flex items-center gap-4 pt-2">
            {canEdit && (
              <Button type="submit" disabled={savingProfile} className="gap-2">
                {savingProfile ? (
                  <>
                    <IconLoader2 className="h-4 w-4 animate-spin" />
                    {t.savingProfile}
                  </>
                ) : (
                  t.saveProfile
                )}
              </Button>
            )}

            {profileSuccess && (
              <span className="flex items-center gap-1.5 text-sm font-medium text-emerald-600 dark:text-emerald-400">
                <IconCheck className="h-4 w-4" />
                {t.profileSaved}
              </span>
            )}
            {profileError && (
              <span className="flex items-center gap-1.5 text-sm font-medium text-destructive">
                <IconAlertTriangle className="h-4 w-4" />
                {profileError}
              </span>
            )}
          </div>
        </form>
      </details>

      {/* ── Section 3: From your business settings (Read-only, Collapsed by default) ── */}
      <details className="group border-t border-border pt-4">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-2 select-none">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <IconBuilding className="h-4 w-4 shrink-0 text-primary" />
              <span className="text-base font-semibold text-foreground">{t.settingsTitle}</span>
              <span className="rounded-lg bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                {t.readOnly}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">{t.settingsDesc}</p>
          </div>
          <IconChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>

        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 text-sm pb-2">
          <div>
            <span className="text-xs font-medium text-muted-foreground">{t.fieldName}</span>
            <p className="font-medium text-foreground">{initialLiveSettings?.name || t.notOnFile}</p>
          </div>
          <div>
            <span className="text-xs font-medium text-muted-foreground">{t.fieldType}</span>
            <p className="font-medium text-foreground">{initialLiveSettings?.type || t.notOnFile}</p>
          </div>
          <div>
            <span className="text-xs font-medium text-muted-foreground">{t.fieldTimezone}</span>
            <p className="font-mono text-xs text-foreground">
              {initialLiveSettings?.timezone || t.notOnFile}
            </p>
          </div>
          <div>
            <span className="text-xs font-medium text-muted-foreground">{t.fieldCurrency}</span>
            <p className="font-mono text-xs font-semibold text-foreground">
              {initialLiveSettings?.currency || t.notOnFile}
            </p>
          </div>
          <div className="sm:col-span-2">
            <span className="text-xs font-medium text-muted-foreground">{t.fieldAddress}</span>
            <p className="text-foreground">
              {initialLiveSettings?.address?.fullFormatted || t.notOnFile}
            </p>
          </div>
          <div className="sm:col-span-2">
            <span className="text-xs font-medium text-muted-foreground">{t.fieldContact}</span>
            <p className="text-foreground">
              {[
                initialLiveSettings?.contact?.email
                  ? `${t.emailPrefix}: ${initialLiveSettings.contact.email}`
                  : null,
                initialLiveSettings?.contact?.phone
                  ? `${t.phonePrefix}: ${initialLiveSettings.contact.phone}`
                  : null,
                initialLiveSettings?.contact?.website
                  ? `${t.websitePrefix}: ${initialLiveSettings.contact.website}`
                  : null,
              ]
                .filter(Boolean)
                .join(" • ") || t.notOnFile}
            </p>
          </div>
          <div className="sm:col-span-2">
            <span className="text-xs font-medium text-muted-foreground">{t.fieldHours}</span>
            <p className="text-xs text-muted-foreground whitespace-pre-wrap">
              {formatHoursDisplay(initialLiveSettings?.hours)}
            </p>
          </div>
          <div className="sm:col-span-2">
            <span className="text-xs font-medium text-muted-foreground">{t.fieldOfferings}</span>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {initialLiveSettings?.offerings && initialLiveSettings.offerings.length > 0 ? (
                initialLiveSettings.offerings.map((off) => (
                  <span
                    key={off}
                    className="rounded-lg border border-border bg-muted/50 px-2 py-0.5 text-xs font-medium text-foreground"
                  >
                    {off}
                  </span>
                ))
              ) : (
                <span className="text-muted-foreground text-xs">{t.notOnFile}</span>
              )}
            </div>
          </div>
        </div>
      </details>

      {/* ── Dialog for Create / Edit Note ── */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingNote ? t.dialogEditTitle : t.dialogAddTitle}
            </DialogTitle>
            <DialogDescription>{t.dialogDesc}</DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveNote} className="space-y-4 py-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-foreground">
                  {t.noteTitleLabel}
                </label>
                <span className="text-xs text-muted-foreground">
                  {noteForm.title.length} / 100
                </span>
              </div>
              <Input
                value={noteForm.title}
                onChange={(e) => setNoteForm({ ...noteForm, title: e.target.value })}
                maxLength={100}
                placeholder={t.noteTitlePlaceholder}
                required
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-foreground">
                  {t.noteBodyLabel}
                </label>
                <span className="text-xs text-muted-foreground">
                  {noteForm.body.length} / 1,500
                </span>
              </div>
              <Textarea
                value={noteForm.body}
                onChange={(e) => setNoteForm({ ...noteForm, body: e.target.value })}
                maxLength={1500}
                rows={5}
                placeholder={t.noteBodyPlaceholder}
                className="resize-none"
                required
              />
            </div>

            <div className="flex items-center gap-2 rounded-lg bg-muted p-2.5 text-xs text-muted-foreground">
              <IconInfoCircle className="h-4 w-4 shrink-0" />
              <span>{t.guardNotice}</span>
            </div>

            {noteError && (
              <p className="text-xs font-semibold text-destructive flex items-center gap-1">
                <IconAlertTriangle className="h-3.5 w-3.5" />
                {noteError}
              </p>
            )}

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsDialogOpen(false)}
                disabled={submittingNote}
              >
                {t.cancel}
              </Button>
              <Button type="submit" disabled={submittingNote} className="gap-2">
                {submittingNote ? (
                  <>
                    <IconLoader2 className="h-4 w-4 animate-spin" />
                    {t.saving}
                  </>
                ) : editingNote ? (
                  t.updateNote
                ) : (
                  t.createNote
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
