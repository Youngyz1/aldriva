"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { updateBusiness } from "@/lib/actions/businesses";
import { MediaUploadField } from "@/components/dashboard/website/builder/inspectors/common/MediaUploadField";
import Image from "next/image";
import { ImageUploader, ImageUploaderMultiple } from "@/components/shared/ImageUploader";
import type { ImageUploaderMultipleMessages } from "@/components/shared/ImageUploader";
import { parseBusinessTagsInput } from "@/lib/business-profile-rules.mjs";
import { BUSINESS_PROFILE_DAYS, BUSINESS_SOCIAL_PLATFORMS, createBusinessHoursEditorState, isValidBusinessTimezone, parseBusinessGallery, parseBusinessSocialLinks, validateBusinessGallery, validateBusinessOpeningHours, validateBusinessSocialLinks } from "@/lib/business-profile-details.mjs";
import type { BusinessDayKey, BusinessHoursDay, BusinessSocialPlatform } from "@/lib/business-profile-details.mjs";
import { safeAbsoluteImageSrc } from "@/lib/image-host-rules.mjs";
import { INDUSTRIES, getCategoriesForIndustry, getBusinessTypesForCategory } from "@/lib/business-taxonomy";
import { getBusinessOfferings } from "@/lib/business-offerings";
import { getBuiltStorefrontFeaturesFromTemplates, storefrontFeatureForOffering } from "@/lib/storefront-features";
import { FLAGSHIP_TEMPLATES } from "@/lib/website-template-v2";
import { OfferingsFulfilmentWarning } from "@/components/dashboard/businesses/OfferingsFulfilmentWarning";

function getIanaTimeZoneOptions(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: "timeZone") => string[] };
  const supported = intl.supportedValuesOf?.("timeZone") ?? [];
  return [...new Set(["UTC", ...supported])].sort((left, right) => left.localeCompare(right));
}

type Business = {
  id: string;
  name: string;
  description: string;
  industry: string;
  category: string;
  business_type: string | null;
  logo: string | null;
  hero_image: string | null;
  hero_image_alt: string | null;
  tags: string[];
  opening_hours: unknown;
  timezone: string | null;
  gallery: unknown;
  social_links: unknown;
  website: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  listing_tier: string;
  seo_title: string | null;
  seo_description: string | null;
  offerings: string[] | null;
};

export default function EditBusinessFormClient({
  business,
  tenantId,
}: {
  business: Business;
  tenantId: string;
}) {
  const router = useRouter();
  const tOfferings = useTranslations("BusinessOfferings");
  const tProfile = useTranslations("BusinessProfile") as unknown as (key: string, values?: Record<string, string | number>) => string;
  const getOfferingLabel = tOfferings as unknown as (key: string) => string;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [tagError, setTagError] = useState("");
  const [hoursTouched, setHoursTouched] = useState(false);
  const [hoursError, setHoursError] = useState("");
  const [timezoneError, setTimezoneError] = useState("");
  const [galleryError, setGalleryError] = useState("");
  const [socialError, setSocialError] = useState("");
  const [galleryUploadBusy, setGalleryUploadBusy] = useState(false);
  const [timeZoneOptions] = useState(() => getIanaTimeZoneOptions());

  const [form, setForm] = useState({
    name: business.name,
    description: business.description,
    industry: business.industry,
    category: business.category,
    business_type: business.business_type || "",
    logo: business.logo || "",
    hero_image: business.hero_image || "",
    hero_image_alt: business.hero_image_alt || "",
    tagsText: (business.tags || []).join(", "),
    opening_hours: createBusinessHoursEditorState(business.opening_hours),
    timezone: business.timezone || "",
    gallery: parseBusinessGallery(business.gallery) ?? [],
    social_links: parseBusinessSocialLinks(business.social_links) ?? {},
    website: business.website || "",
    email: business.email || "",
    phone: business.phone || "",
    address: business.address || "",
    city: business.city || "",
    state: business.state || "",
    country: business.country || "",
    seo_title: business.seo_title || "",
    seo_description: business.seo_description || "",
    offerings: business.offerings || [],
  });
  const builtFeatures = getBuiltStorefrontFeaturesFromTemplates(FLAGSHIP_TEMPLATES);

  function updateBusinessHours(day: BusinessDayKey, schedule: BusinessHoursDay) {
    setHoursTouched(true);
    setHoursError("");
    setForm((current) => ({ ...current, opening_hours: { ...current.opening_hours, [day]: schedule } }));
  }

  function moveGalleryPhoto(index: number, offset: number) {
    const destination = index + offset;
    setForm((current) => {
      if (destination < 0 || destination >= current.gallery.length) return current;
      const gallery = [...current.gallery];
      [gallery[index], gallery[destination]] = [gallery[destination], gallery[index]];
      return { ...current, gallery };
    });
  }


  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setHoursError("");
    setTimezoneError("");
    setGalleryError("");
    setSocialError("");

    const parsedTags = parseBusinessTagsInput(form.tagsText);
    if (!parsedTags.valid) {
      setTagError(tProfile("tagErrors." + parsedTags.error));
      return;
    }
    setTagError("");

    const timezoneValue = form.timezone === "" ? null : form.timezone;
    if (!isValidBusinessTimezone(timezoneValue)) {
      setTimezoneError(tProfile("hours.timeZoneInvalid"));
      return;
    }
    const hoursResult = validateBusinessOpeningHours(form.opening_hours);
    if (hoursTouched && !hoursResult.valid) {
      setHoursError(tProfile(hoursResult.error === "overlap" ? "hours.overlap" : "hours.invalid"));
      return;
    }
    const galleryResult = validateBusinessGallery(form.gallery);
    if (!galleryResult.valid) {
      setGalleryError(tProfile(galleryResult.error === "too_many" ? "gallery.tooMany" : galleryResult.error === "invalid_alt" ? "gallery.invalidAlt" : "gallery.invalidUrl"));
      return;
    }
    const socialDraft = Object.fromEntries(
      Object.entries(form.social_links)
        .filter(([, url]) => typeof url === "string" && url.trim())
        .map(([platform, url]) => [platform, (url as string).trim()])
    ) as Partial<Record<BusinessSocialPlatform, string>>;
    const socialResult = validateBusinessSocialLinks(socialDraft);
    if (!socialResult.valid) {
      setSocialError(tProfile("social.invalid"));
      return;
    }

    setLoading(true);
    const res = await updateBusiness(business.id, {
      name: form.name,
      description: form.description,
      industry: form.industry,
      category: form.category,
      business_type: form.business_type || null,
      logo: form.logo || null,
      hero_image: form.hero_image || null,
      hero_image_alt: form.hero_image_alt.trim() || null,
      tags: parsedTags.tags,
      opening_hours: hoursTouched && hoursResult.valid ? hoursResult.hours : undefined,
      timezone: timezoneValue,
      gallery: galleryResult.gallery,
      social_links: socialResult.links,
      website: form.website || null,
      email: form.email || null,
      phone: form.phone || null,
      address: form.address || null,
      city: form.city || null,
      state: form.state || null,
      country: form.country || null,
      seo_title: form.seo_title || null,
      seo_description: form.seo_description || null,
      offerings: form.offerings,
    });

    setLoading(false);

    if (res.success) {
      const decision = (res as any).decision as string | undefined;
      const message = (res as any).message as string | undefined;
      if (decision === "re_screen_queued") {
        setSuccess(message || "Your listing is under review — usually within minutes.");
        setError("");
        setTimeout(() => {
          router.push("/dashboard/businesses");
          router.refresh();
        }, 1200);
        return;
      }
      if (decision === "re_screen_passed") {
        setSuccess("Changes saved and re-screen passed.");
      }
      router.push("/dashboard/businesses");
      router.refresh();
    } else if (res.error === "business_profile_timezone_invalid") {
      setTimezoneError(tProfile("hours.timeZoneDatabaseError"));
    } else if (res.error === "business_profile_hours_invalid") {
      setHoursError(tProfile("hours.databaseError"));
    } else if (res.error === "business_profile_gallery_invalid") {
      setGalleryError(tProfile("gallery.databaseError"));
    } else if (res.error === "business_profile_social_links_invalid") {
      setSocialError(tProfile("social.invalid"));
    } else {
      setError(res.error || "Failed to update business details");
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-zinc-150 pb-5">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-zinc-400 mb-1">
            <Link href="/dashboard/businesses" className="hover:text-orange-600">
              Businesses
            </Link>
            <span>/</span>
            <span className="text-zinc-600">Edit Business</span>
          </div>
          <h1 className="text-2xl font-black text-zinc-900">Edit "{business.name}"</h1>
        </div>
        <Link
          href="/dashboard/businesses"
          className="rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-bold text-zinc-700 hover:bg-zinc-50"
        >
          Cancel
        </Link>
      </div>

      {error && (
        <div role="alert" aria-live="assertive" className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm font-semibold text-red-800">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-sm font-semibold text-amber-800">
          {success}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Column 1: Basic Details */}
          <div className="space-y-4 border-t border-zinc-200 pt-6">
            <h2 className="text-lg font-bold text-slate-900 border-b border-slate-50 pb-2">Basic Information</h2>

            <div>
              <label className="block text-sm font-black text-zinc-600 mb-1">Business Name *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            <div>
              <label className="block text-sm font-black text-zinc-600 mb-1">Description *</label>
              <textarea
                required
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                rows={4}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            <div className="grid grid-cols-1 gap-4">
              <div>
                <label className="block text-sm font-black text-zinc-600 mb-1">Industry *</label>
                <select
                  required
                  value={form.industry}
                  onChange={(e) => {
                    const ind = e.target.value;
                    const cats = ind ? getCategoriesForIndustry(ind) : [];
                    const newCat = cats.includes(form.category) ? form.category : cats[0] || "";
                    const types = newCat ? getBusinessTypesForCategory(newCat) : [];
                    const newType = types.includes(form.business_type) ? form.business_type : types[0] || "";
                    const allowed = new Set(getBusinessOfferings(newType, newCat).map((offering) => offering.key));
                    setForm({ ...form, industry: ind, category: newCat, business_type: newType, offerings: form.offerings.filter((key) => allowed.has(key)) });
                  }}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20"
                >
                  <option value="">Select Industry</option>
                  {INDUSTRIES.map((ind) => (
                    <option key={ind} value={ind}>{ind}</option>
                  ))}
                  {form.industry && !(INDUSTRIES as readonly string[]).includes(form.industry) && (
                    <option value={form.industry}>{form.industry} (legacy)</option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-sm font-black text-zinc-600 mb-1">Category *</label>
                <select
                  required
                  value={form.category}
                  onChange={(e) => {
                    const cat = e.target.value;
                    const types = cat ? getBusinessTypesForCategory(cat) : [];
                    const newType = types.includes(form.business_type) ? form.business_type : types[0] || "";
                    const allowed = new Set(getBusinessOfferings(newType, cat).map((offering) => offering.key));
                    setForm({ ...form, category: cat, business_type: newType, offerings: form.offerings.filter((key) => allowed.has(key)) });
                  }}
                  disabled={!form.industry}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20 disabled:opacity-50"
                >
                  <option value="">Select Category</option>
                  {form.industry && getCategoriesForIndustry(form.industry).map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                  {form.category && form.industry && !getCategoriesForIndustry(form.industry).includes(form.category) && (
                    <option value={form.category}>{form.category} (legacy)</option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-sm font-black text-zinc-600 mb-1">Business Type *</label>
                <select
                  required
                  value={form.business_type}
                  onChange={(e) => {
                    const businessType = e.target.value;
                    const allowed = new Set(getBusinessOfferings(businessType, form.category).map((offering) => offering.key));
                    setForm({ ...form, business_type: businessType, offerings: form.offerings.filter((key) => allowed.has(key)) });
                  }}
                  disabled={!form.category}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20 disabled:opacity-50"
                >
                  <option value="">Select Business Type</option>
                  {form.category && getBusinessTypesForCategory(form.category).map((bt) => (
                    <option key={bt} value={bt}>{bt}</option>
                  ))}
                  {form.business_type && form.category && !(getBusinessTypesForCategory(form.category) as readonly string[]).includes(form.business_type) && (
                    <option value={form.business_type}>{form.business_type} (legacy)</option>
                  )}
                </select>
              </div>
            </div>

            <div>
              <MediaUploadField
                label="Logo"
                description="Upload an image"
                value={form.logo}
                tenantId={tenantId}
                folderSubpath="business-logos"
                cropShape="round"
                onChange={(url) => setForm((prev) => ({ ...prev, logo: url }))}
              />
            </div>
          </div>

          {/* Column 2: Contact & Location */}
          <div className="space-y-4 border-t border-zinc-200 pt-6">
            <h2 className="text-lg font-bold text-slate-900 border-b border-slate-50 pb-2">Contact & Location</h2>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-black text-zinc-600 mb-1">Email</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20"
                />
              </div>
              <div>
                <label className="block text-sm font-black text-zinc-600 mb-1">Phone</label>
                <input
                  type="text"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-black text-zinc-600 mb-1">Website URL</label>
              <input
                type="url"
                value={form.website}
                onChange={(e) => setForm({ ...form, website: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            <div>
              <label className="block text-sm font-black text-zinc-600 mb-1">Street Address</label>
              <input
                type="text"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-sm font-black text-zinc-600 mb-1">City</label>
                <input
                  type="text"
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold outline-none transition focus:border-orange-500 focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-sm font-black text-zinc-600 mb-1">State</label>
                <input
                  type="text"
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold outline-none transition focus:border-orange-500 focus:bg-white"
                />
              </div>
              <div>
                <label className="block text-sm font-black text-zinc-600 mb-1">Country</label>
                <input
                  type="text"
                  value={form.country}
                  onChange={(e) => setForm({ ...form, country: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-semibold outline-none transition focus:border-orange-500 focus:bg-white"
                />
              </div>
            </div>
          </div>
        </div>

        <section className="space-y-4 border-t border-zinc-200 pt-6" aria-labelledby="business-profile-hero-heading">
          <div>
            <h2 id="business-profile-hero-heading" className="text-lg font-bold text-slate-900">{tProfile("profileHeroTitle")}</h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">{tProfile("profileHeroHelp")}</p>
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold text-zinc-700">{tProfile("heroImage")}</p>
            <ImageUploader
              bucket="cms-media"
              folder={tenantId + "/business-profile/hero"}
              value={form.hero_image}
              aspect="free"
              maxLongEdge={1600}
              outputType="auto"
              label={tProfile("heroImage")}
              hint={tProfile("heroImageHint")}
              confirmLabel={tProfile("useImage")}
              removeLabel={tProfile("removeImage")}
              unsupportedFileMessage={tProfile("unsupportedFileType")}
              preparingLabel={tProfile("preparingImage")}
              uploadingLabel={tProfile("uploadingImage")}
              onUploaded={(url) => setForm((prev) => ({ ...prev, hero_image: url }))}
              onRemove={() => setForm((prev) => ({ ...prev, hero_image: "" }))}
            />
          </div>
          <div>
            <label htmlFor="business-hero-alt" className="mb-1 block text-sm font-semibold text-zinc-700">{tProfile("heroAlt")}</label>
            <input
              id="business-hero-alt"
              type="text"
              value={form.hero_image_alt}
              onChange={(event) => setForm((prev) => ({ ...prev, hero_image_alt: event.target.value }))}
              aria-describedby="business-hero-alt-help"
              className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
            />
            <p id="business-hero-alt-help" className="mt-1 text-sm leading-5 text-zinc-600">{tProfile("heroAltHelp")}</p>
          </div>
          <div>
            <label htmlFor="business-profile-tags" className="mb-1 block text-sm font-semibold text-zinc-700">{tProfile("tags")}</label>
            <textarea
              id="business-profile-tags"
              value={form.tagsText}
              onChange={(event) => {
                setForm((prev) => ({ ...prev, tagsText: event.target.value }));
                setTagError("");
              }}
              rows={3}
              maxLength={300}
              aria-invalid={Boolean(tagError)}
              aria-describedby={tagError ? "business-profile-tags-help business-profile-tags-error" : "business-profile-tags-help"}
              className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
            />
            <div className="mt-1 flex flex-wrap justify-between gap-2 text-sm text-zinc-600">
              <p id="business-profile-tags-help">{tProfile("tagsHelp")}</p>
              <p>{tProfile("tagCount", { count: form.tagsText.split(",").map((tag) => tag.trim()).filter(Boolean).length })}</p>
            </div>
            {tagError && <p id="business-profile-tags-error" role="alert" className="mt-2 text-sm font-semibold text-red-700">{tagError}</p>}
          </div>
        </section>

        <section className="space-y-5 border-t border-zinc-200 pt-6" aria-labelledby="business-hours-editor-heading">
          <div>
            <h2 id="business-hours-editor-heading" className="text-lg font-bold text-slate-900">{tProfile("hours.title")}</h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">{tProfile("hours.help")}</p>
          </div>
          <div>
            <label htmlFor="business-timezone" className="mb-1 block text-sm font-semibold text-zinc-700">{tProfile("hours.timeZone")}</label>
            <input
              id="business-timezone"
              type="text"
              list="business-timezone-options"
              value={form.timezone}
              onChange={(event) => {
                setForm((current) => ({ ...current, timezone: event.target.value }));
                setTimezoneError("");
              }}
              placeholder={tProfile("hours.timeZonePlaceholder")}
              autoComplete="off"
              aria-invalid={Boolean(timezoneError)}
              aria-describedby={timezoneError ? "business-timezone-help business-timezone-error" : "business-timezone-help"}
              className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
            />
            <datalist id="business-timezone-options">
              {timeZoneOptions.map((timeZone) => <option key={timeZone} value={timeZone} />)}
            </datalist>
            <p id="business-timezone-help" className="mt-1 text-sm leading-5 text-zinc-600">{tProfile("hours.timeZoneHelp")}</p>
            {timezoneError && <p id="business-timezone-error" role="alert" className="mt-2 text-sm font-semibold text-red-700">{timezoneError}</p>}
          </div>
          <div className="divide-y divide-zinc-200">
            {BUSINESS_PROFILE_DAYS.map((day) => {
              const schedule = form.opening_hours[day];
              const closed = !schedule || "closed" in schedule;
              const ranges = schedule && "ranges" in schedule ? schedule.ranges : [];
              const open24 = ranges.length === 1 && ranges[0].open === "00:00" && ranges[0].close === "23:59";
              return (
                <fieldset key={day} className="space-y-3 py-4" aria-describedby={hoursError ? "business-hours-error" : undefined}>
                  <legend className="mb-2 text-base font-bold text-zinc-900">{tProfile("hours.days." + day)}</legend>
                  <div className="flex flex-wrap gap-x-6 gap-y-2">
                    <label className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-zinc-800">
                      <input
                        type="checkbox"
                        checked={closed}
                        onChange={(event) => updateBusinessHours(day, event.target.checked ? { closed: true } : { ranges: [{ open: "09:00", close: "17:00" }] })}
                        className="h-4 w-4 accent-orange-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
                      />
                      {tProfile("hours.closed")}
                    </label>
                    {!closed && (
                      <label className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-zinc-800">
                        <input
                          type="checkbox"
                          checked={open24}
                          onChange={(event) => updateBusinessHours(day, event.target.checked ? { ranges: [{ open: "00:00", close: "23:59" }] } : { ranges: [{ open: "09:00", close: "17:00" }] })}
                          className="h-4 w-4 accent-orange-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
                        />
                        <span>{tProfile("hours.open24")} <span className="block text-xs font-medium text-zinc-600">{tProfile("hours.open24Help")}</span></span>
                      </label>
                    )}
                  </div>
                  {!closed && !open24 && (
                    <div className="space-y-3 pl-1 sm:pl-4">
                      {ranges.map((range, index) => (
                        <div key={day + "-" + index} className="flex flex-wrap items-end gap-3">
                          <div className="min-w-[8rem] flex-1">
                            <label htmlFor={"business-hours-open-" + day + "-" + index} className="mb-1 block text-sm font-medium text-zinc-700">{tProfile("hours.openTime")}</label>
                            <input
                              id={"business-hours-open-" + day + "-" + index}
                              type="time"
                              value={range.open}
                              onChange={(event) => {
                                const next = [...ranges];
                                next[index] = { ...range, open: event.target.value };
                                updateBusinessHours(day, { ranges: next });
                              }}
                              aria-invalid={Boolean(hoursError)}
                              className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 text-base text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
                            />
                          </div>
                          <div className="min-w-[8rem] flex-1">
                            <label htmlFor={"business-hours-close-" + day + "-" + index} className="mb-1 block text-sm font-medium text-zinc-700">{tProfile("hours.closeTime")}</label>
                            <input
                              id={"business-hours-close-" + day + "-" + index}
                              type="time"
                              value={range.close}
                              onChange={(event) => {
                                const next = [...ranges];
                                next[index] = { ...range, close: event.target.value };
                                updateBusinessHours(day, { ranges: next });
                              }}
                              aria-invalid={Boolean(hoursError)}
                              className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 text-base text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
                            />
                          </div>
                          {ranges.length > 1 && (
                            <button
                              type="button"
                              onClick={() => updateBusinessHours(day, { ranges: ranges.filter((_, rangeIndex) => rangeIndex !== index) })}
                              className="min-h-11 rounded-xl border border-zinc-300 px-3 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
                            >
                              {tProfile("hours.removeRange")}
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        onClick={() => updateBusinessHours(day, { ranges: [...ranges, { open: "", close: "" }] })}
                        className="min-h-11 rounded-xl px-2 text-sm font-semibold text-orange-800 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
                      >
                        {tProfile("hours.addRange")}
                      </button>
                    </div>
                  )}
                </fieldset>
              );
            })}
          </div>
          {hoursError && <p id="business-hours-error" role="alert" className="text-sm font-semibold text-red-700">{hoursError}</p>}
        </section>

        <section className="space-y-4 border-t border-zinc-200 pt-6" aria-labelledby="business-gallery-editor-heading">
          <div>
            <h2 id="business-gallery-editor-heading" className="text-lg font-bold text-slate-900">{tProfile("gallery.title")}</h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">{tProfile("gallery.help")}</p>
            <p className="mt-1 text-sm text-zinc-600">{tProfile("gallery.limit", { count: form.gallery.length })}</p>
          </div>
          <ImageUploaderMultiple
            bucket="cms-media"
            folder={tenantId + "/business-profile/gallery"}
            maxFiles={Math.max(0, 12 - form.gallery.length)}
            maxLongEdge={1600}
            label={tProfile("gallery.uploadLabel")}
            hint={tProfile("gallery.uploadHint")}
            disabled={form.gallery.length >= 12}
            onBusyChange={setGalleryUploadBusy}
            messages={{
              queued: tProfile("gallery.uploader.queued"),
              processing: tProfile("gallery.uploader.processing"),
              uploading: tProfile("gallery.uploader.uploading"),
              complete: tProfile("gallery.uploader.complete"),
              retry: tProfile("gallery.uploader.retry"),
              remove: tProfile("gallery.uploader.remove"),
              unsupportedType: tProfile("gallery.uploader.unsupportedType"),
              heicUnsupported: tProfile("gallery.uploader.heicUnsupported"),
              overflow: (count) => tProfile("gallery.uploader.overflow", { count }),
            } satisfies ImageUploaderMultipleMessages}
            onUploaded={(url) => {
              const safeUrl = safeAbsoluteImageSrc(url);
              if (!safeUrl) {
                setGalleryError(tProfile("gallery.invalidUrl"));
                return;
              }
              setForm((current) => current.gallery.length >= 12 ? current : { ...current, gallery: [...current.gallery, { url: safeUrl, alt: "" }] });
              setGalleryError("");
            }}
          />
          {galleryUploadBusy && <p role="status" className="text-sm font-medium text-zinc-700">{tProfile("gallery.uploader.uploading")}</p>}
          <p className="text-sm leading-5 text-zinc-600">{tProfile("gallery.removedStorageNote")}</p>
          {form.gallery.length > 0 && (
            <ol className="divide-y divide-zinc-200">
              {form.gallery.map((photo, index) => {
                const safeUrl = safeAbsoluteImageSrc(photo.url);
                return (
                  <li key={photo.url + ":" + index} className="grid gap-3 py-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
                    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-zinc-100">
                      {safeUrl ? <Image src={safeUrl} alt={photo.alt} fill unoptimized sizes="160px" className="object-cover" /> : <span className="flex h-full items-center justify-center px-3 text-sm text-zinc-600">{tProfile("gallery.invalidUrl")}</span>}
                    </div>
                    <div className="min-w-0 space-y-2">
                      <label htmlFor={"business-gallery-alt-" + index} className="block text-sm font-semibold text-zinc-700">{tProfile("gallery.altLabel", { number: index + 1 })}</label>
                      <input
                        id={"business-gallery-alt-" + index}
                        type="text"
                        value={photo.alt}
                        maxLength={300}
                        onChange={(event) => setForm((current) => ({
                          ...current,
                          gallery: current.gallery.map((item, itemIndex) => itemIndex === index ? { ...item, alt: event.target.value } : item),
                        }))}
                        aria-invalid={Boolean(galleryError)}
                        aria-describedby={galleryError ? "business-gallery-alt-help-" + index + " business-gallery-error" : "business-gallery-alt-help-" + index}
                        className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
                      />
                      <p id={"business-gallery-alt-help-" + index} className="text-sm text-zinc-600">{tProfile("gallery.altHelp")}</p>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" disabled={index === 0} onClick={() => moveGalleryPhoto(index, -1)} className="min-h-11 rounded-xl border border-zinc-300 px-3 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600 disabled:opacity-50">{tProfile("gallery.moveUp", { number: index + 1 })}</button>
                        <button type="button" disabled={index === form.gallery.length - 1} onClick={() => moveGalleryPhoto(index, 1)} className="min-h-11 rounded-xl border border-zinc-300 px-3 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600 disabled:opacity-50">{tProfile("gallery.moveDown", { number: index + 1 })}</button>
                        <button type="button" onClick={() => setForm((current) => ({ ...current, gallery: current.gallery.filter((_, itemIndex) => itemIndex !== index) }))} className="min-h-11 rounded-xl px-3 text-sm font-semibold text-red-700 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600">{tProfile("gallery.remove", { number: index + 1 })}</button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {galleryError && <p id="business-gallery-error" role="alert" className="text-sm font-semibold text-red-700">{galleryError}</p>}
        </section>

        <section className="space-y-4 border-t border-zinc-200 pt-6" aria-labelledby="business-social-editor-heading">
          <div>
            <h2 id="business-social-editor-heading" className="text-lg font-bold text-slate-900">{tProfile("social.title")}</h2>
            <p className="mt-1 text-sm leading-6 text-slate-600">{tProfile("social.help")}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {BUSINESS_SOCIAL_PLATFORMS.map((platform) => {
              const id = "business-social-" + platform;
              return (
                <div key={platform}>
                  <label htmlFor={id} className="mb-1 block text-sm font-semibold text-zinc-700">{tProfile("social.platforms." + platform)}</label>
                  <input
                    id={id}
                    type="text"
                    inputMode="url"
                    autoComplete="url"
                    value={form.social_links[platform] || ""}
                    onChange={(event) => {
                      setForm((current) => ({ ...current, social_links: { ...current.social_links, [platform]: event.target.value } }));
                      setSocialError("");
                    }}
                    aria-invalid={Boolean(socialError)}
                    aria-describedby={socialError ? "business-social-help business-social-error" : "business-social-help"}
                    className="min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-600"
                  />
                </div>
              );
            })}
          </div>
          <p id="business-social-help" className="text-sm text-zinc-600">{tProfile("social.help")}</p>
          {socialError && <p id="business-social-error" role="alert" className="text-sm font-semibold text-red-700">{socialError}</p>}
        </section>

        <section className="space-y-4 border-t border-zinc-200 pt-6" aria-labelledby="business-offerings-heading">
          <div>
            <h2 id="business-offerings-heading" className="text-lg font-bold text-slate-900">{tOfferings("title")}</h2>
            <p className="mt-1 text-sm text-slate-500">{tOfferings("help")}</p>
          </div>
          <OfferingsFulfilmentWarning offerings={form.offerings} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {getBusinessOfferings(form.business_type, form.category).map((offering) => {
              const feature = storefrontFeatureForOffering(offering.key);
              const comingSoon = offering.kind === "feature" && (!feature || !builtFeatures[feature]);
              return (
                <label key={offering.key} className="flex min-w-0 items-start gap-3 rounded-xl border border-slate-200 bg-white p-3">
                  <input
                    type="checkbox"
                    checked={form.offerings.includes(offering.key)}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setForm((current) => ({
                        ...current,
                        offerings: checked
                          ? [...current.offerings, offering.key]
                          : current.offerings.filter((key) => key !== offering.key),
                      }));
                    }}
                    className="mt-1 h-4 w-4 shrink-0 accent-orange-600"
                  />
                  <span className="min-w-0 text-sm font-semibold text-slate-800">
                    {getOfferingLabel(`labels.${offering.labelKey}`)}
                    {comingSoon && <span className="mt-1 block text-xs font-medium text-slate-500">{tOfferings("comingSoon")}</span>}
                  </span>
                </label>
              );
            })}
          </div>
        </section>

        {/* SEO */}
        <div className="space-y-4 border-t border-zinc-200 pt-6">
          <h2 className="text-lg font-bold text-slate-900 border-b border-slate-50 pb-2">SEO Configurations</h2>

          <div>
            <label className="block text-sm font-black text-zinc-600 mb-1">SEO Title</label>
            <input
              type="text"
              value={form.seo_title}
              onChange={(e) => setForm({ ...form, seo_title: e.target.value })}
              maxLength={70}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-sm font-black text-zinc-600 mb-1">SEO Meta Description</label>
            <textarea
              value={form.seo_description}
              onChange={(e) => setForm({ ...form, seo_description: e.target.value })}
              rows={2}
              maxLength={180}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white"
            />
          </div>
        </div>

        {/* Submit */}
        <div className="flex justify-end gap-3 pb-8">
          <Link
            href="/dashboard/businesses"
            className="rounded-xl border border-zinc-200 bg-white px-5 py-2.5 text-sm font-bold text-zinc-700 hover:bg-zinc-50 transition"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={loading || galleryUploadBusy}
            className="rounded-xl bg-orange-600 px-6 py-2.5 text-sm font-black text-white hover:bg-orange-700 disabled:opacity-50 transition"
          >
            {loading ? "Saving Changes..." : "Save Changes"}
          </button>
        </div>
      </form>
    </div>
  );
}
