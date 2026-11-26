"use client";

import { useState } from "react";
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
  IconClock,
  IconSpeakerphone,
  IconShield,
  IconPhoneCall,
  IconInfoCircle,
} from "@tabler/icons-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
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

interface KnowledgeTabProps {
  orgId: string;
  initialProfile?: BusinessProfile | null;
  initialNotes?: KnowledgeNote[];
  initialLiveSettings?: LiveBusinessSettings | null;
  canEdit?: boolean;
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
}: KnowledgeTabProps) {
  // ── Profile State ──────────────────────────────────────────────────────────
  const [profile, setProfile] = useState<BusinessProfile>({
    tenant_id: orgId,
    what_business_does: initialProfile?.what_business_does || "",
    location: initialProfile?.location || "",
    opening_hours: initialProfile?.opening_hours || "",
    tone_of_voice: initialProfile?.tone_of_voice || "",
    house_rules: initialProfile?.house_rules || "",
    contact_routing: initialProfile?.contact_routing || "",
  });

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSuccess, setProfileSuccess] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  // ── Notes State ────────────────────────────────────────────────────────────
  const [notes, setNotes] = useState<KnowledgeNote[]>(initialNotes);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<KnowledgeNote | null>(null);
  const [noteForm, setNoteForm] = useState({ title: "", body: "" });
  const [noteError, setNoteError] = useState<string | null>(null);
  const [submittingNote, setSubmittingNote] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // ── Handle Profile Save ───────────────────────────────────────────────────
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || savingProfile) return;

    setSavingProfile(true);
    setProfileSuccess(false);
    setProfileError(null);

    try {
      const res = await saveBusinessProfileAction(orgId, profile);
      if (res.ok && res.data) {
        setProfile(res.data);
        setProfileSuccess(true);
        setTimeout(() => setProfileSuccess(false), 4000);
      } else {
        setProfileError(res.error || "Failed to save business profile.");
      }
    } catch {
      setProfileError("An unexpected error occurred while saving profile.");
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

    // Client-side quick check
    const validation = validateKnowledgeNoteContent(noteForm.title, noteForm.body);
    if (!validation.valid) {
      setNoteError(validation.error || "Invalid note data.");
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
          setNoteError(res.error || "Failed to update note.");
        }
      } else {
        const res = await createKnowledgeNoteAction(orgId, noteForm);
        if (res.ok && res.data) {
          setNotes((prev) => [res.data as KnowledgeNote, ...prev]);
          setIsDialogOpen(false);
        } else {
          setNoteError(res.error || "Failed to create note.");
        }
      }
    } catch {
      setNoteError("An unexpected error occurred.");
    } finally {
      setSubmittingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!canEdit || deletingId) return;
    if (!confirm("Are you sure you want to delete this knowledge note?")) return;

    setDeletingId(noteId);
    try {
      const res = await deleteKnowledgeNoteAction(orgId, noteId);
      if (res.ok) {
        setNotes((prev) => prev.filter((n) => n.id !== noteId));
      } else {
        alert(res.error || "Failed to delete note.");
      }
    } catch {
      alert("Failed to delete note.");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-10 py-2">
      {/* ── Security & Privacy Notice Banner ── */}
      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900">
        <IconAlertTriangle className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
        <div className="space-y-1">
          <p className="font-semibold text-amber-950">Keep knowledge notes general and policy-focused</p>
          <p className="text-amber-800 leading-relaxed">
            Do not enter customer contact details, personal phone numbers, credit card numbers, or API secrets.
            The assistant uses these notes to answer customer and operational questions.
          </p>
        </div>
      </div>

      {/* ── Section 0: From your business settings (Read-only) ── */}
      <section className="space-y-4">
        <div className="border-b border-zinc-200 pb-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-zinc-900 flex items-center gap-2">
                <IconBuilding className="h-5 w-5 text-orange-600" />
                From your business settings
              </h2>
              <p className="mt-1 text-sm text-zinc-500">
                Live configuration loaded directly from your organization, business listing, and website records. These settings are authoritative and win over conflicting notes.
              </p>
            </div>
            <span className="rounded-lg bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-600">
              Read-only
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 text-sm">
            <div>
              <span className="text-xs font-medium text-zinc-500">Name</span>
              <p className="font-medium text-zinc-900">{initialLiveSettings?.name || "Not on file"}</p>
            </div>
            <div>
              <span className="text-xs font-medium text-zinc-500">Type</span>
              <p className="font-medium text-zinc-900">{initialLiveSettings?.type || "Not on file"}</p>
            </div>
            <div>
              <span className="text-xs font-medium text-zinc-500">Timezone</span>
              <p className="font-mono text-xs text-zinc-800">{initialLiveSettings?.timezone || "Not on file"}</p>
            </div>
            <div>
              <span className="text-xs font-medium text-zinc-500">Currency</span>
              <p className="font-mono text-xs font-semibold text-zinc-800">{initialLiveSettings?.currency || "Not on file"}</p>
            </div>
            <div className="sm:col-span-2">
              <span className="text-xs font-medium text-zinc-500">Address</span>
              <p className="text-zinc-800">{initialLiveSettings?.address?.fullFormatted || "Not on file"}</p>
            </div>
            <div className="sm:col-span-2">
              <span className="text-xs font-medium text-zinc-500">Contact</span>
              <p className="text-zinc-800">
                {[
                  initialLiveSettings?.contact?.email ? `Email: ${initialLiveSettings.contact.email}` : null,
                  initialLiveSettings?.contact?.phone ? `Phone: ${initialLiveSettings.contact.phone}` : null,
                  initialLiveSettings?.contact?.website ? `Website: ${initialLiveSettings.contact.website}` : null,
                ].filter(Boolean).join(" • ") || "Not on file"}
              </p>
            </div>
            <div className="sm:col-span-2">
              <span className="text-xs font-medium text-zinc-500">Opening Hours</span>
              <p className="text-xs text-zinc-700 whitespace-pre-wrap">
                {formatHoursDisplay(initialLiveSettings?.hours)}
              </p>
            </div>
            <div className="sm:col-span-2">
              <span className="text-xs font-medium text-zinc-500">Offerings & Capabilities</span>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {initialLiveSettings?.offerings && initialLiveSettings.offerings.length > 0 ? (
                  initialLiveSettings.offerings.map((off) => (
                    <span
                      key={off}
                      className="rounded bg-white border border-zinc-200 px-2 py-0.5 text-xs text-zinc-700 font-medium"
                    >
                      {off}
                    </span>
                  ))
                ) : (
                  <span className="text-zinc-400 text-xs">Not on file</span>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Section 1: Business Profile ── */}
      <section className="space-y-6">
        <div className="border-b border-zinc-200 pb-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-zinc-900 flex items-center gap-2">
                <IconBuilding className="h-5 w-5 text-orange-600" />
                Business Profile
              </h2>
              <p className="mt-1 text-sm text-zinc-500">
                Core identity, opening hours, tone, and rules. Always included in the assistant’s context.
              </p>
            </div>
            {!canEdit && (
              <span className="rounded-lg bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-600">
                Read-only for your role
              </span>
            )}
          </div>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-6">
          <div className="grid gap-6 sm:grid-cols-2">
            {/* What the business does */}
            <div className="space-y-2 sm:col-span-2">
              <label className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5">
                What your business does
              </label>
              <Textarea
                value={profile.what_business_does}
                onChange={(e) => setProfile({ ...profile, what_business_does: e.target.value })}
                disabled={!canEdit || savingProfile}
                rows={2}
                placeholder="e.g. We are a boutique car rental service providing luxury SUVs and sedans for airport pickups and weekend trips."
                className="resize-none"
              />
              <p className="text-xs text-zinc-400">
                Summarize your core products, services, or specialty in 1–2 sentences.
              </p>
            </div>

            {/* Location */}
            <div className="space-y-2">
              <label className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5">
                <IconMapPin className="h-4 w-4 text-zinc-400" />
                Location
              </label>
              <Input
                value={profile.location}
                onChange={(e) => setProfile({ ...profile, location: e.target.value })}
                disabled={!canEdit || savingProfile}
                placeholder="e.g. Terminal 2, Arrivals Hall, Zurich Airport"
              />
              <p className="text-xs text-zinc-400">Pickup desk, storefront address, or service region.</p>
            </div>

            {/* Opening hours */}
            <div className="space-y-2">
              <label className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5">
                <IconClock className="h-4 w-4 text-zinc-400" />
                Opening hours (text)
              </label>
              <Input
                value={profile.opening_hours}
                onChange={(e) => setProfile({ ...profile, opening_hours: e.target.value })}
                disabled={!canEdit || savingProfile}
                placeholder="e.g. Mon–Sat 08:00–20:00, Sun 10:00–18:00. Closed on Christmas Day."
              />
              <p className="text-xs text-zinc-400">Regular hours and standard holiday closures.</p>
            </div>

            {/* Tone of voice */}
            <div className="space-y-2">
              <label className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5">
                <IconSpeakerphone className="h-4 w-4 text-zinc-400" />
                Tone of voice
              </label>
              <Input
                value={profile.tone_of_voice}
                onChange={(e) => setProfile({ ...profile, tone_of_voice: e.target.value })}
                disabled={!canEdit || savingProfile}
                placeholder="e.g. Warm, courteous, direct, and professional"
              />
              <p className="text-xs text-zinc-400">Guiding style for drafting customer announcements and replies.</p>
            </div>

            {/* Contact routing */}
            <div className="space-y-2">
              <label className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5">
                <IconPhoneCall className="h-4 w-4 text-zinc-400" />
                Contact routing
              </label>
              <Input
                value={profile.contact_routing}
                onChange={(e) => setProfile({ ...profile, contact_routing: e.target.value })}
                disabled={!canEdit || savingProfile}
                placeholder="e.g. Roadside assistance: dispatch desk; Billing: finance team"
              />
              <p className="text-xs text-zinc-400">Internal department names or teams for specific inquiries.</p>
            </div>

            {/* House rules */}
            <div className="space-y-2 sm:col-span-2">
              <label className="text-sm font-semibold text-zinc-800 flex items-center gap-1.5">
                <IconShield className="h-4 w-4 text-zinc-400" />
                House rules
              </label>
              <Textarea
                value={profile.house_rules}
                onChange={(e) => setProfile({ ...profile, house_rules: e.target.value })}
                disabled={!canEdit || savingProfile}
                rows={2}
                placeholder="e.g. Minimum driver age is 21. No smoking inside vehicles. Pets must be in approved carriers."
                className="resize-none"
              />
              <p className="text-xs text-zinc-400">General operating standards or customer conduct rules.</p>
            </div>
          </div>

          {/* Feedback & Actions */}
          <div className="flex items-center gap-4 pt-2">
            {canEdit && (
              <Button type="submit" disabled={savingProfile} className="gap-2">
                {savingProfile ? (
                  <>
                    <IconLoader2 className="h-4 w-4 animate-spin" />
                    Saving Profile...
                  </>
                ) : (
                  "Save Profile"
                )}
              </Button>
            )}

            {profileSuccess && (
              <span className="flex items-center gap-1.5 text-sm font-medium text-emerald-700">
                <IconCheck className="h-4 w-4" />
                Profile updated successfully.
              </span>
            )}
            {profileError && (
              <span className="flex items-center gap-1.5 text-sm font-medium text-red-700">
                <IconAlertTriangle className="h-4 w-4" />
                {profileError}
              </span>
            )}
          </div>
        </form>
      </section>

      {/* ── Section 2: Knowledge Notes ── */}
      <section className="space-y-6">
        <div className="border-b border-zinc-200 pb-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-semibold tracking-tight text-zinc-900 flex items-center gap-2">
                  <IconBook className="h-5 w-5 text-orange-600" />
                  Knowledge Notes
                </h2>
                <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-xs font-semibold text-zinc-600">
                  {notes.length} of 100 notes used
                </span>
              </div>
              <p className="mt-1 text-sm text-zinc-500">
                Short titled reference policies. The assistant contextually retrieves the top 5 most relevant notes per turn.
              </p>
            </div>

            {canEdit && (
              <Button
                type="button"
                onClick={() => openCreateDialog()}
                disabled={notes.length >= 100}
                className="gap-2 self-start sm:self-auto"
              >
                <IconPlus className="h-4 w-4" />
                Add Note
              </Button>
            )}
          </div>
        </div>

        {/* Empty State with Starter Templates */}
        {notes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-300 p-8 text-center bg-zinc-50/50 space-y-6">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-zinc-100 text-zinc-600">
              <IconBook className="h-6 w-6" />
            </div>

            <div className="max-w-md mx-auto space-y-2">
              <h3 className="text-base font-semibold text-zinc-900">No knowledge notes yet</h3>
              <p className="text-sm text-zinc-500 leading-relaxed">
                Add short notes on policies, security deposits, or pickup instructions. When customers or managers ask,
                the assistant answers using your exact on-file policy.
              </p>
            </div>

            {/* Blank starter templates — title and prompt text only, nothing prefilled */}
            {canEdit && (
              <div className="text-left max-w-2xl mx-auto space-y-3 pt-2">
                <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Common notes to add:
                </p>
                <div className="grid gap-3 sm:grid-cols-3">
                  {STARTER_TEMPLATES.map((tmpl, idx) => (
                    <div
                      key={idx}
                      className="flex flex-col justify-between rounded-xl border border-zinc-200 bg-white p-4 space-y-2"
                    >
                      <div>
                        <h4 className="text-xs font-semibold text-zinc-900">{tmpl.title}</h4>
                        <p className="text-xs text-zinc-400 mt-1 leading-relaxed italic">
                          {tmpl.prompt}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => openCreateDialog({ title: tmpl.title, body: "" })}
                        className="text-xs h-7 mt-2"
                      >
                        Start this note
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {canEdit && (
              <div className="pt-2">
                <Button type="button" onClick={() => openCreateDialog()} className="gap-2">
                  <IconPlus className="h-4 w-4" />
                  Add Your First Note
                </Button>
              </div>
            )}
          </div>
        ) : (
          /* Notes Grid */
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {notes.map((note) => (
              <Card key={note.id} className="flex flex-col justify-between">
                <CardHeader className="p-4 pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="text-sm font-semibold text-zinc-900 leading-snug">
                      {note.title}
                    </CardTitle>
                    {canEdit && (
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => openEditDialog(note)}
                          className="h-7 w-7 text-zinc-400 hover:text-zinc-700"
                          title="Edit note"
                        >
                          <IconEdit className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDeleteNote(note.id)}
                          disabled={deletingId === note.id}
                          className="h-7 w-7 text-zinc-400 hover:text-red-600"
                          title="Delete note"
                        >
                          {deletingId === note.id ? (
                            <IconLoader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <IconTrash className="h-3.5 w-3.5" />
                          )}
                        </Button>
                      </div>
                    )}
                  </div>
                  <CardDescription className="text-xs text-zinc-400">
                    {note.updated_at
                      ? `Updated ${new Date(note.updated_at).toLocaleDateString()}`
                      : "Recently added"}
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-4 pt-2">
                  <p className="text-xs text-zinc-600 leading-relaxed whitespace-pre-wrap">
                    {note.body}
                  </p>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* ── Dialog for Create / Edit Note ── */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingNote ? "Edit Knowledge Note" : "Add Knowledge Note"}
            </DialogTitle>
            <DialogDescription>
              Short reference guidelines used by the assistant to answer customer and operational questions.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveNote} className="space-y-4 py-2">
            {/* Title */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-zinc-800">
                  Note Title
                </label>
                <span className="text-xs text-zinc-400">
                  {noteForm.title.length} / 100
                </span>
              </div>
              <Input
                value={noteForm.title}
                onChange={(e) => setNoteForm({ ...noteForm, title: e.target.value })}
                maxLength={100}
                placeholder="e.g. Cancellation policy"
                required
              />
            </div>

            {/* Body */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-sm font-semibold text-zinc-800">
                  Note Body
                </label>
                <span className="text-xs text-zinc-400">
                  {noteForm.body.length} / 1,500
                </span>
              </div>
              <Textarea
                value={noteForm.body}
                onChange={(e) => setNoteForm({ ...noteForm, body: e.target.value })}
                maxLength={1500}
                rows={5}
                placeholder="Describe the policy, rule, or guideline clearly..."
                className="resize-none"
                required
              />
            </div>

            {/* Guard Warning */}
            <div className="flex items-center gap-2 rounded-lg bg-zinc-100 p-2.5 text-xs text-zinc-600">
              <IconInfoCircle className="h-4 w-4 shrink-0 text-zinc-500" />
              <span>Do not include emails, phone numbers, card digits, or secret tokens.</span>
            </div>

            {noteError && (
              <p className="text-xs font-semibold text-red-600 flex items-center gap-1">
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
                Cancel
              </Button>
              <Button type="submit" disabled={submittingNote} className="gap-2">
                {submittingNote ? (
                  <>
                    <IconLoader2 className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : editingNote ? (
                  "Update Note"
                ) : (
                  "Create Note"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
