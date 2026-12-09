"use client";
import { useState, useRef } from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select } from "@/components/ui/select";
import { createService, updateService } from "@/lib/actions/services";
import { useRouter } from "next/navigation";
import { IconPlus as Plus, IconX as X, IconChevronUp as ChevronUp, IconChevronDown as ChevronDown } from "@tabler/icons-react";
import { INCLUDES_MAX_ITEMS, INCLUDE_ITEM_MAX, SUMMARY_MAX } from "@/lib/validation/service-catalog";
import { MultiPhotoUploader, type MultiPhotoUploaderMessages } from "@/components/shared/MultiPhotoUploader";
import { pruneRentalPhotoDetails, type RentalPhotoDetails } from "@/lib/rental-photo-details.mjs";
import { getItemMediaErrorKey } from "@/lib/item-media-errors";

type CategoryOption = { id: string; title: string };

export function ServiceForm({
  organizerId,
  service,
  tenantId,
  categories = [],
  onSaved,
}: {
  organizerId: string;
  service?: any;
  tenantId: string;
  categories?: CategoryOption[];
  onSaved?: () => void;
}) {
  const router = useRouter();
  const t = useTranslations("Bookings");
  const mediaT = useTranslations("ItemMedia");
  const [title, setTitle] = useState(service?.title || "");
  const [slug, setSlug] = useState(service?.slug || "");
  const [slugEdited, setSlugEdited] = useState(Boolean(service));
  const [categoryId, setCategoryId] = useState(service?.category_id || "");
  const [summary, setSummary] = useState(service?.summary || "");
  const [description, setDescription] = useState(service?.description || "");
  const [includes, setIncludes] = useState<string[]>(Array.isArray(service?.includes) ? service.includes : []);
  const [price, setPrice] = useState(service?.price ?? "");
  const [duration, setDuration] = useState(service?.duration_minutes ?? "");
  const [bookingMode, setBookingMode] = useState(service?.booking_mode ?? "timed");
  const [photoUrls, setPhotoUrls] = useState<string[]>(() => {
    const rows = Array.isArray(service?.image_urls) ? service.image_urls : [];
    const legacy = [service?.image_url, ...rows, service?.hero_image_url];
    const urls: string[] = [];
    for (const value of legacy) {
      if (typeof value !== "string" || !value.trim()) continue;
      const url = value.trim();
      if (!urls.includes(url)) urls.push(url);
      if (urls.length === 8) break;
    }
    return urls;
  });
  const [photoDetails, setPhotoDetails] = useState<Record<string, RentalPhotoDetails>>(() =>
    pruneRentalPhotoDetails(service?.photo_details, Array.isArray(service?.image_urls) && service.image_urls.length
      ? [service?.image_url, ...service.image_urls, service?.hero_image_url].filter((url: unknown): url is string => typeof url === "string")
      : [service?.image_url, service?.hero_image_url].filter((url: unknown): url is string => typeof url === "string")),
  );
  const [locationLabel, setLocationLabel] = useState(service?.location_label || "");
  const [addressLine, setAddressLine] = useState(service?.address_line || "");
  const [city, setCity] = useState(service?.city || "");
  const [region, setRegion] = useState(service?.region || "");
  const [country, setCountry] = useState(service?.country || "");
  const [latitude, setLatitude] = useState(service?.latitude == null ? "" : String(service.latitude));
  const [longitude, setLongitude] = useState(service?.longitude == null ? "" : String(service.longitude));
  const [isActive, setIsActive] = useState(service?.is_active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);
  const photoMessages: MultiPhotoUploaderMessages = {
    label: mediaT("photos"),
    addPhotos: mediaT("addPhotos"),
    hint: mediaT("photoHint"),
    keyboardHint: mediaT("keyboardHint"),
    count: (count, max) => mediaT("count", { count, max }),
    cover: mediaT("cover"),
    photoAlt: (index) => mediaT("photoAltNumber", { index }),
    moveUp: (index) => mediaT("moveUp", { index }),
    moveDown: (index) => mediaT("moveDown", { index }),
    remove: (index) => mediaT("removePhoto", { index }),
    tooMany: mediaT("tooMany"),
    duplicate: mediaT("duplicate"),
    moved: (index) => mediaT("moved", { index }),
    removed: mediaT("removed"),
    details: { label: mediaT("detailsLabel"), description: mediaT("detailsDescription"), alt: mediaT("detailsAlt") },
    upload: {
      queued: mediaT("uploadQueued"), processing: mediaT("uploadProcessing"), uploading: mediaT("uploading"),
      complete: mediaT("uploadComplete"), retry: mediaT("retry"), remove: mediaT("removeUpload"),
      unsupportedType: mediaT("unsupportedType"), heicUnsupported: mediaT("heicUnsupported"),
      overflow: (count) => mediaT("uploadOverflow", { count }),
    },
  };

  function handleTitleChange(value: string) {
    setTitle(value);
    if (!slugEdited) {
      setSlug(value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120));
    }
  }

  function addInclude() {
    if (includes.length >= INCLUDES_MAX_ITEMS) return;
    setIncludes([...includes, ""]);
  }
  function updateInclude(idx: number, value: string) {
    const next = [...includes];
    next[idx] = value.slice(0, INCLUDE_ITEM_MAX);
    setIncludes(next);
  }
  function removeInclude(idx: number) {
    setIncludes(includes.filter((_, i) => i !== idx));
  }
  function moveInclude(idx: number, dir: -1 | 1) {
    const next = [...includes];
    const tmp = next[idx];
    next[idx] = next[idx + dir];
    next[idx + dir] = tmp;
    setIncludes(next);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const payload: any = {
        title,
        slug: slug || undefined,
        category_id: categoryId || null,
        summary: summary || null,
        description,
        includes: includes.filter((i) => i.trim()),
        price: price === "" || price === null || price === undefined ? null : Number(price),
        duration_minutes: duration ? Number(duration) : null,
        booking_mode: bookingMode,
        image_urls: photoUrls,
        photo_details: photoDetails,
        image_url: photoUrls[0] || null,
        hero_image_url: photoUrls[1] || null,
        location_label: locationLabel,
        address_line: addressLine,
        city,
        region,
        country,
        latitude: latitude === "" ? null : Number(latitude),
        longitude: longitude === "" ? null : Number(longitude),
        is_active: isActive,
      };
      const res = service ? await updateService(service.id, organizerId, payload) : await createService(organizerId, payload);
      if (!res.success) {
        const errorKey = getItemMediaErrorKey(res.error);
        setError(errorKey ? mediaT(errorKey) : res.error || t("genericError"));
        return;
      }
      router.push(`/dashboard/org/${organizerId}/services`);
      router.refresh();
      onSaved?.();
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 max-w-2xl">
      <div className="space-y-2">
        <Label htmlFor="title">Title *</Label>
        <Input id="title" value={title} onChange={(e) => handleTitleChange(e.target.value)} maxLength={120} required placeholder="Haircut" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="slug">Slug</Label>
        <Input id="slug" value={slug} onChange={(e) => { setSlugEdited(true); setSlug(e.target.value); }} maxLength={120} placeholder="haircut" />
        <p className="text-xs text-zinc-500">Used in the service's URL. Auto-filled from the title until you edit it.</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="category">Category</Label>
        <Select id="category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">None</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="summary">Summary</Label>
        <Input id="summary" value={summary} onChange={(e) => setSummary(e.target.value.slice(0, SUMMARY_MAX))} maxLength={SUMMARY_MAX} placeholder="One-line summary shown on service cards" />
        <p className="text-xs text-zinc-500 text-right">{summary.length}/{SUMMARY_MAX}</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="description">Description</Label>
        <Textarea id="description" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={3} placeholder="Professional haircut with styling" />
      </div>
      <div className="space-y-2">
        <Label>What's included</Label>
        <div className="space-y-2">
          {includes.map((item, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <Input value={item} onChange={(e) => updateInclude(idx, e.target.value)} maxLength={INCLUDE_ITEM_MAX} placeholder="e.g. Free consultation" />
              <Button type="button" variant="ghost" size="icon" disabled={idx === 0} onClick={() => moveInclude(idx, -1)}><ChevronUp className="h-4 w-4" /></Button>
              <Button type="button" variant="ghost" size="icon" disabled={idx === includes.length - 1} onClick={() => moveInclude(idx, 1)}><ChevronDown className="h-4 w-4" /></Button>
              <Button type="button" variant="ghost" size="icon" onClick={() => removeInclude(idx)}><X className="h-4 w-4 text-red-600" /></Button>
            </div>
          ))}
        </div>
        {includes.length < INCLUDES_MAX_ITEMS && (
          <Button type="button" variant="outline" size="sm" onClick={addInclude}>
            <Plus className="h-4 w-4 mr-2" />Add item
          </Button>
        )}
        <p className="text-xs text-zinc-500">Up to {INCLUDES_MAX_ITEMS} short bullets, {INCLUDE_ITEM_MAX} characters each.</p>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="price">Price</Label>
          <Input id="price" type="number" step="0.01" min={0} max={999999.99} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Optional" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="duration">Duration (min)</Label>
          <Input id="duration" type="number" min={5} max={1440} value={duration} onChange={(e) => setDuration(e.target.value)} placeholder="60" />
        </div>
      </div>
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Switch id="bookingMode" checked={bookingMode === "timed"} onCheckedChange={(checked) => setBookingMode(checked ? "timed" : "date_only")} />
          <Label htmlFor="bookingMode" className="cursor-pointer">
            {t("bookingModeTimed")}
          </Label>
        </div>
        <p className="text-xs text-zinc-500">{t("bookingModeTimedHint")}</p>
      </div>
      <MultiPhotoUploader
        value={photoUrls}
        onChange={setPhotoUrls}
        details={photoDetails}
        onDetailsChange={setPhotoDetails}
        bucket="cms-media"
        folder={`${tenantId}/services`}
        messages={photoMessages}
        disabled={saving}
      />
      <fieldset className="space-y-3 border-t border-border pt-4">
        <legend className="text-base font-semibold text-foreground">{mediaT("locationHeading")}</legend>
        <p className="text-sm leading-6 text-muted-foreground">{mediaT("locationHint")}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="service-location-label">{mediaT("locationLabel")}</Label><Input id="service-location-label" className="min-h-11" maxLength={120} value={locationLabel} onChange={(event) => setLocationLabel(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="service-address-line">{mediaT("addressLine")}</Label><Input id="service-address-line" className="min-h-11" maxLength={300} value={addressLine} onChange={(event) => setAddressLine(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="service-city">{mediaT("city")}</Label><Input id="service-city" className="min-h-11" maxLength={120} value={city} onChange={(event) => setCity(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="service-region">{mediaT("region")}</Label><Input id="service-region" className="min-h-11" maxLength={120} value={region} onChange={(event) => setRegion(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="service-country">{mediaT("country")}</Label><Input id="service-country" className="min-h-11 uppercase" maxLength={2} value={country} onChange={(event) => setCountry(event.target.value.toUpperCase())} /></div>
          <div className="space-y-1"><Label htmlFor="service-latitude">{mediaT("latitude")}</Label><Input id="service-latitude" className="min-h-11" type="number" step="0.000001" min={-90} max={90} value={latitude} onChange={(event) => setLatitude(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="service-longitude">{mediaT("longitude")}</Label><Input id="service-longitude" className="min-h-11" type="number" step="0.000001" min={-180} max={180} value={longitude} onChange={(event) => setLongitude(event.target.value)} /></div>
        </div>
      </fieldset>
      <div className="flex items-center gap-2">
        <Switch checked={isActive} onCheckedChange={setIsActive} id="active" />
        <Label htmlFor="active">Active</Label>
      </div>
      {error && <div className="text-sm text-red-600">{error}</div>}
      <Button type="submit" disabled={saving}>{saving ? "Saving..." : service ? "Update Service" : "Create Service"}</Button>
    </form>
  );
}
