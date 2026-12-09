import Image from "next/image";
import Link from "next/link";
import { IconMapPin } from "@tabler/icons-react";
import { PhotoGallery } from "@/components/shared/PhotoGallery";
import { buildPhotoGalleryPhotos } from "@/lib/item-photo-gallery.mjs";
import type {
  BusinessProfileOffering,
  BusinessProfileOfferingGroup,
  RentalSearchView,
} from "@/lib/business-profile-offerings";

type Labels = {
  title: string;
  products: string;
  services: string;
  menu: string;
  rentals: string;
  contactForPrice: string;
  from: string;
  available: string;
  soldOut: string;
  booking: string;
  viewProduct: string;
  viewService: string;
  viewMenu: string;
  bookRental: string;
  enquireWhatsApp: string;
  callToEnquire: string;
  imageFallback: string;
  galleryLabel: string;
  photoLabel: string;
  previousPhoto: string;
  nextPhoto: string;
  location: string;
  categoryFilter: string;
  allCategories: string;
  makeFilter: string;
  allMakes: string;
  cityFilter: string;
  allCities: string;
  startDate: string;
  endDate: string;
  transmissionFilter: string;
  allTransmissions: string;
  automatic: string;
  manual: string;
  seatsFilter: string;
  allSeats: string;
  fourPassengers: string;
  fivePassengers: string;
  sevenPassengers: string;
  searchLabel: string;
  applyFilters: string;
  resetFilters: string;
  changeFilters: string;
  emptyResults: string;
  resultCount: string;
  first48Shown: string;
  availabilityConfirmed: string;
  invalidDates: string;
  previousPage: string;
  nextPage: string;
  pageOf: string;
};

interface Props {
  groups: BusinessProfileOfferingGroup[];
  businessName: string;
  logoUrl: string | null;
  labels: Labels;
}

const TYPE_LABEL: Record<BusinessProfileOfferingGroup["type"], "products" | "services" | "menu" | "rentals"> = {
  products: "products",
  services: "services",
  menu: "menu",
  rentals: "rentals",
};

function availabilityLabel(item: BusinessProfileOffering, labels: Labels) {
  if (item.availability === "soldOut") return labels.soldOut;
  if (item.availability === "booking") return labels.booking;
  return labels.available;
}

function actionLabel(item: BusinessProfileOffering, labels: Labels) {
  if (!item.action) return null;
  switch (item.action.kind) {
    case "product": return labels.viewProduct;
    case "service": return labels.viewService;
    case "menu": return labels.viewMenu;
    case "rental": return labels.bookRental;
    case "whatsapp": return labels.enquireWhatsApp;
    case "call": return labels.callToEnquire;
  }
}

function ActionLink({ item, labels }: { item: BusinessProfileOffering; labels: Labels }) {
  if (!item.action) return null;
  const text = actionLabel(item, labels);
  if (!text) return null;
  const className = "inline-flex min-h-11 items-center justify-center rounded-xl border border-orange-800 px-4 text-sm font-bold text-orange-900 transition-colors hover:bg-orange-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2 motion-reduce:transition-none";
  if (item.action.kind === "whatsapp") {
    return <a href={item.action.href} target="_blank" rel="noopener noreferrer" className={className}>{text}<span className="sr-only">: {item.title}</span></a>;
  }
  if (item.action.kind === "call") {
    return <a href={item.action.href} className={className}>{text}<span className="sr-only">: {item.title}</span></a>;
  }
  return <Link href={item.action.href} className={className}>{text}<span className="sr-only">: {item.title}</span></Link>;
}

function OfferingCard({ item, businessName, logoUrl, labels }: {
  item: BusinessProfileOffering;
  businessName: string;
  logoUrl: string | null;
  labels: Labels;
}) {
  const photoUrls = item.photoUrls?.length ? item.photoUrls : item.imageUrl ? [item.imageUrl] : [];
  const galleryName = labels.galleryLabel.replace("{name}", item.title);
  return (
    <article className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white">
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-orange-50">
        {photoUrls.length ? (
          <PhotoGallery
            photos={buildPhotoGalleryPhotos(photoUrls, item.photoDetails, item.title)}
            accessibleName={galleryName}
            labels={{ galleryLabel: galleryName, photoLabel: labels.photoLabel, previousPhoto: labels.previousPhoto, nextPhoto: labels.nextPhoto }}
            aspectRatio="4 / 3"
            sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 340px"
            classNames={{ root: "h-full w-full", frame: "h-full w-full border-0 rounded-none", image: "object-cover", controls: "px-2", thumbnailViewport: "px-2 pb-2" }}
          />
        ) : (
          <div role="img" aria-label={`${item.title}: ${labels.imageFallback}`} className="flex h-full w-full items-center justify-center bg-orange-50">
            {logoUrl ? (
              <Image src={logoUrl} alt="" width={96} height={96} unoptimized className="max-h-20 max-w-32 object-contain" />
            ) : (
              <span aria-hidden="true" className="text-4xl font-black tracking-tight text-orange-800">{businessName.slice(0, 2).toUpperCase()}</span>
            )}
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col p-4 sm:p-5">
        {item.eyebrow && <p className="text-xs font-bold uppercase tracking-wide text-orange-800">{item.eyebrow}</p>}
        <h4 className="mt-1 break-words text-lg font-bold leading-6 text-zinc-950">{item.title}</h4>
        {item.location && <p className="mt-2 flex min-w-0 items-start gap-1.5 text-sm text-zinc-600"><IconMapPin aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" /><span className="min-w-0"><span className="font-medium">{labels.location}: </span>{item.location}</span></p>}
        {item.description && <p className="mt-2 line-clamp-3 text-sm leading-6 text-zinc-700">{item.description}</p>}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          {item.priceKind === "amount" && item.priceText ? (
            <p className="font-bold text-zinc-950">
              {item.priceIsFrom && <span className="mr-1 font-medium text-zinc-600">{labels.from}</span>}
              {item.priceText}
            </p>
          ) : item.priceKind === "contact" ? (
            <p className="text-sm font-semibold text-zinc-700">{labels.contactForPrice}</p>
          ) : <span />}
          <span className={item.availability === "soldOut" ? "rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-semibold text-zinc-700" : "rounded-full bg-green-50 px-2.5 py-1 text-xs font-semibold text-green-900"}>
            {availabilityLabel(item, labels)}
          </span>
        </div>
        <div className="mt-auto pt-5">
          <ActionLink item={item} labels={labels} />
        </div>
      </div>
    </article>
  );
}

function selectClass() {
  return "min-h-11 w-full rounded-xl border border-zinc-300 bg-white px-3 text-sm text-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2";
}

function RentalSearchForm({ search, labels }: { search: RentalSearchView; labels: Labels }) {
  const { filters } = search;
  return (
    <>
      <form id="rental-search-filter-form" action={search.actionHref} method="get" className="mt-5 border-b border-zinc-200 pb-5">
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-semibold text-zinc-800">
            {labels.cityFilter}
            <select name="city" defaultValue={filters.city} className={selectClass()}>
              <option value="">{labels.allCities}</option>
              {search.cities.map((city) => <option key={city} value={city}>{city}</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-semibold text-zinc-800">
            {labels.startDate}
            <input name="start" type="date" defaultValue={filters.start} className={selectClass()} />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-semibold text-zinc-800">
            {labels.endDate}
            <input name="end" type="date" defaultValue={filters.end} className={selectClass()} />
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-semibold text-zinc-800">
            {labels.categoryFilter}
            <select name="category" defaultValue={filters.category} className={selectClass()}>
              <option value="">{labels.allCategories}</option>
              {search.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-semibold text-zinc-800">
            {labels.makeFilter}
            <select name="make" defaultValue={filters.make} className={selectClass()}>
              <option value="">{labels.allMakes}</option>
              {search.makes.map((make) => <option key={make} value={make}>{make}</option>)}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-semibold text-zinc-800">
            {labels.transmissionFilter}
            <select name="transmission" defaultValue={filters.transmission} className={selectClass()}>
              <option value="">{labels.allTransmissions}</option>
              <option value="automatic">{labels.automatic}</option>
              <option value="manual">{labels.manual}</option>
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-semibold text-zinc-800">
            {labels.seatsFilter}
            <select name="seats" defaultValue={filters.seats ? String(filters.seats) : ""} className={selectClass()}>
              <option value="">{labels.allSeats}</option>
              <option value="4">{labels.fourPassengers}</option>
              <option value="5">{labels.fivePassengers}</option>
              <option value="7">{labels.sevenPassengers}</option>
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1.5 text-sm font-semibold text-zinc-800">
            {labels.searchLabel}
            <input name="q" type="search" maxLength={80} defaultValue={filters.q} className={selectClass()} />
          </label>
        </div>
        {search.dateError && <p role="alert" className="mt-3 text-sm font-medium text-red-700">{labels.invalidDates}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="submit" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-700 px-4 text-sm font-semibold text-white hover:bg-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2">{labels.applyFilters}</button>
          <Link href={search.actionHref} className="inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold text-zinc-700 underline decoration-zinc-400 underline-offset-4 hover:text-zinc-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2">{labels.resetFilters}</Link>
        </div>
      </form>
      <div className="mt-5 space-y-1" aria-live="polite" aria-atomic="true">
        <p className="text-sm font-semibold text-zinc-900">{labels.resultCount.replace("{count}", String(search.resultCount))}</p>
        {search.hasMore && <p className="text-sm text-zinc-600">{labels.first48Shown.replace("{count}", String(search.displayCount))}</p>}
        <p className="text-sm text-zinc-600">{labels.availabilityConfirmed}</p>
      </div>
    </>
  );
}

function RentalEmptyState({ search, labels }: { search: RentalSearchView; labels: Labels }) {
  return (
    <div className="mt-5 border-t border-dashed border-zinc-300 py-8">
      <p className="text-base font-semibold text-zinc-900">{labels.emptyResults}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <a href="#rental-search-filter-form" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-300 px-4 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2">{labels.changeFilters}</a>
        <Link href={search.actionHref} className="inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold text-zinc-700 underline decoration-zinc-400 underline-offset-4 hover:text-zinc-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2">{labels.resetFilters}</Link>
      </div>
    </div>
  );
}

export function BusinessProfileOfferingsSection({ groups, businessName, logoUrl, labels }: Props) {
  if (!groups.length) return null;

  return (
    <section aria-labelledby="business-offerings-heading" className="mt-10 border-t border-zinc-200 pt-8">
      <h2 id="business-offerings-heading" className="text-xl font-bold tracking-tight text-zinc-950 sm:text-2xl">{labels.title}</h2>
      <div className="mt-5 space-y-10">
        {groups.map((group) => {
          const rentalSearch = group.type === "rentals" ? group.rentalSearch : undefined;
          return (
            <section key={group.type} aria-labelledby={`business-offerings-heading-${group.type}`}>
              <h3 id={`business-offerings-heading-${group.type}`} className="mb-4 text-lg font-bold text-zinc-900">{labels[TYPE_LABEL[group.type]]}</h3>
              {rentalSearch && <RentalSearchForm search={rentalSearch} labels={labels} />}
              {group.type === "rentals" && rentalSearch && group.items.length === 0 ? (
                <RentalEmptyState search={rentalSearch} labels={labels} />
              ) : (
                <>
                  <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
                    {group.items.map((item) => <OfferingCard key={item.id} item={item} businessName={businessName} logoUrl={logoUrl} labels={labels} />)}
                  </div>
                  {rentalSearch && rentalSearch.totalPages > 1 && (
                    <nav aria-label={labels.rentals} className="mt-6 flex flex-wrap items-center justify-between gap-3">
                      {rentalSearch.previousHref ? (
                        <Link href={rentalSearch.previousHref} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-300 px-4 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2">{labels.previousPage}</Link>
                      ) : <span />}
                      <span className="text-sm text-zinc-600">{labels.pageOf.replace("{page}", String(rentalSearch.filters.page)).replace("{pages}", String(rentalSearch.totalPages))}</span>
                      {rentalSearch.nextHref ? (
                        <Link href={rentalSearch.nextHref} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-300 px-4 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2">{labels.nextPage}</Link>
                      ) : <span />}
                    </nav>
                  )}
                </>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}
