const ITEM_MEDIA_ERROR_KEYS = {
  photo_list_too_many: "photoListTooMany",
  photo_list_duplicate: "photoListDuplicate",
  photo_list_invalid_url: "photoListInvalidUrl",
  photo_details_invalid: "photoDetailsInvalid",
  photo_details_too_many: "photoDetailsTooMany",
  photo_details_not_in_list: "photoDetailsNotInList",
  photo_details_label_too_long: "photoLabelTooLong",
  photo_details_description_too_long: "photoDescriptionTooLong",
  photo_details_alt_too_long: "photoAltTooLong",
  location_invalid: "locationInvalid",
  location_label_invalid: "locationLabelInvalid",
  location_label_too_long: "locationLabelTooLong",
  address_line_invalid: "addressLineInvalid",
  address_line_too_long: "addressLineTooLong",
  city_invalid: "cityInvalid",
  city_too_long: "cityTooLong",
  region_invalid: "regionInvalid",
  region_too_long: "regionTooLong",
  country_invalid: "countryInvalid",
  latitude_invalid: "latitudeInvalid",
  latitude_out_of_range: "latitudeOutOfRange",
  longitude_invalid: "longitudeInvalid",
  longitude_out_of_range: "longitudeOutOfRange",
  coordinates_incomplete: "coordinatesIncomplete",
} as const;

export type ItemMediaErrorKey =
  | (typeof ITEM_MEDIA_ERROR_KEYS)[keyof typeof ITEM_MEDIA_ERROR_KEYS]
  | "photoListInvalidUrl"
  | "photoDetailsInvalid"
  | "locationInvalid";

/** Map validation codes to localized message keys without exposing raw codes. */
export function getItemMediaErrorKey(error: unknown): ItemMediaErrorKey | null {
  if (typeof error !== "string") return null;
  if (Object.hasOwn(ITEM_MEDIA_ERROR_KEYS, error)) {
    return ITEM_MEDIA_ERROR_KEYS[error as keyof typeof ITEM_MEDIA_ERROR_KEYS];
  }
  if (error.startsWith("photo_list_")) return "photoListInvalidUrl";
  if (error.startsWith("photo_details_")) return "photoDetailsInvalid";
  if (error.startsWith("location_") || error.startsWith("address_line_") || error.startsWith("city_") || error.startsWith("region_") || error.startsWith("country_") || error.startsWith("latitude_") || error.startsWith("longitude_") || error === "coordinates_incomplete") {
    return "locationInvalid";
  }
  return null;
}
