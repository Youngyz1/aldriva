import {
  INVITATION_GUIDED_QUESTIONS,
  validateInvitationDraftInput,
} from "./invitation-schema";
import type { VisitorCreatableEntry, VisitorEntryMode } from "./types";

const ORG_DASHBOARD_SUMMARY = {
  en: "Created inside your organization dashboard after creating or selecting an organization.",
  fr: "Créé dans le tableau de bord de votre organisation après avoir créé ou sélectionné une organisation.",
};

const BUSINESS_DASHBOARD_SUMMARY = {
  en: "Created inside your business dashboard after creating or selecting a business listing.",
  fr: "Créé dans le tableau de bord de votre entreprise après avoir créé ou sélectionné une fiche entreprise.",
};

const EVENTS_DASHBOARD_SUMMARY = {
  en: "Managed inside your event dashboard for an existing invitation event.",
  fr: "Géré dans le tableau de bord de votre événement pour un événement sur invitation existant.",
};

/**
 * Complete registry covering all 43 items from docs/handoff/platform-creatable-inventory.md.
 * Every `link` targetHref points to a verified static route on this branch that enforces
 * server-side sign-in and permissions and has no known broken or unsafe step.
 */
export const VISITOR_CREATABLE_REGISTRY: readonly VisitorCreatableEntry[] = [
  {
    id: "public_event",
    inventoryRef: "#1 Public Event",
    mode: "unavailable",
    title: { en: "Public Ticketed Event", fr: "Événement public avec billetterie" },
    summary: {
      en: "Public event creation is temporarily unavailable in the assistant until approval protection and seat saving are updated.",
      fr: "La création d'événements publics est temporairement indisponible dans l'assistant en attendant les mises à jour de validation et de placement.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: {
      en: "Unavailable until event write guard and seat-saving protections are in place.",
      fr: "Indisponible jusqu'à la mise en place de la protection d'écriture des événements et de la sauvegarde des places.",
    },
  },
  {
    id: "invitation_event",
    inventoryRef: "#2 Invitation Event",
    mode: "guided",
    title: { en: "Private Invitation Event", fr: "Événement sur invitation privée" },
    summary: {
      en: "Create a private invitation event draft with template selection, RSVP, and optional seating after signup.",
      fr: "Créez un brouillon d'événement sur invitation privée avec choix de modèle, RSVP et placement facultatif après inscription.",
    },
    prerequisites: ["auth"],
    questions: INVITATION_GUIDED_QUESTIONS,
    validate: validateInvitationDraftInput,
  },
  {
    id: "ticket_tiers",
    inventoryRef: "#3 Ticket Tiers",
    mode: "unavailable",
    title: { en: "Ticket Tiers", fr: "Catégories de billets" },
    summary: {
      en: "Ticket tiers belong to public events, which are temporarily unavailable in the assistant.",
      fr: "Les catégories de billets sont liées aux événements publics, temporairement indisponibles dans l'assistant.",
    },
    prerequisites: ["auth", "event"],
    unavailableReason: {
      en: "Unavailable while public event creation and ticket write guards are pending.",
      fr: "Indisponible tant que la création d'événements publics et la protection des billets sont en attente.",
    },
  },
  {
    id: "venue_layout_and_seats",
    inventoryRef: "#4 Venue Layout & Seat Map",
    mode: "unavailable",
    title: { en: "Venue Layout & Seat Map", fr: "Plan de salle et places" },
    summary: {
      en: "Seat-map creation is temporarily unavailable in the assistant until seat-saving protections are completed.",
      fr: "La création de plans de salle est temporairement indisponible dans l'assistant jusqu'à la mise à jour de la sauvegarde des places.",
    },
    prerequisites: ["auth", "event"],
    unavailableReason: {
      en: "Unavailable until seat saving and event write protection are completed.",
      fr: "Indisponible jusqu'à la finalisation de la sauvegarde des places et de la protection des événements.",
    },
  },
  {
    id: "fundraiser",
    inventoryRef: "#5 Fundraiser",
    mode: "link",
    title: { en: "Fundraiser Campaign", fr: "Campagne de collecte de fonds" },
    summary: {
      en: "Launch a fundraiser campaign for review on the fundraiser creation page.",
      fr: "Lancez une campagne de collecte de fonds pour validation sur la page de création dédiée.",
    },
    prerequisites: ["auth"],
    targetHref: "/dashboard/fundraisers/new",
  },
  {
    id: "fundraiser_update",
    inventoryRef: "#6 Fundraiser Update",
    mode: "link",
    title: { en: "Fundraiser Update", fr: "Actualité de collecte" },
    summary: {
      en: "Post a progress update on one of your existing organizer fundraisers.",
      fr: "Publiez une actualité sur l'une de vos collectes de fonds existantes.",
    },
    prerequisites: ["auth", "organizer"],
    targetHref: "/dashboard/fundraisers",
  },
  {
    id: "beneficiary",
    inventoryRef: "#7 Beneficiary",
    mode: "link",
    title: { en: "Fundraiser Beneficiary", fr: "Bénéficiaire de collecte" },
    summary: {
      en: "Select or resolve a beneficiary while creating a fundraiser.",
      fr: "Sélectionnez ou enregistrez un bénéficiaire lors de la création d'une collecte.",
    },
    prerequisites: ["auth"],
    targetHref: "/dashboard/fundraisers/new",
  },
  {
    id: "organizer",
    inventoryRef: "#8 Organizer / Organization",
    mode: "link",
    title: { en: "Organization Profile", fr: "Profil d'organisation" },
    summary: {
      en: "Create an organization profile to host fundraisers, websites, and team operations.",
      fr: "Créez un profil d'organisation pour gérer collectes, sites web et équipes.",
    },
    prerequisites: ["auth"],
    targetHref: "/create-organizer",
  },
  {
    id: "business",
    inventoryRef: "#9 Business Listing",
    mode: "link",
    title: { en: "Business Listing", fr: "Fiche entreprise" },
    summary: {
      en: "Submit a business listing for review in the business creation flow.",
      fr: "Soumettez une fiche entreprise pour validation dans l'espace dédié.",
    },
    prerequisites: ["auth"],
    targetHref: "/dashboard/businesses/new",
  },
  {
    id: "tenant_website",
    inventoryRef: "#10 Tenant Website",
    mode: "link",
    title: { en: "Organization Website", fr: "Site web d'organisation" },
    summary: {
      en: "Start a website from a template for your organization.",
      fr: "Créez un site web à partir d'un modèle pour votre organisation.",
    },
    prerequisites: ["auth", "organizer"],
    targetHref: "/dashboard/website/new",
  },
  {
    id: "website_page",
    inventoryRef: "#11 Website Page",
    mode: "link",
    title: { en: "Website Page", fr: "Page de site web" },
    summary: {
      en: "Add custom pages in your organization's website builder.",
      fr: "Ajoutez des pages personnalisées dans l'éditeur de site de votre organisation.",
    },
    prerequisites: ["auth", "organizer"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "article",
    inventoryRef: "#12 Article / Blog Post",
    mode: "link",
    title: { en: "Article / Blog Post", fr: "Article / Billet de blog" },
    summary: {
      en: "Write and submit an article for review.",
      fr: "Rédigez et soumettez un article pour validation.",
    },
    prerequisites: ["auth"],
    targetHref: "/dashboard/articles/new",
  },
  {
    id: "product",
    inventoryRef: "#13 Product",
    mode: "link",
    title: { en: "Product (Physical or Digital)", fr: "Produit (physique ou numérique)" },
    summary: {
      en: "Create a physical or digital product listing for review.",
      fr: "Créez une fiche produit physique ou numérique pour validation.",
    },
    prerequisites: ["auth"],
    targetHref: "/dashboard/products/new",
  },
  {
    id: "menu_section",
    inventoryRef: "#14 Menu Section",
    mode: "link",
    title: { en: "Menu Section", fr: "Section de menu" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "menu_item",
    inventoryRef: "#15 Menu Item",
    mode: "link",
    title: { en: "Menu Item", fr: "Article de menu" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "menu_option_group",
    inventoryRef: "#16 Menu Option Group / Option / Assignment",
    mode: "link",
    title: { en: "Menu Option Group & Options", fr: "Groupes d'options et suppléments" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "service",
    inventoryRef: "#17 Service",
    mode: "link",
    title: { en: "Service", fr: "Service" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "service_category",
    inventoryRef: "#18 Service Category",
    mode: "link",
    title: { en: "Service Category", fr: "Catégorie de service" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "service_tier",
    inventoryRef: "#19 Service Tier",
    mode: "link",
    title: { en: "Service Tier", fr: "Formule de service" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "vehicle_category",
    inventoryRef: "#20 Vehicle Category",
    mode: "link",
    title: { en: "Vehicle Category", fr: "Catégorie de véhicule" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer", "business"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "vehicle",
    inventoryRef: "#21 Vehicle",
    mode: "link",
    title: { en: "Rental Vehicle", fr: "Véhicule de location" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer", "business"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "rental_booking",
    inventoryRef: "#22 Rental Booking",
    mode: "unavailable",
    title: { en: "Rental Booking", fr: "Réservation de location" },
    summary: {
      en: "Rental bookings are tied to a specific vehicle storefront or fleet dashboard and cannot be created generically here.",
      fr: "Les réservations de location dépendent d'une vitrine ou flotte précise et ne peuvent pas être créées ici.",
    },
    prerequisites: ["organizer", "business"],
    unavailableReason: {
      en: "Requires selecting a specific rental business storefront or fleet dashboard.",
      fr: "Nécessite de choisir une entreprise de location ou un tableau de bord de flotte spécifique.",
    },
  },
  {
    id: "maintenance_block",
    inventoryRef: "#23 Maintenance Block",
    mode: "link",
    title: { en: "Vehicle Maintenance Block", fr: "Blocage de maintenance véhicule" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer", "business"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "table_reservation",
    inventoryRef: "#24 Table Reservation",
    mode: "unavailable",
    title: { en: "Table Reservation", fr: "Réservation de table" },
    summary: {
      en: "Table reservations depend on a specific published business site and have pending verification fixes on this branch.",
      fr: "Les réservations de table dépendent d'un site d'entreprise publié et ont des correctifs en cours sur cette branche.",
    },
    prerequisites: ["organizer"],
    unavailableReason: {
      en: "Requires a specific published storefront and reservation validation fixes.",
      fr: "Nécessite une vitrine publiée spécifique et la finalisation des validations de réservation.",
    },
  },
  {
    id: "general_booking",
    inventoryRef: "#25 General / Appointment Booking",
    mode: "unavailable",
    title: { en: "Appointment Booking", fr: "Prise de rendez-vous" },
    summary: {
      en: "Appointment bookings depend on a specific published service site and have pending verification fixes on this branch.",
      fr: "La prise de rendez-vous dépend d'un site de service publié et a des correctifs en cours sur cette branche.",
    },
    prerequisites: ["organizer"],
    unavailableReason: {
      en: "Requires a specific published storefront and booking validation fixes.",
      fr: "Nécessite une vitrine publiée spécifique et la finalisation des validations de rendez-vous.",
    },
  },
  {
    id: "menu_promotion",
    inventoryRef: "#26 Menu Promotion",
    mode: "link",
    title: { en: "Menu Promotion", fr: "Promotion de menu" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "store_promo_code",
    inventoryRef: "#27 Store Promo Code",
    mode: "link",
    title: { en: "Store Promo Code", fr: "Code promo boutique" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "invitation_page",
    inventoryRef: "#28 Invitation Page",
    mode: "link",
    title: { en: "Invitation Page", fr: "Page d'invitation" },
    summary: EVENTS_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "invitation_event"],
    targetHref: "/dashboard/events",
  },
  {
    id: "invited_guest",
    inventoryRef: "#29 Invited Guest",
    mode: "link",
    title: { en: "Invited Guest", fr: "Invité" },
    summary: EVENTS_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "invitation_event"],
    targetHref: "/dashboard/events",
  },
  {
    id: "guestbook_wish",
    inventoryRef: "#30 Guestbook Wish",
    mode: "unavailable",
    title: { en: "Guestbook Wish", fr: "Message du livre d'or" },
    summary: {
      en: "Guestbook wishes are submitted by invited guests from their personal invitation link.",
      fr: "Les messages du livre d'or sont envoyés par les invités depuis leur lien d'invitation personnel.",
    },
    prerequisites: ["invitation_event"],
    unavailableReason: {
      en: "Requires a personal guest invitation token link.",
      fr: "Nécessite un lien d'invitation personnel avec jeton.",
    },
  },
  {
    id: "staff_member",
    inventoryRef: "#31 Staff Member",
    mode: "link",
    title: { en: "Staff Member", fr: "Membre du personnel" },
    summary: BUSINESS_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "business"],
    targetHref: "/dashboard/businesses",
  },
  {
    id: "staff_role",
    inventoryRef: "#32 Staff Role & Assignment",
    mode: "link",
    title: { en: "Staff Role & Assignment", fr: "Rôle et affectation du personnel" },
    summary: BUSINESS_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "business"],
    targetHref: "/dashboard/businesses",
  },
  {
    id: "staff_invitation",
    inventoryRef: "#33 Staff Invitation",
    mode: "link",
    title: { en: "Staff Login Invitation", fr: "Invitation du personnel" },
    summary: BUSINESS_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "business"],
    targetHref: "/dashboard/businesses",
  },
  {
    id: "staff_shift",
    inventoryRef: "#34 Staff Shift",
    mode: "link",
    title: { en: "Staff Shift", fr: "Quart de travail" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer", "business"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "kitchen_cook_courier",
    inventoryRef: "#35 Kitchen / Cook / Display / Courier",
    mode: "link",
    title: { en: "Kitchen, Cook & Courier Setup", fr: "Cuisine, cuisinier et livreur" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer", "business"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "business_branch",
    inventoryRef: "#36 Business Branch",
    mode: "link",
    title: { en: "Business Branch", fr: "Succursale d'entreprise" },
    summary: BUSINESS_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "business"],
    targetHref: "/dashboard/businesses",
  },
  {
    id: "inventory_item_location_movement",
    inventoryRef: "#37 Inventory Item / Location / Movement",
    mode: "link",
    title: { en: "Inventory Item & Stock", fr: "Article et stock d'inventaire" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer", "business"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "business_table_qr",
    inventoryRef: "#38 Business Table & QR Code",
    mode: "link",
    title: { en: "Table & QR Code", fr: "Table et QR code" },
    summary: ORG_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "organizer", "business"],
    targetHref: "/dashboard/organizations",
  },
  {
    id: "event_team_invitation",
    inventoryRef: "#39 Event Team Invitation",
    mode: "link",
    title: { en: "Event Team Invitation", fr: "Invitation d'équipe d'événement" },
    summary: EVENTS_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "event"],
    targetHref: "/dashboard/events",
  },
  {
    id: "event_memories",
    inventoryRef: "#40 Event Memories & Guest Photo",
    mode: "link",
    title: { en: "Event Memories", fr: "Souvenirs d'événement" },
    summary: EVENTS_DASHBOARD_SUMMARY,
    prerequisites: ["auth", "event"],
    targetHref: "/dashboard/events",
  },
  {
    id: "fundraiser_comment",
    inventoryRef: "#41 Fundraiser Comment",
    mode: "unavailable",
    title: { en: "Fundraiser Comment", fr: "Commentaire de collecte" },
    summary: {
      en: "Comments are posted directly on a specific fundraiser page by verified donors.",
      fr: "Les commentaires sont publiés directement sur une page de collecte par les donateurs vérifiés.",
    },
    prerequisites: ["auth"],
    unavailableReason: {
      en: "Requires an existing fundraiser page and a verified donation.",
      fr: "Nécessite une page de collecte existante et un don vérifié.",
    },
  },
  {
    id: "review_and_delivery_rating",
    inventoryRef: "#42 Review & Delivery Order Rating",
    mode: "unavailable",
    title: { en: "Review & Delivery Rating", fr: "Avis et note de livraison" },
    summary: {
      en: "Reviews and order ratings are submitted on specific entity or order tracking pages.",
      fr: "Les avis et notes de livraison sont soumis sur des pages d'entité ou de suivi de commande spécifiques.",
    },
    prerequisites: ["auth"],
    unavailableReason: {
      en: "Requires an order tracking token or signed-in submission on a target entity.",
      fr: "Nécessite un jeton de suivi de commande ou une soumission authentifiée sur l'entité cible.",
    },
  },
  {
    id: "pos_items",
    inventoryRef: "#43 POS Items",
    mode: "unavailable",
    title: { en: "POS Items", fr: "Articles de point de vente" },
    summary: {
      en: "POS items are not built on the platform yet.",
      fr: "Les articles de point de vente ne sont pas encore disponibles sur la plateforme.",
    },
    prerequisites: ["auth", "organizer", "business"],
    unavailableReason: {
      en: "Feature not built yet.",
      fr: "Fonctionnalité pas encore construite.",
    },
  },
];

const ENTRY_BY_ID = new Map<string, VisitorCreatableEntry>(
  VISITOR_CREATABLE_REGISTRY.map((entry) => [entry.id, entry])
);

export function getVisitorCreatableEntry(id: string): VisitorCreatableEntry | null {
  return ENTRY_BY_ID.get(id) ?? null;
}

export function listVisitorCreatableEntries(): readonly VisitorCreatableEntry[] {
  return VISITOR_CREATABLE_REGISTRY;
}

export function listVisitorCreatableEntriesByMode(
  mode: VisitorEntryMode
): readonly VisitorCreatableEntry[] {
  return VISITOR_CREATABLE_REGISTRY.filter((entry) => entry.mode === mode);
}
