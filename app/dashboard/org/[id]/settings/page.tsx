"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { ORGANIZER_PUBLIC_COLUMNS } from "@/lib/organizer-public-columns";
import { MIN_BANNER_WIDTH, MIN_BANNER_HEIGHT } from "@/lib/image-dimensions";
import { uploadImage, UploadImageError } from "@/lib/uploadImage";
import {
  IconGlobe as Globe,
  IconMail as Mail,
  IconAlertTriangle as AlertTriangle,
  IconCheck as Check,
  IconArrowRight as ArrowRight,
  IconShieldCheck as ShieldCheck,
  IconLoader2 as Loader2,
} from "@tabler/icons-react";
import { ImageUploader } from "@/components/shared/ImageUploader";
import { OperationalSettingsSection } from "@/components/dashboard/org/OperationalSettingsSection";

type OrgForm = {
  name: string;
  slug: string;
  bio: string;
  photo: string;
  banner: string;
  org_type: string;
  tax_id: string;
  nonprofit_registration_number: string;
  contact_email: string;
  website: string;
  facebook: string;
  twitter: string;
  instagram: string;
  linkedin: string;
  youtube: string;
  tiktok: string;
  visibility: "public" | "private";
};

const ORG_TYPES = [
  { value: "nonprofit", label: "Nonprofit" },
  { value: "business", label: "Business" },
  { value: "church", label: "Church" },
  { value: "school", label: "School" },
  { value: "creator", label: "Creator" },
  { value: "community", label: "Community" },
  { value: "government", label: "Government" },
  { value: "restaurant", label: "Restaurant" },
  { value: "sports_club", label: "Sports Club" },
  { value: "other", label: "Other" },
];

export default function OrgSettingsPage() {
  const params = useParams();
  const router = useRouter();
  // The URL param is always the immutable UUID
  const orgId = params?.id as string;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  // Track original slug for uniqueness check only
  const [originalSlug, setOriginalSlug] = useState("");

  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [bannerFile, setBannerFile] = useState<File | null>(null);
  const [bannerPreview, setBannerPreview] = useState<string | null>(null);

  const [form, setForm] = useState<OrgForm>({
    name: "",
    slug: "",
    bio: "",
    photo: "",
    banner: "",
    org_type: "other",
    tax_id: "",
    nonprofit_registration_number: "",
    contact_email: "",
    website: "",
    facebook: "",
    twitter: "",
    instagram: "",
    linkedin: "",
    youtube: "",
    tiktok: "",
    visibility: "public",
  });

  // Load organization details by UUID
  useEffect(() => {
    async function load() {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        router.push("/login");
        return;
      }

      // Fetch registration fields separately via server endpoint (bypasses REVOKE SELECT)
      const regRes = await fetch(`/api/dashboard/organizers/${orgId}/registration`);
      const regData = regRes.ok ? await regRes.json() : { tax_id: "", nonprofit_registration_number: "" };

      // Explicit columns: migration_53's column grants make select("*") on
      // organizers fail even for the row's owner — the grant applies to the
      // `authenticated` role, not per-row. This form never edits the revoked
      // columns (tax_id, nonprofit_registration_number).
      const { data: org, error: orgError } = await supabase
        .from("organizers")
        .select(ORGANIZER_PUBLIC_COLUMNS)
        .eq("id", orgId)
        .eq("user_id", session.user.id)
        .single();

      if (orgError || !org) {
        setError("Organization not found or you do not have permission to edit it.");
        setLoading(false);
        return;
      }

      setOriginalSlug(org.slug || "");
      setForm({
        name: org.name || "",
        slug: org.slug || "",
        bio: org.bio || "",
        photo: org.photo || "",
        banner: org.banner || "",
        org_type: org.org_type || "other",
        tax_id: regData.tax_id || "",
        nonprofit_registration_number: regData.nonprofit_registration_number || "",
        contact_email: org.contact_email || "",
        website: org.website || "",
        facebook: org.facebook || "",
        twitter: org.twitter || "",
        instagram: org.instagram || "",
        linkedin: org.linkedin || "",
        youtube: org.youtube || "",
        tiktok: org.tiktok || "",
        visibility: (org.visibility as "public" | "private") || "public",
      });
      setLoading(false);
    }
    if (orgId) load();
  }, [orgId, router]);

  function update(field: keyof OrgForm, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function handleCroppedPhoto(file: File, previewUrl: string) {
    setPhotoFile(file);
    setPhotoPreview(previewUrl);
  }

  function handleCroppedBanner(file: File, previewUrl: string) {
    setError("");
    setBannerFile(file);
    setBannerPreview(previewUrl);
  }

  async function uploadFile(file: File, bucket: string, prefix: string) {
    if (!orgId) throw new Error("Org ID is missing.");
    try {
      return await uploadImage(file, bucket, `${prefix}-${orgId}`);
    } catch (err) {
      throw new Error(err instanceof UploadImageError ? err.message : "Upload failed.");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!orgId) return;

    setSaving(true);
    setError("");
    setSuccess(false);

    // Validate Slug format (lowercase, numbers, dashes only)
    const slugFormat = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
    if (!slugFormat.test(form.slug)) {
      setError("Slug must contain only lowercase letters, numbers, and single hyphens (e.g. 'my-org-name').");
      setSaving(false);
      return;
    }

    try {
      // Check slug uniqueness if changed
      if (form.slug !== originalSlug) {
        const { data: existing } = await supabase
          .from("organizers")
          .select("id")
          .eq("slug", form.slug)
          .maybeSingle();

        if (existing) {
          setError("This URL slug is already taken by another organization.");
          setSaving(false);
          return;
        }
      }

      let photo = form.photo;
      let banner = form.banner;

      if (photoFile) {
        photo = await uploadFile(photoFile, "organizer-images", "photo");
      }
      if (bannerFile) {
        banner = await uploadFile(bannerFile, "organizer-banners", "banner");
      }

      const { error: updateError } = await supabase
        .from("organizers")
        .update({
          name: form.name,
          slug: form.slug,
          bio: form.bio,
          photo,
          banner,
          org_type: form.org_type,
          contact_email: form.contact_email,
          website: form.website,
          facebook: form.facebook,
          twitter: form.twitter,
          instagram: form.instagram,
          linkedin: form.linkedin,
          youtube: form.youtube,
          tiktok: form.tiktok,
          visibility: form.visibility,
        })
        .eq("id", orgId);

      if (updateError) throw new Error(updateError.message);

      // Save tax_id and nonprofit_registration_number via server endpoint
      const regPatchRes = await fetch(`/api/dashboard/organizers/${orgId}/registration`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tax_id: form.tax_id,
          nonprofit_registration_number: form.nonprofit_registration_number,
        }),
      });

      if (!regPatchRes.ok) {
        const regErrData = await regPatchRes.json().catch(() => ({}));
        throw new Error(regErrData.error || "Failed to update registration details.");
      }

      // Update tracked slug
      setOriginalSlug(form.slug);
      setSuccess(true);
      // Dashboard URL never changes — always /dashboard/org/[id]/settings
      setForm((prev) => ({ ...prev, photo, banner }));
      setPhotoFile(null);
      setBannerFile(null);
      setPhotoPreview(null);
      setBannerPreview(null);
    } catch (err: any) {
      setError(err?.message || "Could not update settings.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-orange-500" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <header className="flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">Organization Workspace</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">Settings</h1>
          <p className="text-sm text-muted-foreground">Manage profile information, logo, banner, type, and links.</p>
        </div>
        <a
          href={form.slug ? `/org/${form.slug}` : "#"}
          target="_blank"
          className="inline-flex min-h-[44px] items-center rounded-full border border-border bg-card px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-muted transition"
        >
          View Public Profile ↗
        </a>
      </header>

      {error && (
        <div className="rounded-[22px] border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {success && (
        <div className="rounded-[22px] border border-emerald-200 bg-emerald-50 p-4 text-sm font-semibold text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
          Settings updated successfully!
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">

        {/* 1. Identity & General */}
        <section className="space-y-4 border-t border-zinc-200 pt-6">
          <h2 className="text-lg font-black text-zinc-950">General Info</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">Organization Name *</span>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => update("name", e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">Organization Type *</span>
              <select
                required
                value={form.org_type}
                onChange={(e) => update("org_type", e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              >
                {ORG_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>
                    {type.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-zinc-600">Public URL Slug *</span>
            <div className="flex rounded-xl border border-zinc-200 bg-zinc-50 focus-within:border-orange-500 focus-within:bg-white overflow-hidden">
              <span className="flex items-center bg-zinc-100 px-3 text-xs font-bold text-zinc-500 border-r border-zinc-200">
                /org/
              </span>
              <input
                type="text"
                required
                value={form.slug}
                onChange={(e) => update("slug", e.target.value.toLowerCase().replace(/\s+/g, "-"))}
                className="w-full bg-transparent px-4 py-2.5 text-sm outline-none"
              />
            </div>
            {form.slug !== originalSlug && (
              <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-yellow-700 bg-yellow-50 border border-yellow-100 rounded-lg p-2">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                Changing your slug updates the public link immediately. Old /org/ links will redirect automatically.
                Your dashboard URL stays the same.
              </p>
            )}
          </label>

          <label className="block">
            <span className="mb-1.5 block text-xs font-bold text-zinc-600">About / Description</span>
            <textarea
              value={form.bio}
              onChange={(e) => update("bio", e.target.value)}
              rows={4}
              placeholder="Empowering communities, organizing fundraisers..."
              className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
            />
          </label>
        </section>

        {/* Tax & Registration */}
        <section className="space-y-4 border-t border-zinc-200 pt-6">
          <div>
            <h2 className="text-lg font-black text-zinc-950">Tax &amp; Registration Details</h2>
            <p className="text-xs text-zinc-500 font-medium mt-0.5">
              Optional identification details used when verifying your organization for fundraising.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">Tax ID / EIN</span>
              <input
                type="text"
                value={form.tax_id}
                onChange={(e) => update("tax_id", e.target.value)}
                placeholder="e.g. 12-3456789"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">Registration Number</span>
              <input
                type="text"
                value={form.nonprofit_registration_number}
                onChange={(e) => update("nonprofit_registration_number", e.target.value)}
                placeholder="e.g. 501(c)(3) or Charity Reg #"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              />
            </label>
          </div>
        </section>

        {/* 2. Contact & Links */}
        <section className="space-y-4 border-t border-zinc-200 pt-6">
          <h2 className="text-lg font-black text-zinc-950">Contact & Links</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">Contact Email *</span>
              <input
                type="email"
                required
                value={form.contact_email}
                onChange={(e) => update("contact_email", e.target.value)}
                placeholder="info@myorganization.org"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">Website URL</span>
              <input
                type="text"
                value={form.website}
                onChange={(e) => update("website", e.target.value)}
                placeholder="www.myorganization.org"
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              />
            </label>
          </div>
        </section>

        {/* 3. Media (Logo & Banner) */}
        <section className="space-y-5 border-t border-zinc-200 pt-6">
          <h2 className="text-lg font-black text-zinc-950">Media</h2>
          <div className="grid gap-6 md:grid-cols-2">

            {/* Logo upload */}
            <div className="space-y-3">
              <span className="block text-xs font-bold text-zinc-600">Organization Logo (Square)</span>
              <ImageUploader
                value={photoPreview || form.photo}
                aspect={1}
                label="Choose Photo"
                onCropped={handleCroppedPhoto}
              />
            </div>

            {/* Banner upload */}
            <div className="space-y-3">
              <span className="block text-xs font-bold text-zinc-600">Banner Image (Min 1200x300px)</span>
              <ImageUploader
                value={bannerPreview || form.banner}
                label="Choose Banner"
                minWidth={MIN_BANNER_WIDTH}
                minHeight={MIN_BANNER_HEIGHT}
                onCropped={handleCroppedBanner}
              />
            </div>

          </div>
        </section>

        {/* 4. Social Links */}
        <section className="space-y-4 border-t border-zinc-200 pt-6">
          <h2 className="text-lg font-black text-zinc-950">Social Accounts</h2>
          <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">Facebook URL</span>
              <input
                type="text"
                value={form.facebook}
                onChange={(e) => update("facebook", e.target.value)}
                placeholder="facebook.com/..."
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">Twitter/X URL</span>
              <input
                type="text"
                value={form.twitter}
                onChange={(e) => update("twitter", e.target.value)}
                placeholder="twitter.com/..."
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">Instagram URL</span>
              <input
                type="text"
                value={form.instagram}
                onChange={(e) => update("instagram", e.target.value)}
                placeholder="instagram.com/..."
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">LinkedIn URL</span>
              <input
                type="text"
                value={form.linkedin}
                onChange={(e) => update("linkedin", e.target.value)}
                placeholder="linkedin.com/company/..."
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">YouTube Channel URL</span>
              <input
                type="text"
                value={form.youtube}
                onChange={(e) => update("youtube", e.target.value)}
                placeholder="youtube.com/c/..."
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-zinc-600">TikTok URL</span>
              <input
                type="text"
                value={form.tiktok}
                onChange={(e) => update("tiktok", e.target.value)}
                placeholder="tiktok.com/@..."
                className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm outline-none focus:border-orange-500 focus:bg-white"
              />
            </label>
          </div>
        </section>

        {/* 5. Visibility — radio options keep their selected-state boundaries. */}
        <section className="border-t border-zinc-200 pt-6">
          <h2 className="text-lg font-black text-zinc-950">Visibility</h2>
          <p className="mt-1 text-xs font-medium text-zinc-500">
            Control the discoverability of your organization's profile.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {[
              {
                val: "public",
                title: "Public Profile",
                desc: "Everyone can search, view, and follow this organization.",
              },
              {
                val: "private",
                title: "Private Profile",
                desc: "Only members can access and view details.",
              },
            ].map((v) => (
              <label
                key={v.val}
                className={`flex cursor-pointer gap-3 rounded-[22px] border p-4 transition ${
                  form.visibility === v.val
                    ? "border-primary bg-primary/5"
                    : "border-border bg-card hover:bg-muted/40"
                }`}
              >
                <input
                  type="radio"
                  name="visibility"
                  checked={form.visibility === v.val}
                  onChange={() => update("visibility", v.val as "public" | "private")}
                  className="mt-1 accent-primary"
                />
                <div>
                  <span className="block text-sm font-semibold text-foreground">{v.title}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{v.desc}</span>
                </div>
              </label>
            ))}
          </div>
        </section>

        {orgId ? <OperationalSettingsSection organizerId={orgId} /> : null}

        <button
          type="submit"
          disabled={saving}
          className="flex w-full items-center justify-center gap-2 rounded-full bg-primary py-4 text-base font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition"
        >
          {saving && <Loader2 className="h-5 w-5 animate-spin" />}
          {saving ? "Saving Changes..." : "Save Settings"}
        </button>

      </form>
    </div>
  );
}
