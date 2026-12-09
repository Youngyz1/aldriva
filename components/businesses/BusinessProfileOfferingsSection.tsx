"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState, type KeyboardEvent } from "react";
import { IconMapPin } from "@tabler/icons-react";
import { PhotoGallery } from "@/components/shared/PhotoGallery";
import { buildPhotoGalleryPhotos } from "@/lib/item-photo-gallery.mjs";
import type { BusinessProfileOffering, BusinessProfileOfferingFilters, BusinessProfileOfferingGroup } from "@/lib/business-profile-offerings";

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
  searchLabel: string;
  serviceSearchLabel: string;
  cityFilter: string;
  allCities: string;
  applyFilters: string;
  resetFilters: string;
  changeFilters: string;
  noResults: string;
  resultCount: string;
  pageOf: string;
  previousPage: string;
  nextPage: string;
  makeFilter: string;
  allMakes: string;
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

const FILTER_NAMES = {
  products: { q: "prd_q", category: "prd_category" },
  services: { q: "svc_q", city: "svc_city" },
  menu: { q: "menu_q", category: "menu_category" },
} as const;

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

function resultCountLabel(filters: BusinessProfileOfferingFilters, labels: Labels) {
  return labels.resultCount.replace("{count}", String(filters.totalCount));
}

function pageLabel(filters: BusinessProfileOfferingFilters, labels: Labels) {
  return labels.pageOf.replace("{page}", String(filters.page)).replace("{pages}", String(filters.totalPages));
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

export function BusinessProfileOfferingsSection({ groups, businessName, logoUrl, labels }: Props) {
  const [activeType, setActiveType] = useState(groups.find((group) => group.filters?.active)?.type ?? groups[0]?.type ?? "products");
  const [selectedRentalCategory, setSelectedRentalCategory] = useState("all");
  const [selectedRentalMake, setSelectedRentalMake] = useState("all");
  const tabRefs = useRef(new Map<BusinessProfileOfferingGroup["type"], HTMLButtonElement>());
  if (!groups.length) return null;

  const activateTab = (index: number) => {
    const next = groups[(index + groups.length) % groups.length];
    setActiveType(next.type);
    tabRefs.current.get(next.type)?.focus();
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      activateTab(index + 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      activateTab(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      activateTab(0);
    } else if (event.key === "End") {
      event.preventDefault();
      activateTab(groups.length - 1);
    }
  };

  return (
    <section aria-labelledby="business-offerings-heading" className="mt-10 border-t border-zinc-200 pt-8">
      <h2 id="business-offerings-heading" className="text-xl font-bold tracking-tight text-zinc-950 sm:text-2xl">{labels.title}</h2>
      {groups.length > 1 && (
        <div role="tablist" aria-label={labels.title} className="mt-5 flex flex-wrap gap-2">
          {groups.map((group, index) => {
            const selected = activeType === group.type;
            const tabId = `business-offerings-tab-${group.type}`;
            return (
              <button
                key={group.type}
                ref={(element) => {
                  if (element) tabRefs.current.set(group.type, element);
                  else tabRefs.current.delete(group.type);
                }}
                id={tabId}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`business-offerings-panel-${group.type}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActiveType(group.type)}
                onKeyDown={(event) => onTabKeyDown(event, index)}
                className={"inline-flex min-h-11 items-center justify-center rounded-full border px-4 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2 motion-reduce:transition-none " + (selected ? "border-orange-800 bg-orange-800 text-white" : "border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-50")}
              >
                {labels[TYPE_LABEL[group.type]]}
              </button>
            );
          })}
        </div>
      )}

      <noscript><style>{".business-offerings-panel[hidden]{display:block!important}"}</style></noscript>

      {groups.map((group) => {
        const selected = groups.length === 1 || activeType === group.type;
        const filterNames = group.type === "rentals" ? null : FILTER_NAMES[group.type];
        const rentalCategories = [...new Map(group.items.flatMap((item) => item.categoryId && item.categoryName ? [[item.categoryId, item.categoryName] as const] : []))];
        const rentalMakes = [...new Set(group.items.map((item) => item.make).filter((value): value is string => Boolean(value)))];
        const visibleItems = group.type === "rentals"
          ? group.items.filter((item) =>
              (selectedRentalCategory === "all" || item.categoryId === selectedRentalCategory) &&
              (selectedRentalMake === "all" || item.make === selectedRentalMake),
            )
          : group.items;
        return (
          <div
            key={group.type}
            id={`business-offerings-panel-${group.type}`}
            data-business-offerings-panel
            role={groups.length > 1 ? "tabpanel" : undefined}
            aria-labelledby={groups.length > 1 ? `business-offerings-tab-${group.type}` : undefined}
            tabIndex={groups.length > 1 ? 0 : undefined}
            hidden={!selected}
            className="business-offerings-panel mt-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {groups.length === 1 && <h3 className="sr-only">{labels[TYPE_LABEL[group.type]]}</h3>}
            <div id={group.type} className="scroll-mt-6">
            {group.filters && (
              <>
                <form method="get" action={group.filters.action} className="mb-4 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {group.filters.hiddenParams.map((param, index) => <input key={`${param.name}-${index}`} type="hidden" name={param.name} value={param.value} />)}
                  <input type="hidden" name="_catalog_section" value={group.type} />
                  <label htmlFor={`${group.type}-query`} className="flex min-w-0 flex-col gap-1 text-[15px] font-semibold text-foreground">
                    {group.type === "services" ? labels.serviceSearchLabel : labels.searchLabel}
                    <input
                      id={`${group.type}-query`}
                      type="search"
                      name={filterNames?.q}
                      defaultValue={group.filters.q}
                      maxLength={80}
                      className="min-h-11 w-full rounded-xl border border-input bg-background px-3 text-sm font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                  </label>
                  {group.type === "services" && (
                    <label htmlFor="services-city" className="flex min-w-0 flex-col gap-1 text-[15px] font-semibold text-foreground">
                      {labels.cityFilter}
                      <select
                        id="services-city"
                        name="svc_city"
                        defaultValue={group.filters.city}
                        className="min-h-11 w-full rounded-xl border border-input bg-background px-3 text-sm font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="">{labels.allCities}</option>
                        {group.filters.cities.map((city) => <option key={city} value={city}>{city}</option>)}
                      </select>
                    </label>
                  )}
                  {(group.type === "products" || group.type === "menu") && (
                    <label htmlFor={`${group.type}-category`} className="flex min-w-0 flex-col gap-1 text-[15px] font-semibold text-foreground">
                      {labels.categoryFilter}
                      <select
                        id={`${group.type}-category`}
                        name={group.type === "products" ? FILTER_NAMES.products.category : FILTER_NAMES.menu.category}
                        defaultValue={group.filters.category}
                        className="min-h-11 w-full rounded-xl border border-input bg-background px-3 text-sm font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="">{labels.allCategories}</option>
                        {group.filters.categories.map((category) => <option key={category} value={category}>{category}</option>)}
                      </select>
                    </label>
                  )}
                  <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-3">
                    <button type="submit" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-bold text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
                      {labels.applyFilters}
                    </button>
                    <a href={group.filters.resetHref} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 text-sm font-semibold text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
                      {labels.resetFilters}
                    </a>
                  </div>
                </form>
                <p aria-live="polite" aria-atomic="true" className="mb-4 text-sm text-zinc-600">
                  {resultCountLabel(group.filters, labels)}
                </p>
              </>
            )}
            {group.type === "rentals" && (rentalCategories.length > 1 || rentalMakes.length > 1) && (
              <div className="mb-5 flex flex-col gap-3 sm:flex-row">
                {rentalCategories.length > 1 && (
                  <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold text-zinc-800">
                    {labels.categoryFilter}
                    <select value={selectedRentalCategory} onChange={(event) => setSelectedRentalCategory(event.target.value)} className="min-h-11 rounded-xl border border-zinc-300 bg-white px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700">
                      <option value="all">{labels.allCategories}</option>
                      {rentalCategories.map(([id, category]) => <option key={id} value={id}>{category}</option>)}
                    </select>
                  </label>
                )}
                {rentalMakes.length > 1 && (
                  <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold text-zinc-800">
                    {labels.makeFilter}
                    <select value={selectedRentalMake} onChange={(event) => setSelectedRentalMake(event.target.value)} className="min-h-11 rounded-xl border border-zinc-300 bg-white px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700">
                      <option value="all">{labels.allMakes}</option>
                      {rentalMakes.map((make) => <option key={make} value={make}>{make}</option>)}
                    </select>
                  </label>
                )}
              </div>
            )}
            {group.filters?.totalCount === 0 ? (
              <div className="space-y-3 py-4">
                <p className="text-sm text-zinc-700">{labels.noResults}</p>
                <div className="flex flex-wrap gap-2">
                  <a href={`#${group.type}-query`} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">{labels.changeFilters}</a>
                  <a href={group.filters.resetHref} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-border px-4 text-sm font-semibold text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">{labels.resetFilters}</a>
                </div>
              </div>
            ) : (
              <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
                {visibleItems.map((item) => <OfferingCard key={item.id} item={item} businessName={businessName} logoUrl={logoUrl} labels={labels} />)}
              </div>
            )}
            {group.filters && group.filters.totalPages > 1 && (
              <nav aria-label={labels[TYPE_LABEL[group.type]]} className="mt-5 flex flex-wrap items-center justify-between gap-3">
                {group.filters.previousHref ? (
                  <a href={group.filters.previousHref} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-300 px-4 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2">{labels.previousPage}</a>
                ) : <span />}
                <span aria-live="polite" className="text-sm text-zinc-600">{pageLabel(group.filters, labels)}</span>
                {group.filters.nextHref ? (
                  <a href={group.filters.nextHref} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-zinc-300 px-4 text-sm font-semibold text-zinc-800 hover:bg-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-700 focus-visible:ring-offset-2">{labels.nextPage}</a>
                ) : <span />}
              </nav>
            )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
