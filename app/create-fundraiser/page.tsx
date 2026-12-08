"use client";

import { useEffect, useMemo, useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import {
  CreatorField,
  CreatorPanel,
  CreatorWorkspace,
  greenInputClass,
} from "@/components/CreatorWorkspace";
import { supabase } from "@/lib/supabase";
import {
  validateVideoMagicBytes,
  videoMimeToExtension,
  VIDEO_MAX_BYTES,
  VIDEO_MAGIC_HEAD_BYTES,
} from "@/lib/video-validation";
import RichTextEditor from "@/components/editor/RichTextEditor";
import { slugify } from "@/lib/slug";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { ImageUploader } from "@/components/shared/ImageUploader";
import BeneficiarySelector, {
  EMPTY_BENEFICIARY_DRAFT,
  type BeneficiaryDraft,
} from "@/components/fundraisers/BeneficiarySelector";
import { validateBeneficiary, beneficiaryTypeLabel } from "@/lib/beneficiary";
import { CAMPAIGN_CATEGORIES } from "@/lib/categories";
import {
  currencyExponent,
  formatMajorCurrency,
  formatMinorToMajor,
  getGoalPresets,
  MIN_DONATION_MINOR,
  parseMajorToMinor,
  SUPPORTED_CURRENCIES,
} from "@/lib/currency.mjs";

// Fundraiser photos keep their full originals; the detail-page hero
// (FundraiserMediaSlider) frames them at its own mobile ratio.
const MAX_FUNDRAISER_PHOTOS = 8;

const FUNDRAISER_STEPS = [
  { label: "Fundraiser Details" },
  { label: "Goal & Story" },
  { label: "Settings" },
  { label: "Review & Publish" },
];

type OrganizerProfile = {
  id: string;
  name: string;
  photo?: string | null;
  fundraising_approved: boolean;
};

function generateSlug(title: string) {
  return slugify(title);
}

function money(value: string | number, currency: string) {
  return formatMajorCurrency(value || "0", currency) ?? `0 ${currency}`;
}

export default function CreateFundraiserPage() {
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState(0);
  // Anchor for the step-change scroll reset below.
  const formTopRef = useRef<HTMLDivElement>(null);

  /**
   * Scroll back to the top of the form whenever the step changes.
   *
   * Advancing only swapped the rendered step; the scroll offset stayed where it
   * was, so on a long step "Next" left the user mid-page looking at the middle
   * of a form they had not seen the top of.
   *
   * One effect on the step index rather than a call inside each of Next/Back:
   * this is a single wizard with one `currentStep`, so any future navigation
   * (a progress-bar jump, validation bouncing someone back) is covered without
   * remembering to add it.
   *
   * Walks up from the form to find a scrollable ancestor before falling back to
   * the window, because on some layouts the page itself does not scroll — the
   * container does, and scrolling the window there does nothing.
   */
  useEffect(() => {
    const node = formTopRef.current;
    if (!node) return;

    let el: HTMLElement | null = node.parentElement;
    while (el && el !== document.body) {
      const { overflowY } = getComputedStyle(el);
      if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight) {
        el.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      el = el.parentElement;
    }

    node.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [currentStep]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [uploadProgress, setUploadProgress] = useState("");
  const [visibility, setVisibility] = useState("public");
  const [organizers, setOrganizers] = useState<OrganizerProfile[]>([]);
  const [beneficiary, setBeneficiary] = useState<BeneficiaryDraft>(EMPTY_BENEFICIARY_DRAFT);
  // Fallback for the "self" beneficiary type, which normally derives its
  // name from the selected organizer — personal fundraisers (no
  // organizer) need a real name from somewhere else.
  const [userDisplayName, setUserDisplayName] = useState("");

  const [form, setForm] = useState({
    title: "",
    currency: "USD",
    short_description: "",
    story: "",
    goal: "",
    raised: "",
    organizer_id: "",
    organizer: "",
    banner: "",
    category: "",
    tags: "",
  });

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      if (!data.session) {
        router.push("/login");
        return;
      }
      setEmail(data.session.user.email || "");
      const { data: profile } = await supabase
        .from("profiles")
        .select("status, account_info")
        .eq("id", data.session.user.id)
        .maybeSingle();
      if (profile?.status === "suspended") {
        router.push("/login?suspended=1");
        return;
      }

      const accountInfo = (profile?.account_info ?? {}) as { firstName?: string; lastName?: string };
      const fullName = [accountInfo.firstName, accountInfo.lastName].filter(Boolean).join(" ").trim();
      setUserDisplayName(fullName || (data.session.user.email?.split("@")[0] ?? ""));
      const { data: organizerProfiles, error: organizerError } = await supabase
        .from("organizers")
        .select("id, name, photo, fundraising_approved")
        .eq("user_id", data.session.user.id)
        .order("created_at", { ascending: true });

      if (organizerError) {
        setError(organizerError.message);
      }

      const profiles = organizerProfiles ?? [];
      const requestedOrganizerId = new URLSearchParams(window.location.search).get("organizer");
      const selectedOrganizer =
        profiles.find((organizer) => organizer.id === requestedOrganizerId) ??
        profiles[0];
      setOrganizers(profiles);
      setForm((current) => ({
        ...current,
        organizer_id: current.organizer_id || selectedOrganizer?.id || "",
        organizer: current.organizer || selectedOrganizer?.name || "",
      }));
      setChecking(false);
    });
  }, [router]);

  const progress = useMemo(() => {
    const goal = parseMajorToMinor(form.goal || "0", form.currency);
    const raised = parseMajorToMinor(form.raised || "0", form.currency);
    return goal && goal > BigInt(0) && raised !== null
      ? Number((raised * BigInt(100) + goal / BigInt(2)) / goal) > 100
        ? 100
        : Number((raised * BigInt(100) + goal / BigInt(2)) / goal)
      : 0;
  }, [form.currency, form.goal, form.raised]);

  function handleChange(event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) {
    setNotice("");
    if (event.target.name === "currency") {
      setForm((current) => ({ ...current, currency: event.target.value, goal: "", raised: "" }));
      return;
    }
    if (event.target.name === "organizer_id") {
      const selectedOrganizer = organizers.find((organizer) => organizer.id === event.target.value);
      setForm({
        ...form,
        organizer_id: event.target.value,
        organizer: selectedOrganizer?.name || "",
      });
      return;
    }
    setForm({ ...form, [event.target.name]: event.target.value });
  }

  function addPhoto(url: string) {
    setNotice("");
    setPhotoUrls((current) => [...current, url].slice(0, MAX_FUNDRAISER_PHOTOS));
  }

  function removePhoto(index: number) {
    setNotice("");
    setPhotoUrls((current) => current.filter((_, i) => i !== index));
  }

  function saveDraft() {
    localStorage.setItem("fundraiser-draft", JSON.stringify({ form, visibility }));
    setNotice("Draft saved on this device.");
  }

  function nextStep() {
    setCurrentStep((step) => Math.min(step + 1, FUNDRAISER_STEPS.length - 1));
  }

  function previousStep() {
    setCurrentStep((step) => Math.max(step - 1, 0));
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setNotice("");

    const goalMinor = parseMajorToMinor(form.goal, form.currency);
    const raisedMinor = parseMajorToMinor(form.raised || "0", form.currency);
    if (
      goalMinor === null || goalMinor < MIN_DONATION_MINOR[form.currency as keyof typeof MIN_DONATION_MINOR] ||
      raisedMinor === null
    ) {
      setError(`Enter a valid goal of at least ${formatMinorToMajor(MIN_DONATION_MINOR[form.currency as keyof typeof MIN_DONATION_MINOR], form.currency)} ${form.currency}; use ${currencyExponent(form.currency) === 0 ? "whole amounts" : "up to two decimal places"}.`);
      setLoading(false);
      return;
    }
    const slug = generateSlug(form.title);
    const { data: { session } } = await supabase.auth.getSession();

    if (!session) {
      router.push("/login");
      return;
    }
    const { data: profile } = await supabase
      .from("profiles")
      .select("status")
      .eq("id", session.user.id)
      .maybeSingle();
    if (profile?.status === "suspended") {
      router.push("/login?suspended=1");
      return;
    }

    // organizer_id is always optional — "Personal fundraiser" (empty) is
    // a first-class, intentional choice in the picker below, not just a
    // fallback for users with none. Only validate that a non-empty
    // selection actually belongs to this account.
    const selectedOrganizer = form.organizer_id
      ? organizers.find((organizer) => organizer.id === form.organizer_id)
      : undefined;
    if (form.organizer_id && !selectedOrganizer) {
      setError("Choose an organizer profile that belongs to your account.");
      setLoading(false);
      return;
    }

    // Client-side echo of migration_64's RLS gate — only applies when an
    // organizer is actually attached. A personal fundraiser (no
    // organizer_id) was never gated by fundraising_approved at the RLS
    // layer, so there's nothing to check here for that case.
    if (selectedOrganizer && !selectedOrganizer.fundraising_approved) {
      setError(
        "This organizer isn't approved for fundraising yet. Contact support or wait for admin approval before launching a campaign."
      );
      setLoading(false);
      return;
    }

    if (!form.category) {
      setError("Please select a campaign category.");
      setLoading(false);
      return;
    }

    // For personal campaigns (no organizer_id), the creator IS the beneficiary;
    // auto-set type to self. For organization campaigns, validate the chosen beneficiary.
    const effectiveBeneficiaryDraft = form.organizer_id
      ? {
          ...beneficiary,
          name: beneficiary.type === "self" ? (selectedOrganizer?.name || userDisplayName) : beneficiary.name,
        }
      : {
          type: "self" as const,
          name: userDisplayName,
        };

    const beneficiaryResult = validateBeneficiary(effectiveBeneficiaryDraft);
    if (!beneficiaryResult.ok) {
      setError(beneficiaryResult.error);
      setLoading(false);
      return;
    }

    // Resolve the beneficiary to a row in `beneficiaries` before creating the
    // fundraiser, so the campaign links to a profile that can be invited to
    // claim an account. Reuses one of this organizer's existing beneficiaries
    // when it matches, otherwise creates a new one.
    let beneficiaryId: string | null = null;
    try {
      const res = await fetch("/api/beneficiary/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ beneficiary: beneficiaryResult.value }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save the beneficiary.");
      beneficiaryId = data.beneficiaryId;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the beneficiary.");
      setLoading(false);
      return;
    }

    let video_url = null;
    if (videoFile) {
      setUploadProgress("Uploading video...");
      if (videoFile.size > VIDEO_MAX_BYTES) {
        setError("Video exceeds the 50MB size limit.");
        setLoading(false);
        return;
      }
      // Magic-byte check on actual file content: accept="video/*" and the
      // filename extension are both client-supplied and spoofable on their own.
      const head = new Uint8Array(await videoFile.slice(0, VIDEO_MAGIC_HEAD_BYTES).arrayBuffer());
      const validation = validateVideoMagicBytes(head, videoFile.size);
      if (!validation.valid) {
        setError(validation.error ?? "Unsupported video format. Use MP4, WebM, Ogg, or QuickTime.");
        setLoading(false);
        return;
      }
      // Extension and stored content type come from detected bytes.
      const ext = videoMimeToExtension(validation.mimeType ?? "video/mp4");
      const fileName = `${slug}-${Date.now()}.${ext}`;

      const { error: uploadError } = await supabase.storage
        .from("videos")
        .upload(fileName, videoFile, { contentType: validation.mimeType ?? videoFile.type });

      if (uploadError) {
        setError("Video upload failed: " + uploadError.message);
        setLoading(false);
        return;
      }

      const { data: urlData } = supabase.storage.from("videos").getPublicUrl(fileName);
      video_url = urlData.publicUrl;
      setUploadProgress("");
    }

    const story = [form.short_description, form.story].filter(Boolean).join("\n\n");
    const { data: insertedFundraiser, error: insertError } = await supabase
      .from("fundraisers")
      .insert({
        title: form.title,
        slug,
        story,
        goal: formatMinorToMajor(goalMinor, form.currency),
        raised: formatMinorToMajor(raisedMinor, form.currency),
        currency: form.currency,
        organizer: form.organizer,
        organizer_id: form.organizer_id || null,
        beneficiary: beneficiaryResult.value,
        beneficiary_id: beneficiaryId,
        category: form.category,
        video_url,
        user_id: session.user.id,
      })
      .select("id, slug")
      .single();

    if (insertError || !insertedFundraiser) {
      setError(insertError?.message || "Could not create fundraiser.");
      setLoading(false);
      return;
    }

    // Photos are already uploaded (each ImageUploader instance uploads
    // immediately on confirm), so this is just recording them.
    const uploadedMedia = photoUrls.map((url, position) => ({ url, position }));

    if (uploadedMedia.length > 0) {
      const { error: mediaError } = await supabase.from("fundraiser_media").insert(
        uploadedMedia.map((item) => ({
          fundraiser_id: insertedFundraiser.id,
          url: item.url,
          type: "image",
          position: item.position,
        }))
      );

      if (mediaError) {
        setError("Fundraiser media insert failed: " + mediaError.message);
        setLoading(false);
        return;
      }

      const firstImageUrl = uploadedMedia[0].url;
      const { error: coverError } = await supabase
        .from("fundraisers")
        .update({ image_url: firstImageUrl, banner: firstImageUrl })
        .eq("id", insertedFundraiser.id);

      if (coverError) {
        setError("Cover image update failed: " + coverError.message);
        setLoading(false);
        return;
      }
    }

    localStorage.removeItem("fundraiser-draft");
    router.push(`/dashboard/fundraisers/${insertedFundraiser.id}/overview`);
  }

  if (checking) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-zinc-100">
        <p className="text-lg font-semibold text-zinc-400">Checking access...</p>
      </main>
    );
  }

  const tips = [
    "Choose a compelling campaign title.",
    "Set a realistic goal.",
    "Tell your story with clear impact.",
    "Add a powerful cover image.",
  ];

  const aside = (
    <>
      <CreatorPanel title="Fundraiser Tips">
        <div className="space-y-4">
          {tips.map((tip) => (
            <p key={tip} className="flex gap-3 text-sm font-semibold text-zinc-600">
              <span className="mt-1 h-2 w-2 rounded-full bg-brand-600" />
              {tip}
            </p>
          ))}
        </div>
      </CreatorPanel>

      <CreatorPanel title="Preview">
        <div className="overflow-hidden rounded-xl bg-zinc-100">
          {photoUrls[0] ? (
            <div
              className="h-32 bg-cover bg-center"
              style={{ backgroundImage: `url(${photoUrls[0]})` }}
            />
          ) : (
            <div className="flex h-32 items-center justify-center text-zinc-400">
              <i className="ti ti-photo text-4xl" aria-hidden="true" />
            </div>
          )}
        </div>
        <h3 className="mt-4 text-xl font-black">{form.title || "Fundraiser Title"}</h3>
        <p className="mt-1 text-sm font-medium text-zinc-500">by {form.organizer || "Organizer Name"}</p>
        <div className="mt-4">
          <p className="text-sm font-black">{money(form.raised, form.currency)} raised of {money(form.goal, form.currency)} goal</p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-200">
            <div className="h-full rounded-full bg-brand-600" style={{ width: `${progress}%` }} />
          </div>
          <p className="mt-2 text-xs font-bold text-zinc-500">{progress}% funded</p>
        </div>
      </CreatorPanel>

      <CreatorPanel title="Visibility">
        <fieldset className="space-y-4">
          {[
            ["public", "Public", "Anyone can discover and view"],
            ["private", "Private", "Only people with a link can view"],
          ].map(([value, label, detail]) => (
            <label key={value} className="flex cursor-pointer gap-3">
              <input
                checked={visibility === value}
                className="mt-1 accent-brand-700"
                name="visibility"
                onChange={() => setVisibility(value)}
                type="radio"
              />
              <span>
                <span className="block text-sm font-black">{label}</span>
                <span className="text-xs font-medium text-zinc-500">{detail}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </CreatorPanel>
    </>
  );

  const footer = (
    <div className="flex flex-col-reverse justify-between gap-3 sm:flex-row sm:items-center">
      <Link href="/dashboard" className="rounded-xl border border-zinc-200 px-4 py-2.5 text-center text-sm font-black text-zinc-700 hover:bg-zinc-50">
        Cancel
      </Link>
      <div className="flex gap-3">
        {currentStep > 0 && (
          <button onClick={previousStep} type="button" className="rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-black text-zinc-700 hover:bg-zinc-50">
            Back
          </button>
        )}
        {currentStep < FUNDRAISER_STEPS.length - 1 ? (
          <button onClick={nextStep} type="button" className="rounded-xl bg-brand-700 px-5 py-2.5 text-sm font-black text-white hover:bg-brand-800">
            Next: {FUNDRAISER_STEPS[currentStep + 1].label}
          </button>
        ) : (
          <button disabled={loading} form="create-fundraiser-form" type="submit" className="rounded-xl bg-brand-700 px-5 py-2.5 text-sm font-black text-white hover:bg-brand-800 disabled:bg-brand-300">
            {loading ? uploadProgress || "Launching..." : "Launch Fundraiser"}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <CreatorWorkspace
      active="Fundraisers"
      accent="green"
      title="Create Fundraiser"
      description="Set up your fundraiser and start making an impact."
      email={email}
      steps={FUNDRAISER_STEPS}
      currentStep={currentStep}
      onStepChange={setCurrentStep}
      onSaveDraft={saveDraft}
      aside={aside}
      footer={footer}
    >
      <form id="create-fundraiser-form" onSubmit={handleSubmit} className="space-y-5">
        {/* Scroll anchor for the step-change effect. Sits at the very top of
            the step content so a reset lands on the new step's heading. */}
        <div ref={formTopRef} aria-hidden className="scroll-mt-24" />
        {(error || notice) && (
          <div className={`rounded-2xl border px-5 py-4 text-sm font-bold ${error ? "border-red-200 bg-red-50 text-red-700" : "border-brand-200 bg-brand-50 text-brand-800"}`}>
            {error || notice}
          </div>
        )}

        {currentStep === 0 && (
          <>
            <CreatorPanel title="Basic Information">
              <div className="grid gap-5">
                <CreatorField label="Fundraiser Title">
                  <input name="title" value={form.title} onChange={handleChange} required type="text" placeholder="Support Education for Underprivileged Children" className={greenInputClass} />
                </CreatorField>

                {/* Optional organizational affiliation — only shown when
                    the user actually has an organizer to attach. With
                    none, this fundraiser is simply personal
                    (organizer_id stays null); nothing here forces
                    creating one. "Personal fundraiser" is always
                    selectable even when organizers exist, since
                    affiliation is opt-in, not the default state. */}
                {organizers.length > 0 && (
                  <CreatorField label="Organizer Profile (optional)">
                    <select name="organizer_id" value={form.organizer_id} onChange={handleChange} className={greenInputClass}>
                      <option value="">Personal fundraiser (no organizer)</option>
                      {organizers.map((organizer) => <option key={organizer.id} value={organizer.id}>{organizer.name}</option>)}
                    </select>
                    {organizers.find((organizer) => organizer.id === form.organizer_id)?.fundraising_approved === false && (
                      <p className="mt-1.5 text-xs font-semibold text-red-600">
                        This organizer isn&apos;t approved for fundraising yet — you won&apos;t be able to launch until it is.
                      </p>
                    )}
                  </CreatorField>
                )}

                <CreatorField label="Short Description" hint={`${form.short_description.length}/160`}>
                  <textarea name="short_description" value={form.short_description} onChange={handleChange} maxLength={160} rows={4} placeholder="A short summary of your fundraiser..." className={greenInputClass} />
                </CreatorField>
              </div>
            </CreatorPanel>

            {/* Beneficiary selection is only needed when fundraising on behalf of an organization.
                Personal fundraisers (no organizer_id) default to the creator as beneficiary. */}
            {Boolean(form.organizer_id) && (
              <CreatorPanel title="Who are you fundraising for?">
                <BeneficiarySelector
                  value={beneficiary}
                  onChange={setBeneficiary}
                  organizerName={form.organizer || userDisplayName}
                  inputClassName={greenInputClass}
                  onError={setError}
                />
              </CreatorPanel>
            )}

            <CreatorPanel title="Fundraiser Photos">
              <div className="grid gap-5">
                <CreatorField label={`Add photos (${photoUrls.length}/${MAX_FUNDRAISER_PHOTOS})`} hint="The first image becomes the fundraiser cover.">
                  <ImageUploader
                    bucket="fundraiser-media"
                    folder="fundraiser-photos"
                    onUploaded={addPhoto}
                    onError={setError}
                    disabled={photoUrls.length >= MAX_FUNDRAISER_PHOTOS}
                    label="Add a photo"
                  />
                </CreatorField>

                {photoUrls.length > 0 && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {photoUrls.map((url, index) => (
                      <div key={url} className="relative overflow-hidden rounded-xl border border-zinc-200 bg-zinc-100">
                        <img
                          src={url}
                          alt={`Fundraiser photo ${index + 1}`}
                          className="aspect-square w-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => removePhoto(index)}
                          className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-sm font-black text-white transition hover:bg-black"
                          aria-label={`Remove photo ${index + 1}`}
                        >
                          ×
                        </button>
                        {index === 0 && (
                          <span className="absolute bottom-2 left-2 rounded-full bg-brand-700 px-2 py-1 text-[10px] font-black uppercase text-white">
                            Cover
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <CreatorField label="Campaign Video" hint="Optional. MP4, MOV, or AVI uploads are supported by your storage bucket.">
                  <input type="file" accept="video/*" onChange={(event) => setVideoFile(event.target.files?.[0] || null)} className="w-full rounded-xl border border-dashed border-zinc-300 bg-zinc-50 px-4 py-5 text-sm font-semibold" />
                </CreatorField>
              </div>
            </CreatorPanel>
          </>
        )}

        {currentStep === 1 && (
          <CreatorPanel title="Goal & Story">
            <div className="grid gap-5">
              <CreatorField label="Campaign Currency" hint="Choose one currency for this fundraiser. It cannot change after a donation or processing job is created.">
                <select name="currency" value={form.currency} onChange={handleChange} className={greenInputClass}>
                  {SUPPORTED_CURRENCIES.map((code) => <option key={code} value={code}>{code}</option>)}
                </select>
              </CreatorField>
              <div className="grid gap-5 md:grid-cols-2">
                <CreatorField label="Fundraising Goal">
                  <input name="goal" value={form.goal} onChange={handleChange} required type="text" inputMode={currencyExponent(form.currency) === 0 ? "numeric" : "decimal"} min="1" step={currencyExponent(form.currency) === 0 ? "1" : "0.01"} placeholder={currencyExponent(form.currency) === 0 ? "20000" : "20000.00"} className={greenInputClass} />
                  <div className="mt-2 flex flex-wrap gap-2">
                    {getGoalPresets(form.currency).map((preset) => (
                      <button key={preset} type="button" onClick={() => setForm((current) => ({ ...current, goal: String(preset) }))} className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-bold text-zinc-700 hover:bg-zinc-50">
                        {money(String(preset), form.currency)}
                      </button>
                    ))}
                  </div>
                </CreatorField>
                <CreatorField label="Funds Raised So Far">
                  <input name="raised" value={form.raised} onChange={handleChange} type="text" inputMode={currencyExponent(form.currency) === 0 ? "numeric" : "decimal"} placeholder="0" className={greenInputClass} />
                </CreatorField>
              </div>
              {/* asGroup, not a <label>: the editor contains hidden
                  <input type="file"> elements for its image and video buttons,
                  and a label with no htmlFor implicitly targets its first
                  labelable descendant. Wrapped in a label, tapping the text
                  area to type activated that file input and opened the image
                  picker. */}
              <CreatorField label="Campaign Story" asGroup>
                <RichTextEditor
                  value={form.story}
                  onChange={(val) => setForm((c) => ({ ...c, story: val }))}
                  placeholder="Tell people why this cause matters, who it helps, and how funds will be used..."
                  accent="green"
                />
              </CreatorField>
            </div>
          </CreatorPanel>
        )}

        {currentStep === 2 && (
          <CreatorPanel title="Settings">
            <div className="grid gap-5">
              <CreatorField label="Campaign Category *">
                <SearchableSelect
                  options={CAMPAIGN_CATEGORIES}
                  value={form.category}
                  onChange={(val) => setForm((c) => ({ ...c, category: val }))}
                  placeholder="Select a category..."
                  accent="green"
                  error={!form.category ? "Category is required" : undefined}
                />
                {!form.category && (
                  <p className="mt-1.5 text-xs font-semibold text-red-600">Please select a category to continue.</p>
                )}
              </CreatorField>
              <CreatorField label="Tags" hint="Use commas to separate tags for internal organization.">
                <input name="tags" value={form.tags} onChange={handleChange} type="text" placeholder="school, community, scholarship" className={greenInputClass} />
              </CreatorField>
            </div>
          </CreatorPanel>
        )}

        {currentStep === 3 && (
          <CreatorPanel title="Review & Publish">
            {/* Organizer → Beneficiary → Fundraiser, so the relationship
                between who runs it and who it helps reads at a glance. */}
            <div className="mb-5 border-y border-zinc-200 py-4">
              <p className="text-xs font-black uppercase tracking-wide text-zinc-500">
                Organized by
              </p>
              <p className="mt-0.5 text-base font-black text-zinc-950">
                {form.organizer || userDisplayName || "Personal fundraiser"}
              </p>

              {Boolean(form.organizer_id) && (
                <>
                  <div className="my-2 h-4 w-px bg-zinc-300" aria-hidden />

                  <p className="text-xs font-black uppercase tracking-wide text-zinc-500">
                    Helping
                  </p>
                  <p className="mt-0.5 text-base font-black text-zinc-950">
                    {beneficiary.type === "self"
                      ? form.organizer || "Your Organization"
                      : beneficiary.name || "Not set"}
                  </p>
                  {beneficiary.type && (
                    <p className="mt-1 text-xs font-semibold text-zinc-500">
                      {beneficiaryTypeLabel(beneficiary.type)}
                      {beneficiary.relationship ? ` · ${beneficiary.relationship}` : ""}
                      {beneficiary.species ? ` · ${beneficiary.species}` : ""}
                    </p>
                  )}
                </>
              )}

              <div className="my-2 h-4 w-px bg-zinc-300" aria-hidden />

              <p className="text-xs font-black uppercase tracking-wide text-zinc-500">
                Fundraiser
              </p>
              <p className="mt-0.5 text-base font-black text-zinc-950">
                {form.title || "Not set"}
              </p>
            </div>

            <div className="grid gap-4">
              {[
                ["Category", form.category],
                ["Goal", money(form.goal, form.currency)],
                ["Raised", money(form.raised, form.currency)],
                ["Photos", String(photoUrls.length)],
                ["Visibility", visibility],
              ].map(([label, value]) => (
                <div key={label} className="flex flex-col justify-between gap-1 rounded-xl bg-zinc-50 px-4 py-3 ring-1 ring-zinc-200 sm:flex-row">
                  <p className="text-sm font-black text-zinc-500">{label}</p>
                  <p className="text-sm font-bold text-zinc-950">{value}</p>
                </div>
              ))}
            </div>
          </CreatorPanel>
        )}
      </form>
    </CreatorWorkspace>
  );
}
