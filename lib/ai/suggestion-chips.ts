/**
 * lib/ai/suggestion-chips.ts
 *
 * Commit 18b: Capability-driven EN/FR suggestion chips for the full-screen
 * Organizer AI Chat empty state.
 */

export type ChipLocale = "en" | "fr";
export type ChipMode = "send" | "prefill";

export interface SuggestionChipCapabilities {
  hasRentals?: boolean;
  hasMenu?: boolean;
  hasProducts?: boolean;
  hasServices?: boolean;
  hasWebsite?: boolean;
}

export interface SuggestionChip {
  id: string;
  label: string;
  prompt: string;
  mode: ChipMode;
}

export function resolveChipLocale(locale?: string | null): ChipLocale {
  return locale && locale.toLowerCase().startsWith("fr") ? "fr" : "en";
}

export function getSuggestionChips(
  caps: SuggestionChipCapabilities | null | undefined,
  locale?: string | null
): SuggestionChip[] {
  const loc = resolveChipLocale(locale);
  const isFr = loc === "fr";

  const addNoteChip: SuggestionChip = {
    id: "add-note",
    label: isFr ? "Ajouter une note" : "Add a note",
    prompt: isFr ? "Note que " : "Remember that ",
    mode: "prefill",
  };

  const hoursChip: SuggestionChip | null = caps?.hasWebsite
    ? {
        id: "update-hours",
        label: isFr ? "Modifier les horaires" : "Update hours",
        prompt: isFr ? "Modifie nos horaires d’ouverture pour " : "Set our opening hours on ",
        mode: "prefill",
      }
    : null;

  // 1. Rental business: fleet + bookings + notes (+ hours if website)
  if (caps?.hasRentals) {
    const chips: SuggestionChip[] = [
      {
        id: "fleet-summary",
        label: isFr ? "État de la flotte" : "Fleet summary",
        prompt: isFr
          ? "Donne-moi un résumé de notre flotte : combien de véhicules au total, disponibles, en cours d’utilisation et en maintenance ?"
          : "Give me an operational summary of our fleet: how many total vehicles do we have, how many are available, in use, and in maintenance?",
        mode: "send",
      },
      {
        id: "upcoming-bookings",
        label: isFr ? "Réservations à venir" : "Upcoming bookings",
        prompt: isFr
          ? "Quelles sont nos prochaines réservations de location confirmées et actives ?"
          : "What are our upcoming confirmed and active vehicle rental bookings?",
        mode: "send",
      },
      addNoteChip,
    ];
    if (hoursChip) chips.push(hoursChip);
    return chips;
  }

  // 2. Restaurant business: orders, menu, sold-out, price change (+ promo if products, + hours if website)
  if (caps?.hasMenu) {
    const chips: SuggestionChip[] = [
      {
        id: "recent-orders",
        label: isFr ? "Commandes récentes" : "Recent orders",
        prompt: isFr
          ? "Quelles sont nos dernières commandes récentes et leur statut actuel ?"
          : "What are our latest recent orders and their current status?",
        mode: "send",
      },
      {
        id: "check-menu",
        label: isFr ? "Voir le menu" : "Check menu",
        prompt: isFr
          ? "Recherche nos plats du menu et dis-moi ce qui est disponible ou épuisé."
          : "Search our menu items and tell me what is currently available or sold out.",
        mode: "send",
      },
      {
        id: "mark-sold-out",
        label: isFr ? "Marquer un plat épuisé" : "Mark item sold out",
        prompt: isFr ? "Marque " : "Mark ",
        mode: "prefill",
      },
      {
        id: "change-price",
        label: isFr ? "Modifier un prix" : "Change a price",
        prompt: isFr ? "Change le prix de " : "Change the price of ",
        mode: "prefill",
      },
    ];
    if (caps.hasProducts) {
      chips.push({
        id: "create-promo",
        label: isFr ? "Créer un code promo" : "Create promo code",
        prompt: isFr ? "Crée un code promo " : "Create a promo code ",
        mode: "prefill",
      });
    }
    if (hoursChip) chips.push(hoursChip);
    return chips;
  }

  // 3. Store business: orders, promo, notes (+ hours if website)
  if (caps?.hasProducts) {
    const chips: SuggestionChip[] = [
      {
        id: "recent-orders",
        label: isFr ? "Commandes récentes" : "Recent orders",
        prompt: isFr
          ? "Quelles sont nos dernières commandes récentes et leur statut actuel ?"
          : "What are our latest recent orders and their current status?",
        mode: "send",
      },
      {
        id: "create-promo",
        label: isFr ? "Créer un code promo" : "Create promo code",
        prompt: isFr ? "Crée un code promo " : "Create a promo code ",
        mode: "prefill",
      },
      addNoteChip,
    ];
    if (hoursChip) chips.push(hoursChip);
    return chips;
  }

  // 4. Service business: upcoming bookings, notes (+ hours if website)
  if (caps?.hasServices) {
    const chips: SuggestionChip[] = [
      {
        id: "service-bookings",
        label: isFr ? "Rendez-vous à venir" : "Upcoming bookings",
        prompt: isFr
          ? "Quelles sont nos prochaines réservations de services ?"
          : "What are our upcoming service bookings?",
        mode: "send",
      },
      addNoteChip,
    ];
    if (hoursChip) chips.push(hoursChip);
    return chips;
  }

  // 5. Unknown / generic fallback: only generic chips
  const chips: SuggestionChip[] = [
    {
      id: "business-summary",
      label: isFr ? "Résumé d’activité" : "Business summary",
      prompt: isFr
        ? "Donne-moi un résumé de notre activité et de nos indicateurs récents."
        : "Give me an overview summary of our business metrics and recent activity.",
      mode: "send",
    },
    addNoteChip,
  ];
  if (hoursChip) chips.push(hoursChip);
  return chips;
}
