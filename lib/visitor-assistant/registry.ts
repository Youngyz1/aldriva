import {
  INVITATION_GUIDED_QUESTIONS,
  validateInvitationDraftInput,
} from "./invitation-schema";
import type { VisitorCreatableEntry, VisitorEntryMode } from "./types";

const ORG_LIST_UNAVAILABLE_REASON = {
  en: "Requires navigating from an existing organization's dashboard; not linked directly in the assistant yet.",
  fr: "Nécessite de naviguer depuis le tableau de bord d'une organisation existante ; pas encore lié directement dans l'assistant.",
};

const BUSINESS_LIST_UNAVAILABLE_REASON = {
  en: "Requires navigating from an existing business dashboard; not linked directly in the assistant yet.",
  fr: "Nécessite de naviguer depuis le tableau de bord d'une entreprise existante ; pas encore lié directement dans l'assistant.",
};

const EVENT_LIST_UNAVAILABLE_REASON = {
  en: "Requires navigating from an existing event dashboard; not linked directly in the assistant yet.",
  fr: "Nécessite de naviguer depuis le tableau de bord d'un événement existant ; pas encore lié directement dans l'assistant.",
};

const LIVE_DB_CHECK_UNAVAILABLE_REASON = {
  en: "Temporarily unavailable in the assistant pending live database write/RLS verification.",
  fr: "Temporairement indisponible dans l'assistant en attendant la vérification en base de données des droits d'écriture.",
};

/**
 * Complete registry covering all 43 items from docs/handoff/platform-creatable-inventory.md.
 * Only entries whose server-side write path, permissions, and safety are proven in repo code
 * without pending live DB checks or unverified multi-step list navigation are marked `guided` or `link`.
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
    targetHref: "/invitations/templates",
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
    mode: "unavailable",
    title: { en: "Fundraiser Campaign", fr: "Campagne de collecte de fonds" },
    summary: {
      en: "Fundraiser creation is temporarily unavailable in the assistant pending live database verification.",
      fr: "La création de collectes de fonds est temporairement indisponible dans l'assistant en attendant la vérification en base de données.",
    },
    prerequisites: ["auth"],
    unavailableReason: LIVE_DB_CHECK_UNAVAILABLE_REASON,
  },
  {
    id: "fundraiser_update",
    inventoryRef: "#6 Fundraiser Update",
    mode: "unavailable",
    title: { en: "Fundraiser Update", fr: "Actualité de collecte" },
    summary: {
      en: "Fundraiser updates are created inside an existing fundraiser's management screen.",
      fr: "Les actualités de collecte sont créées depuis l'écran de gestion d'une collecte existante.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: {
      en: "Requires navigating from an existing fundraiser's dashboard; not linked directly in the assistant yet.",
      fr: "Nécessite de naviguer depuis le tableau de bord d'une collecte existante ; pas encore lié directement dans l'assistant.",
    },
  },
  {
    id: "beneficiary",
    inventoryRef: "#7 Beneficiary",
    mode: "unavailable",
    title: { en: "Fundraiser Beneficiary", fr: "Bénéficiaire de collecte" },
    summary: {
      en: "Beneficiary resolution is tied to fundraiser creation, which is pending live database verification.",
      fr: "La création de bénéficiaire est liée à la création de collecte, en attente de vérification en base de données.",
    },
    prerequisites: ["auth"],
    unavailableReason: LIVE_DB_CHECK_UNAVAILABLE_REASON,
  },
  {
    id: "organizer",
    inventoryRef: "#8 Organizer / Organization",
    mode: "unavailable",
    title: { en: "Organization Profile", fr: "Profil d'organisation" },
    summary: {
      en: "Organization creation is temporarily unavailable in the assistant pending live database verification.",
      fr: "La création d'organisation est temporairement indisponible dans l'assistant en attendant la vérification en base de données.",
    },
    prerequisites: ["auth"],
    unavailableReason: LIVE_DB_CHECK_UNAVAILABLE_REASON,
  },
  {
    id: "business",
    inventoryRef: "#9 Business Listing",
    mode: "unavailable",
    title: { en: "Business Listing", fr: "Fiche entreprise" },
    summary: {
      en: "Business creation is temporarily unavailable in the assistant pending live database verification.",
      fr: "La création de fiche entreprise est temporairement indisponible dans l'assistant en attendant la vérification en base de données.",
    },
    prerequisites: ["auth"],
    unavailableReason: LIVE_DB_CHECK_UNAVAILABLE_REASON,
  },
  {
    id: "tenant_website",
    inventoryRef: "#10 Tenant Website",
    mode: "unavailable",
    title: { en: "Organization Website", fr: "Site web d'organisation" },
    summary: {
      en: "Website creation can require creating an organization first, which is temporarily unavailable in the assistant.",
      fr: "La création de site web peut nécessiter la création préalable d'une organisation, temporairement indisponible dans l'assistant.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: {
      en: "Website creation can redirect to organization creation, which is pending live database verification.",
      fr: "La création de site web peut rediriger vers la création d'organisation, en attente de vérification en base de données.",
    },
  },
  {
    id: "website_page",
    inventoryRef: "#11 Website Page",
    mode: "unavailable",
    title: { en: "Website Page", fr: "Page de site web" },
    summary: {
      en: "Website pages are added inside an organization's website builder.",
      fr: "Les pages de site web sont ajoutées dans l'éditeur de site d'une organisation.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "article",
    inventoryRef: "#12 Article / Blog Post",
    mode: "unavailable",
    title: { en: "Article / Blog Post", fr: "Article / Billet de blog" },
    summary: {
      en: "Article creation is temporarily unavailable in the assistant pending live database verification.",
      fr: "La création d'articles est temporairement indisponible dans l'assistant en attendant la vérification en base de données.",
    },
    prerequisites: ["auth"],
    unavailableReason: LIVE_DB_CHECK_UNAVAILABLE_REASON,
  },
  {
    id: "product",
    inventoryRef: "#13 Product",
    mode: "unavailable",
    title: { en: "Product (Physical or Digital)", fr: "Produit (physique ou numérique)" },
    summary: {
      en: "Product creation is temporarily unavailable in the assistant pending live database verification.",
      fr: "La création de produits est temporairement indisponible dans l'assistant en attendant la vérification en base de données.",
    },
    prerequisites: ["auth"],
    unavailableReason: LIVE_DB_CHECK_UNAVAILABLE_REASON,
  },
  {
    id: "menu_section",
    inventoryRef: "#14 Menu Section",
    mode: "unavailable",
    title: { en: "Menu Section", fr: "Section de menu" },
    summary: {
      en: "Menu sections are managed inside an organization's dashboard.",
      fr: "Les sections de menu sont gérées dans le tableau de bord d'une organisation.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "menu_item",
    inventoryRef: "#15 Menu Item",
    mode: "unavailable",
    title: { en: "Menu Item", fr: "Article de menu" },
    summary: {
      en: "Menu items are managed inside an organization's dashboard.",
      fr: "Les articles de menu sont gérés dans le tableau de bord d'une organisation.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "menu_option_group",
    inventoryRef: "#16 Menu Option Group / Option / Assignment",
    mode: "unavailable",
    title: { en: "Menu Option Group & Options", fr: "Groupes d'options et suppléments" },
    summary: {
      en: "Menu option groups are managed inside an organization's dashboard.",
      fr: "Les groupes d'options de menu sont gérés dans le tableau de bord d'une organisation.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "service",
    inventoryRef: "#17 Service",
    mode: "unavailable",
    title: { en: "Service", fr: "Service" },
    summary: {
      en: "Services are managed inside an organization's dashboard.",
      fr: "Les services sont gérés dans le tableau de bord d'une organisation.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "service_category",
    inventoryRef: "#18 Service Category",
    mode: "unavailable",
    title: { en: "Service Category", fr: "Catégorie de service" },
    summary: {
      en: "Service categories are managed inside an organization's dashboard.",
      fr: "Les catégories de service sont gérées dans le tableau de bord d'une organisation.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "service_tier",
    inventoryRef: "#19 Service Tier",
    mode: "unavailable",
    title: { en: "Service Tier", fr: "Formule de service" },
    summary: {
      en: "Service tiers are managed inside an organization's dashboard.",
      fr: "Les formules de service sont gérées dans le tableau de bord d'une organisation.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "vehicle_category",
    inventoryRef: "#20 Vehicle Category",
    mode: "unavailable",
    title: { en: "Vehicle Category", fr: "Catégorie de véhicule" },
    summary: {
      en: "Vehicle categories are managed inside an organization's fleet dashboard.",
      fr: "Les catégories de véhicules sont gérées dans le tableau de bord flotte d'une organisation.",
    },
    prerequisites: ["auth", "organizer", "business"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "vehicle",
    inventoryRef: "#21 Vehicle",
    mode: "unavailable",
    title: { en: "Rental Vehicle", fr: "Véhicule de location" },
    summary: {
      en: "Vehicles are managed inside an organization's fleet dashboard.",
      fr: "Les véhicules sont gérés dans le tableau de bord flotte d'une organisation.",
    },
    prerequisites: ["auth", "organizer", "business"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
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
    mode: "unavailable",
    title: { en: "Vehicle Maintenance Block", fr: "Blocage de maintenance véhicule" },
    summary: {
      en: "Maintenance blocks are managed inside an organization's fleet dashboard.",
      fr: "Les blocages de maintenance sont gérés dans le tableau de bord flotte d'une organisation.",
    },
    prerequisites: ["auth", "organizer", "business"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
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
    mode: "unavailable",
    title: { en: "Menu Promotion", fr: "Promotion de menu" },
    summary: {
      en: "Menu promotions are managed inside an organization's dashboard.",
      fr: "Les promotions de menu sont gérées dans le tableau de bord d'une organisation.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "store_promo_code",
    inventoryRef: "#27 Store Promo Code",
    mode: "unavailable",
    title: { en: "Store Promo Code", fr: "Code promo boutique" },
    summary: {
      en: "Store promo codes are managed inside an organization's dashboard.",
      fr: "Les codes promo boutique sont gérés dans le tableau de bord d'une organisation.",
    },
    prerequisites: ["auth", "organizer"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "invitation_page",
    inventoryRef: "#28 Invitation Page",
    mode: "unavailable",
    title: { en: "Invitation Page", fr: "Page d'invitation" },
    summary: {
      en: "Invitation pages are edited inside an existing invitation event's dashboard.",
      fr: "Les pages d'invitation sont modifiées dans le tableau de bord d'un événement sur invitation existant.",
    },
    prerequisites: ["auth", "invitation_event"],
    unavailableReason: EVENT_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "invited_guest",
    inventoryRef: "#29 Invited Guest",
    mode: "unavailable",
    title: { en: "Invited Guest", fr: "Invité" },
    summary: {
      en: "Guests are managed inside an existing invitation event's dashboard.",
      fr: "Les invités sont gérés dans le tableau de bord d'un événement sur invitation existant.",
    },
    prerequisites: ["auth", "invitation_event"],
    unavailableReason: EVENT_LIST_UNAVAILABLE_REASON,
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
    mode: "unavailable",
    title: { en: "Staff Member", fr: "Membre du personnel" },
    summary: {
      en: "Staff members are managed inside an existing business's dashboard.",
      fr: "Les membres du personnel sont gérés dans le tableau de bord d'une entreprise existante.",
    },
    prerequisites: ["auth", "business"],
    unavailableReason: BUSINESS_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "staff_role",
    inventoryRef: "#32 Staff Role & Assignment",
    mode: "unavailable",
    title: { en: "Staff Role & Assignment", fr: "Rôle et affectation du personnel" },
    summary: {
      en: "Staff roles are managed inside an existing business's dashboard.",
      fr: "Les rôles du personnel sont gérés dans le tableau de bord d'une entreprise existante.",
    },
    prerequisites: ["auth", "business"],
    unavailableReason: BUSINESS_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "staff_invitation",
    inventoryRef: "#33 Staff Invitation",
    mode: "unavailable",
    title: { en: "Staff Login Invitation", fr: "Invitation du personnel" },
    summary: {
      en: "Staff invitations are sent from an existing business's dashboard.",
      fr: "Les invitations du personnel sont envoyées depuis le tableau de bord d'une entreprise existante.",
    },
    prerequisites: ["auth", "business"],
    unavailableReason: BUSINESS_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "staff_shift",
    inventoryRef: "#34 Staff Shift",
    mode: "unavailable",
    title: { en: "Staff Shift", fr: "Quart de travail" },
    summary: {
      en: "Staff shifts are managed inside an organization's workforce roster.",
      fr: "Les quarts de travail sont gérés dans le planning d'une organisation.",
    },
    prerequisites: ["auth", "organizer", "business"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "kitchen_cook_courier",
    inventoryRef: "#35 Kitchen / Cook / Display / Courier",
    mode: "unavailable",
    title: { en: "Kitchen, Cook & Courier Setup", fr: "Cuisine, cuisinier et livreur" },
    summary: {
      en: "Kitchen and courier operations are managed inside an organization's dashboard.",
      fr: "La cuisine et les livreurs sont gérés dans le tableau de bord d'une organisation.",
    },
    prerequisites: ["auth", "organizer", "business"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "business_branch",
    inventoryRef: "#36 Business Branch",
    mode: "unavailable",
    title: { en: "Business Branch", fr: "Succursale d'entreprise" },
    summary: {
      en: "Business branches are managed inside an existing business's dashboard.",
      fr: "Les succursales sont gérées dans le tableau de bord d'une entreprise existante.",
    },
    prerequisites: ["auth", "business"],
    unavailableReason: BUSINESS_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "inventory_item_location_movement",
    inventoryRef: "#37 Inventory Item / Location / Movement",
    mode: "unavailable",
    title: { en: "Inventory Item & Stock", fr: "Article et stock d'inventaire" },
    summary: {
      en: "Inventory items and stock movements are managed inside an organization's dashboard.",
      fr: "Les articles et mouvements de stock sont gérés dans le tableau de bord d'une organisation.",
    },
    prerequisites: ["auth", "organizer", "business"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "business_table_qr",
    inventoryRef: "#38 Business Table & QR Code",
    mode: "unavailable",
    title: { en: "Table & QR Code", fr: "Table et QR code" },
    summary: {
      en: "Tables and QR codes are managed inside an organization's dashboard.",
      fr: "Les tables et QR codes sont gérés dans le tableau de bord d'une organisation.",
    },
    prerequisites: ["auth", "organizer", "business"],
    unavailableReason: ORG_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "event_team_invitation",
    inventoryRef: "#39 Event Team Invitation",
    mode: "unavailable",
    title: { en: "Event Team Invitation", fr: "Invitation d'équipe d'événement" },
    summary: {
      en: "Event team invitations are sent from an existing event's dashboard.",
      fr: "Les invitations d'équipe d'événement sont envoyées depuis le tableau de bord d'un événement existant.",
    },
    prerequisites: ["auth", "event"],
    unavailableReason: EVENT_LIST_UNAVAILABLE_REASON,
  },
  {
    id: "event_memories",
    inventoryRef: "#40 Event Memories & Guest Photo",
    mode: "unavailable",
    title: { en: "Event Memories", fr: "Souvenirs d'événement" },
    summary: {
      en: "Event memories are configured inside an existing event's dashboard.",
      fr: "Les souvenirs d'événement sont configurés dans le tableau de bord d'un événement existant.",
    },
    prerequisites: ["auth", "event"],
    unavailableReason: EVENT_LIST_UNAVAILABLE_REASON,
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
