"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { updateProduct } from "@/lib/actions/products";
import { isDigitalProductType } from "@/lib/digital-products";
import DigitalProductFields, {
  type DigitalFormState,
} from "@/components/products/DigitalProductFields";
import AssetManager from "@/components/products/AssetManager";
import { MultiPhotoUploader, type MultiPhotoUploaderMessages } from "@/components/shared/MultiPhotoUploader";
import type { RentalPhotoDetails } from "@/lib/rental-photo-details.mjs";
import { pruneRentalPhotoDetails } from "@/lib/rental-photo-details.mjs";
import { getItemMediaErrorKey } from "@/lib/item-media-errors";

type Product = {
  id: string;
  name: string;
  description: string;
  images: string[];
  photo_details?: Record<string, RentalPhotoDetails> | null;
  price_type: "one_time" | "subscription";
  stripe_price_id: string | null;
  stock_quantity: number | null;
  status: "active" | "out_of_stock" | "archived";
  business_id: string | null;
  seo_title: string | null;
  seo_description: string | null;
  subtitle: string | null;
  product_type: string | null;
  category: string | null;
  tags: string[] | null;
  cover_image_url: string | null;
  license: string | null;
  version: string | null;
  update_policy: string | null;
  preview_images: string[] | null;
};

export default function EditProductFormClient({
  product,
  ownedBusinesses,
  existingCategories = [],
}: {
  product: Product;
  ownedBusinesses: { id: string; name: string }[];
  existingCategories?: string[];
}) {
  const router = useRouter();
  const mediaT = useTranslations("ItemMedia");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [form, setForm] = useState({
    name: product.name,
    description: product.description,
    images: product.images || [],
    price_type: product.price_type,
    stripe_price_id: product.stripe_price_id || "",
    stock_quantity: product.stock_quantity === null ? "" : String(product.stock_quantity),
    status: product.status,
    business_id: product.business_id || "",
    seo_title: product.seo_title || "",
    seo_description: product.seo_description || "",
  });
  const [photoDetails, setPhotoDetails] = useState<Record<string, RentalPhotoDetails>>(() =>
    pruneRentalPhotoDetails(product.photo_details, product.images || []),
  );
  const [digital, setDigital] = useState<DigitalFormState>({
    product_type: product.product_type || "other",
    subtitle: product.subtitle || "",
    category: product.category || "",
    tags: (product.tags || []).join(", "),
    cover_image_url: product.cover_image_url || "",
    license: product.license || "personal",
    version: product.version || "1.0",
    update_policy: product.update_policy || "",
    preview_images: product.preview_images || [],
  });

  const isDigital = isDigitalProductType(digital.product_type);

  const photoMessages: MultiPhotoUploaderMessages = {
    label: mediaT("photos"), addPhotos: mediaT("addPhotos"), hint: mediaT("photoHint"), keyboardHint: mediaT("keyboardHint"),
    count: (count, max) => mediaT("count", { count, max }), cover: mediaT("cover"),
    photoAlt: (index) => mediaT("photoAltNumber", { index }), moveUp: (index) => mediaT("moveUp", { index }),
    moveDown: (index) => mediaT("moveDown", { index }), remove: (index) => mediaT("removePhoto", { index }),
    tooMany: mediaT("tooMany"), duplicate: mediaT("duplicate"), moved: (index) => mediaT("moved", { index }),
    removed: mediaT("removed"), details: { label: mediaT("detailsLabel"), description: mediaT("detailsDescription"), alt: mediaT("detailsAlt") },
    upload: {
      queued: mediaT("uploadQueued"), processing: mediaT("uploadProcessing"), uploading: mediaT("uploading"),
      complete: mediaT("uploadComplete"), retry: mediaT("retry"), remove: mediaT("removeUpload"),
      unsupportedType: mediaT("unsupportedType"), heicUnsupported: mediaT("heicUnsupported"),
      overflow: (count) => mediaT("uploadOverflow", { count }),
    },
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");

    const res = await updateProduct(product.id, {
      name: form.name,
      description: form.description,
      images: form.images,
      photo_details: photoDetails,
      price_type: form.price_type,
      stripe_price_id: form.stripe_price_id || null,
      stock_quantity: isDigital ? null : form.stock_quantity === "" ? null : Number(form.stock_quantity),
      status: form.status,
      business_id: form.business_id || null,
      seo_title: form.seo_title || null,
      seo_description: form.seo_description || null,
      subtitle: digital.subtitle || null,
      product_type: digital.product_type,
      category: digital.category || null,
      tags: digital.tags,
      cover_image_url: digital.cover_image_url || null,
      license: digital.license,
      version: digital.version || "1.0",
      update_policy: digital.update_policy || null,
      preview_images: digital.preview_images,
    });

    setLoading(false);

    if (res.success) {
      router.push("/dashboard/products");
      router.refresh();
    } else {
      const errorKey = getItemMediaErrorKey(res.error);
      setError(errorKey ? mediaT(errorKey) : res.error || "Failed to update product");
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-zinc-150 pb-5">
        <div>
          <div className="flex items-center gap-2 text-sm font-bold text-zinc-400 mb-1">
            <Link href="/dashboard/products" className="hover:text-orange-600">
              Products
            </Link>
            <span>/</span>
            <span className="text-zinc-600">Edit Product</span>
          </div>
          <h1 className="text-2xl font-black text-zinc-900">Edit &quot;{product.name}&quot;</h1>
        </div>
        <Link
          href="/dashboard/products"
          className="rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-bold text-zinc-700 hover:bg-zinc-50"
        >
          Cancel
        </Link>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm font-semibold text-red-800">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Column 1: Basic Details */}
          <div className="space-y-4 border-t border-zinc-200 pt-6">
            <h2 className="text-lg font-bold text-slate-900 border-b border-slate-50 pb-2">Basic Information</h2>

            <div>
              <label className="block text-sm font-black text-zinc-600 mb-1">Product Name *</label>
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

            <MultiPhotoUploader
              value={form.images}
              onChange={(images) => setForm((prev) => ({ ...prev, images }))}
              details={photoDetails}
              onDetailsChange={setPhotoDetails}
              bucket="fundraiser-media"
              folder="product-images"
              messages={photoMessages}
              disabled={loading}
            />
          </div>

          {/* Column 2: Pricing & Inventory */}
          <div className="space-y-4 border-t border-zinc-200 pt-6">
            <h2 className="text-lg font-bold text-slate-900 border-b border-slate-50 pb-2">Pricing &amp; Inventory</h2>

            <div>
              <label className="block text-sm font-black text-zinc-600 mb-1">Price Type *</label>
              <div className="grid grid-cols-2 gap-3">
                <label
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 p-3 text-center transition ${
                    form.price_type === "one_time" ? "border-orange-500 bg-orange-50/20" : "border-slate-100 hover:border-slate-200"
                  }`}
                >
                  <input
                    type="radio"
                    name="price_type"
                    value="one_time"
                    checked={form.price_type === "one_time"}
                    onChange={() => setForm({ ...form, price_type: "one_time" })}
                    className="sr-only"
                  />
                  <span className="text-sm font-bold text-slate-900">One-time</span>
                </label>
                <label
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 p-3 text-center transition ${
                    form.price_type === "subscription" ? "border-orange-500 bg-orange-50/20" : "border-slate-100 hover:border-slate-200"
                  }`}
                >
                  <input
                    type="radio"
                    name="price_type"
                    value="subscription"
                    checked={form.price_type === "subscription"}
                    onChange={() => setForm({ ...form, price_type: "subscription" })}
                    className="sr-only"
                  />
                  <span className="text-sm font-bold text-slate-900">Subscription</span>
                </label>
              </div>
            </div>

            <div>
              <label className="block text-sm font-black text-zinc-600 mb-1">Stripe Price ID</label>
              <input
                type="text"
                value={form.stripe_price_id}
                onChange={(e) => setForm({ ...form, stripe_price_id: e.target.value })}
                placeholder="price_..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20"
              />
            </div>

            <div>
              <label className="block text-sm font-black text-zinc-600 mb-1">Stock Quantity</label>
              {isDigital ? (
                <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-500">
                  Digital products don&apos;t use inventory — buyers get file access on payment.
                </p>
              ) : (
                <input
                  type="number"
                  min={0}
                  value={form.stock_quantity}
                  onChange={(e) => setForm({ ...form, stock_quantity: e.target.value })}
                  placeholder="Leave blank for unlimited / digital good"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white focus:ring-2 focus:ring-orange-500/20"
                />
              )}
            </div>

            <div>
              <label className="block text-sm font-black text-zinc-600 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as Product["status"] })}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white"
              >
                <option value="active">Active</option>
                <option value="out_of_stock">Out of Stock</option>
                <option value="archived">Archived</option>
              </select>
              <p className="text-xs text-slate-400 mt-1">Only archived products can be deleted.</p>
            </div>

            {ownedBusinesses.length > 0 && (
              <div>
                <label className="block text-sm font-black text-zinc-600 mb-1">Business (optional)</label>
                <select
                  value={form.business_id}
                  onChange={(e) => setForm({ ...form, business_id: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold outline-none transition focus:border-orange-500 focus:bg-white"
                >
                  <option value="">No business affiliation</option>
                  {ownedBusinesses.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        <DigitalProductFields value={digital} onChange={setDigital} onError={setError} categorySuggestions={existingCategories} />

        {isDigital && <AssetManager productId={product.id} />}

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
            href="/dashboard/products"
            className="rounded-xl border border-zinc-200 bg-white px-5 py-2.5 text-sm font-bold text-zinc-700 hover:bg-zinc-50 transition"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={loading}
            className="rounded-xl bg-orange-600 px-6 py-2.5 text-sm font-black text-white hover:bg-orange-700 disabled:opacity-50 transition"
          >
            {loading ? "Saving Changes..." : "Save Changes"}
          </button>
        </div>
      </form>
    </div>
  );
}
