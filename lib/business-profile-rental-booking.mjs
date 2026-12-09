export function resolveBusinessRentalBookingAvailability({
  businessIsPublic,
  hasOrganizer,
  isRentalBusiness,
  settingsAvailable,
  categories,
}) {
  if (!businessIsPublic) return { state: "not_found" };
  if (!hasOrganizer || !isRentalBusiness) return { state: "unavailable", reason: "disabled" };
  if (!settingsAvailable) return { state: "unavailable", reason: "settings" };
  if (!Array.isArray(categories) || categories.length === 0) {
    return { state: "unavailable", reason: "categories" };
  }
  return { state: "ready" };
}

export function filterBusinessRentalCategories(categories, businessId) {
  if (!Array.isArray(categories) || typeof businessId !== "string" || !businessId) return [];
  return categories.filter((category) =>
    category?.businessId === businessId && category.isActive !== false && category.is_active !== false,
  );
}

export function getInitialRentalCategoryId(requestedCategoryId, categories) {
  if (!Array.isArray(categories) || categories.length === 0) return "";
  if (typeof requestedCategoryId === "string" && categories.some((category) => category.id === requestedCategoryId)) {
    return requestedCategoryId;
  }
  return categories[0]?.id || "";
}

function readText(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function readAmount(value) {
  if (value === null || value === undefined || value === "") return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export function mapVehicleCategoryPreview(category) {
  if (!category || typeof category !== "object") return null;

  const photos = [category.photos, category.photoUrls, category.photo_urls, category.images, category.imageUrls, category.image_urls]
    .flatMap((value) => Array.isArray(value) ? value : [])
    .map(readText)
    .filter((value, index, values) => value && values.indexOf(value) === index)
    .slice(0, 8);
  if (photos.length === 0) {
    const singlePhoto = readText(category.photoUrl ?? category.photo_url);
    if (singlePhoto) photos.push(singlePhoto);
  }

  const sourceSpecs = category.specs && typeof category.specs === "object" && !Array.isArray(category.specs)
    ? category.specs
    : {};
  const specs = ["seats", "transmission", "doors", "luggage", "ac"]
    .filter((key) => {
      const value = sourceSpecs[key];
      return value !== null && value !== undefined && value !== "" && ["string", "number", "boolean"].includes(typeof value);
    })
    .map((key) => ({ key, value: sourceSpecs[key] }));

  return {
    id: readText(category.id),
    name: readText(category.name) || "",
    description: readText(category.description),
    photos,
    specs,
    dailyRate: readAmount(category.dailyRate ?? category.daily_rate),
    depositAmount: readAmount(category.depositAmount ?? category.deposit_amount),
    currency: readText(category.currency)?.toUpperCase() || null,
  };
}
