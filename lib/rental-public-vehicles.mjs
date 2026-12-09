import { pruneRentalPhotoDetails } from "./rental-photo-details.mjs";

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

export function mapPublicRentalVehicle(vehicle, category, locationSources = {}) {
  if (!vehicle || !category || !vehicle.organizer_id || !isBookablePublicRentalVehicle(vehicle, category.businessId, vehicle.organizer_id)) {
    return null;
  }
  if (vehicle.category_id !== category.id) return null;

  const categoryPhotos = Array.isArray(category.photoUrls) ? category.photoUrls : [category.photoUrl];
  const vehiclePhotos = buildRentalVehiclePhotoUrls(
    [vehicle.photo_url, ...(Array.isArray(vehicle.photo_urls) ? vehicle.photo_urls : [])],
    categoryPhotos,
  );
  const photoDetails = pruneRentalPhotoDetails({
    ...(category.photoDetails || {}),
    ...(vehicle.photo_details || {}),
  }, vehiclePhotos);

  return {
    id: String(vehicle.id),
    categoryId: String(category.id),
    make: text(vehicle.make) || "",
    model: text(vehicle.model) || "",
    year: Number(vehicle.year),
    color: text(vehicle.color),
    photoUrl: vehiclePhotos[0] ?? null,
    photoUrls: vehiclePhotos,
    photoDetails,
    location: resolveRentalVehicleLocation(vehicle, locationSources.branch, locationSources.business),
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
  const vehiclePhotos = Array.isArray(vehiclePhotoUrl) ? vehiclePhotoUrl.map(text) : [text(vehiclePhotoUrl)];
  const urls = [...vehiclePhotos, ...(Array.isArray(categoryPhotoUrls) ? categoryPhotoUrls.map(text) : [])];
  return /** @type {string[]} */ ([...new Set(urls.filter((url) => typeof url === "string" && Boolean(url)))].slice(0, 8));
}

function formatRentalLocation(source) {
  if (!source || typeof source !== "object") return null;
  const country = text(source.country);
  const parts = [
    text(source.location_label ?? source.label),
    text(source.address_line ?? source.address_line1 ?? source.address),
    text(source.city),
    text(source.region ?? source.state),
    country && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : country,
  ].filter((part, index, values) => part && values.findIndex((value) => value?.toLocaleLowerCase() === part.toLocaleLowerCase()) === index);
  if (parts.length) return parts.join(", ");
  return null;
}

export function resolveRentalVehicleLocation(vehicle, branch, business) {
  return formatRentalLocation(vehicle) || formatRentalLocation(branch) || formatRentalLocation(business);
}

export function readPublicRentalLocationResult(result, source, logError = console.error) {
  const settled = result && typeof result === "object" && "status" in result ? result : null;
  if (settled?.status === "rejected") {
    logError("Public rental location lookup failed", { source, code: "query_failed" });
    return null;
  }

  const queryResult = settled ? settled.value : result;
  if (!queryResult || typeof queryResult !== "object") return null;
  if (queryResult.error) {
    const errorCode = typeof queryResult.error.code === "string" && /^[A-Za-z0-9_]{1,32}$/.test(queryResult.error.code)
      ? queryResult.error.code
      : "unknown";
    logError("Public rental location lookup failed", { source, code: errorCode });
    return null;
  }
  return queryResult.data ?? null;
}

export function formatRentalVehicleTitle(vehicle) {
  const make = text(vehicle?.make);
  const model = text(vehicle?.model);
  const year = vehicle?.year == null ? "" : String(vehicle.year).trim();
  const modelStartsWithMake = Boolean(make && model?.toLocaleLowerCase().startsWith(make.toLocaleLowerCase()));
  return [year, ...(make && !modelStartsWithMake ? [make] : []), model].filter(Boolean).join(" ");
}

export function formatRentalLookupVehicleLabel(label, vehicle) {
  const formatted = vehicle ? formatRentalVehicleTitle(vehicle) : null;
  const fallback = text(label);
  if (formatted) return formatted;
  if (!fallback) return null;
  const parts = fallback.split(/\s+/);
  const offset = /^\d{4}$/.test(parts[0] || "") ? 1 : 0;
  const remaining = parts.length - offset;
  for (let length = Math.floor(remaining / 2); length > 0; length -= 1) {
    const first = parts.slice(offset, offset + length);
    const repeated = parts.slice(offset + length, offset + length * 2);
    if (first.every((part, index) => part.toLocaleLowerCase() === repeated[index]?.toLocaleLowerCase())) {
      parts.splice(offset + length, length);
      break;
    }
  }
  return parts.join(" ");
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
