const BOOKABLE_STATUSES = new Set(["available", "rented"]);

function text(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function isBookablePublicRentalVehicle(vehicle, businessId, organizerId) {
  return Boolean(
    vehicle &&
    vehicle.business_id === businessId &&
    vehicle.organizer_id === organizerId &&
    vehicle.is_active === true &&
    BOOKABLE_STATUSES.has(vehicle.status),
  );
}

export function mapPublicRentalVehicle(vehicle, category) {
  if (!vehicle || !category || !vehicle.organizer_id || !isBookablePublicRentalVehicle(vehicle, category.businessId, vehicle.organizer_id)) {
    return null;
  }
  if (vehicle.category_id !== category.id) return null;

  return {
    id: String(vehicle.id),
    categoryId: String(category.id),
    make: text(vehicle.make) || "",
    model: text(vehicle.model) || "",
    year: Number(vehicle.year),
    color: text(vehicle.color),
    photoUrl: text(vehicle.photo_url) || category.photoUrl,
    categoryName: category.name,
    dailyRate: category.dailyRate,
    depositAmount: category.depositAmount,
    currency: category.currency,
    specs: category.specs || {},
  };
}

export function resolvePublicRentalBookingSelection({ vehicleId, categoryId, vehicle, businessId, organizerId }) {
  if (typeof vehicleId === "string" && vehicleId.trim()) {
    if (!vehicle || String(vehicle.id) !== vehicleId || !isBookablePublicRentalVehicle(vehicle, businessId, organizerId)) {
      return { ok: false, error: "vehicle_unavailable" };
    }
    const derivedCategoryId = text(vehicle.category_id);
    if (!derivedCategoryId) return { ok: false, error: "vehicle_unavailable" };
    return { ok: true, vehicleId: String(vehicle.id), categoryId: derivedCategoryId };
  }
  if (typeof categoryId === "string" && categoryId.trim()) {
    return { ok: true, vehicleId: null, categoryId: categoryId.trim() };
  }
  return { ok: false, error: "category_not_found" };
}

export function buildRentalVehiclePhotoUrls(vehiclePhotoUrl, categoryPhotoUrls) {
  const urls = [text(vehiclePhotoUrl), ...(Array.isArray(categoryPhotoUrls) ? categoryPhotoUrls.map(text) : [])];
  return /** @type {string[]} */ ([...new Set(urls.filter((url) => typeof url === "string" && Boolean(url)))].slice(0, 8));
}

export function formatRentalVehicleTitle(vehicle) {
  const make = text(vehicle?.make);
  const model = text(vehicle?.model);
  const year = vehicle?.year == null ? "" : String(vehicle.year).trim();
  const modelStartsWithMake = Boolean(make && model?.toLocaleLowerCase().startsWith(make.toLocaleLowerCase()));
  return [year, ...(make && !modelStartsWithMake ? [make] : []), model].filter(Boolean).join(" ");
}

export function getInitialRentalVehicleId(requestedVehicleId, vehicles) {
  if (typeof requestedVehicleId !== "string" || !Array.isArray(vehicles)) return "";
  return vehicles.some((vehicle) => vehicle.id === requestedVehicleId) ? requestedVehicleId : "";
}

export function filterRentalVehicleChooser(vehicles, requestedCategoryId) {
  if (!Array.isArray(vehicles)) return [];
  if (typeof requestedCategoryId !== "string" || !requestedCategoryId) return vehicles;
  return vehicles.filter((vehicle) => vehicle.categoryId === requestedCategoryId);
}

export function orderRentalVehicleAlternatives(vehicles, currentVehicleId, categoryId, limit = 6) {
  if (!Array.isArray(vehicles)) return [];
  return vehicles
    .filter((vehicle) => vehicle.id !== currentVehicleId)
    .sort((a, b) => Number(b.categoryId === categoryId) - Number(a.categoryId === categoryId))
    .slice(0, Math.max(0, Math.min(6, limit)));
}

export function isExactRentalVehicleAvailable(vehicleId, availableVehicleIds) {
  return Boolean(
    typeof vehicleId === "string" &&
    availableVehicleIds &&
    typeof availableVehicleIds.has === "function" &&
    availableVehicleIds.has(vehicleId),
  );
}
