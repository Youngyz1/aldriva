/**
 * lib/ai/knowledge-tab-strings.ts
 *
 * Commit 18c: EN/FR UI catalog and pure helpers for the Knowledge tab and AI
 * settings page.
 */

export type KTLocale = "en" | "fr";

export interface KnowledgeTabCatalog {
  settingsPageTitle: string;
  backToAssistant: string;
  aiSettingsLink: string;
  warningText: string;
  dismissWarning: string;
  sectionTitle: string;
  sectionDesc: string;
  searchPlaceholder: string;
  clearSearch: string;
  noSearchResults: string;
  addNote: string;
  addFirstNote: string;
  emptyTitle: string;
  emptyDesc: string;
  starterLabel: string;
  editNote: string;
  deleteNote: string;
  deleteConfirm: string;
  deleteFailed: string;
  noteActionsMenu: string;
  recentlyAdded: string;
  dialogEditTitle: string;
  dialogAddTitle: string;
  dialogDesc: string;
  noteTitleLabel: string;
  noteTitlePlaceholder: string;
  noteBodyLabel: string;
  noteBodyPlaceholder: string;
  guardNotice: string;
  invalidNoteData: string;
  updateFailed: string;
  createFailed: string;
  unexpectedError: string;
  cancel: string;
  saving: string;
  updateNote: string;
  createNote: string;
  profileTitle: string;
  profileDesc: string;
  readOnlyRole: string;
  whatBusinessDoesLabel: string;
  whatBusinessDoesPlaceholder: string;
  whatBusinessDoesHelp: string;
  locationLabel: string;
  locationPlaceholder: string;
  locationHelp: string;
  toneLabel: string;
  tonePlaceholder: string;
  toneHelp: string;
  contactRoutingLabel: string;
  contactRoutingPlaceholder: string;
  contactRoutingHelp: string;
  houseRulesLabel: string;
  houseRulesPlaceholder: string;
  houseRulesHelp: string;
  savingProfile: string;
  saveProfile: string;
  profileSaved: string;
  profileSaveFailed: string;
  profileUnexpectedError: string;
  settingsTitle: string;
  settingsDesc: string;
  readOnly: string;
  notOnFile: string;
  fieldName: string;
  fieldType: string;
  fieldTimezone: string;
  fieldCurrency: string;
  fieldAddress: string;
  fieldContact: string;
  fieldHours: string;
  fieldOfferings: string;
  emailPrefix: string;
  phonePrefix: string;
  websitePrefix: string;
}

export const KT: Record<KTLocale, KnowledgeTabCatalog> = {
  en: {
    settingsPageTitle: "AI Assistant Settings",
    backToAssistant: "Back to Assistant",
    aiSettingsLink: "Settings",
    warningText: "Keep notes general — no customer details, card numbers, or secrets.",
    dismissWarning: "Dismiss notice",
    sectionTitle: "Knowledge Notes",
    sectionDesc: "Short notes about your policies. The assistant reads them when it answers.",
    searchPlaceholder: "Search notes...",
    clearSearch: "Clear search",
    noSearchResults: "No notes match your search.",
    addNote: "Add Note",
    addFirstNote: "Add your first note",
    emptyTitle: "No knowledge notes yet",
    emptyDesc: "Add short notes on policies, deposits, or pickup instructions for your assistant.",
    starterLabel: "Common notes to add:",
    editNote: "Edit note",
    deleteNote: "Delete note",
    deleteConfirm: "Are you sure you want to delete this knowledge note?",
    deleteFailed: "Failed to delete note.",
    noteActionsMenu: "Note actions",
    recentlyAdded: "Recently added",
    dialogEditTitle: "Edit Knowledge Note",
    dialogAddTitle: "Add Knowledge Note",
    dialogDesc: "Short reference guidelines used by the assistant to answer customer and operational questions.",
    noteTitleLabel: "Note Title",
    noteTitlePlaceholder: "e.g. Cancellation policy",
    noteBodyLabel: "Note Body",
    noteBodyPlaceholder: "Describe the policy, rule, or guideline clearly...",
    guardNotice: "Do not include emails, phone numbers, card digits, or secret tokens.",
    invalidNoteData: "Invalid note data.",
    updateFailed: "Failed to update note.",
    createFailed: "Failed to create note.",
    unexpectedError: "An unexpected error occurred.",
    cancel: "Cancel",
    saving: "Saving...",
    updateNote: "Update Note",
    createNote: "Create Note",
    profileTitle: "Business Profile",
    profileDesc: "Core identity, tone, and rules. Always included in the assistant’s context.",
    readOnlyRole: "Read-only for your role",
    whatBusinessDoesLabel: "What your business does",
    whatBusinessDoesPlaceholder:
      "e.g. We are a boutique car rental service providing luxury SUVs and sedans for airport pickups and weekend trips.",
    whatBusinessDoesHelp: "Summarize your core products, services, or specialty in 1–2 sentences.",
    locationLabel: "Location",
    locationPlaceholder: "e.g. Terminal 2, Arrivals Hall, Zurich Airport",
    locationHelp: "Pickup desk, storefront address, or service region.",
    toneLabel: "Tone of voice",
    tonePlaceholder: "e.g. Warm, courteous, direct, and professional",
    toneHelp: "Guiding style for drafting customer announcements and replies.",
    contactRoutingLabel: "Contact routing",
    contactRoutingPlaceholder: "e.g. Roadside assistance: dispatch desk; Billing: finance team",
    contactRoutingHelp: "Internal department names or teams for specific inquiries.",
    houseRulesLabel: "House rules",
    houseRulesPlaceholder:
      "e.g. Minimum driver age is 21. No smoking inside vehicles. Pets must be in approved carriers.",
    houseRulesHelp: "General operating standards or customer conduct rules.",
    savingProfile: "Saving Profile...",
    saveProfile: "Save Profile",
    profileSaved: "Profile updated successfully.",
    profileSaveFailed: "Failed to save business profile.",
    profileUnexpectedError: "An unexpected error occurred while saving profile.",
    settingsTitle: "From your business settings",
    settingsDesc:
      "Live configuration loaded directly from your organization, business listing, and website records. These settings are authoritative and win over conflicting notes.",
    readOnly: "Read-only",
    notOnFile: "Not on file",
    fieldName: "Name",
    fieldType: "Type",
    fieldTimezone: "Timezone",
    fieldCurrency: "Currency",
    fieldAddress: "Address",
    fieldContact: "Contact",
    fieldHours: "Opening Hours",
    fieldOfferings: "Offerings & Capabilities",
    emailPrefix: "Email",
    phonePrefix: "Phone",
    websitePrefix: "Website",
  },
  fr: {
    settingsPageTitle: "Paramètres de l’assistant IA",
    backToAssistant: "Retour à l’assistant",
    aiSettingsLink: "Paramètres",
    warningText: "Gardez les notes générales — aucun détail client, numéro de carte ou secret.",
    dismissWarning: "Masquer l’avis",
    sectionTitle: "Notes de connaissances",
    sectionDesc: "Courtes notes sur vos politiques. L’assistant les lit lorsqu’il répond.",
    searchPlaceholder: "Rechercher des notes...",
    clearSearch: "Effacer la recherche",
    noSearchResults: "Aucune note ne correspond à votre recherche.",
    addNote: "Ajouter une note",
    addFirstNote: "Ajouter votre première note",
    emptyTitle: "Aucune note de connaissances",
    emptyDesc:
      "Ajoutez de courtes notes sur vos politiques, dépôts ou instructions de retrait pour votre assistant.",
    starterLabel: "Notes courantes à ajouter :",
    editNote: "Modifier la note",
    deleteNote: "Supprimer la note",
    deleteConfirm: "Voulez-vous vraiment supprimer cette note de connaissances ?",
    deleteFailed: "Échec de la suppression de la note.",
    noteActionsMenu: "Actions de la note",
    recentlyAdded: "Ajoutée récemment",
    dialogEditTitle: "Modifier la note",
    dialogAddTitle: "Ajouter une note",
    dialogDesc:
      "Courtes consignes de référence utilisées par l’assistant pour répondre aux questions clients et opérationnelles.",
    noteTitleLabel: "Titre de la note",
    noteTitlePlaceholder: "ex. Politique d’annulation",
    noteBodyLabel: "Contenu de la note",
    noteBodyPlaceholder: "Décrivez clairement la politique, règle ou consigne...",
    guardNotice: "N’incluez pas d’e-mails, numéros de téléphone, chiffres de carte ou jetons secrets.",
    invalidNoteData: "Données de note invalides.",
    updateFailed: "Échec de la mise à jour de la note.",
    createFailed: "Échec de la création de la note.",
    unexpectedError: "Une erreur inattendue est survenue.",
    cancel: "Annuler",
    saving: "Enregistrement...",
    updateNote: "Mettre à jour",
    createNote: "Créer la note",
    profileTitle: "Profil de l’entreprise",
    profileDesc: "Identité, ton et règles clés. Toujours inclus dans le contexte de l’assistant.",
    readOnlyRole: "Lecture seule pour votre rôle",
    whatBusinessDoesLabel: "Activité de votre entreprise",
    whatBusinessDoesPlaceholder:
      "ex. Nous sommes un service de location de voitures proposant des SUV et berlines pour les transferts aéroport et week-ends.",
    whatBusinessDoesHelp: "Résumez vos principaux produits, services ou spécialités en 1 à 2 phrases.",
    locationLabel: "Localisation",
    locationPlaceholder: "ex. Terminal 2, Hall des arrivées, Aéroport de Zurich",
    locationHelp: "Comptoir de retrait, adresse du magasin ou zone desservie.",
    toneLabel: "Ton de communication",
    tonePlaceholder: "ex. Chaleureux, courtois, direct et professionnel",
    toneHelp: "Style souhaité pour rédiger les annonces et réponses aux clients.",
    contactRoutingLabel: "Orientation des contacts",
    contactRoutingPlaceholder: "ex. Assistance routière : bureau de régulation ; Facturation : équipe finance",
    contactRoutingHelp: "Noms de services ou d’équipes internes pour des demandes spécifiques.",
    houseRulesLabel: "Règlement intérieur",
    houseRulesPlaceholder:
      "ex. Âge minimum du conducteur : 21 ans. Interdiction de fumer dans les véhicules. Animaux en cage homologuée.",
    houseRulesHelp: "Normes d’exploitation générales ou règles de conduite des clients.",
    savingProfile: "Enregistrement du profil...",
    saveProfile: "Enregistrer le profil",
    profileSaved: "Profil mis à jour avec succès.",
    profileSaveFailed: "Échec de l’enregistrement du profil.",
    profileUnexpectedError: "Une erreur inattendue est survenue lors de l’enregistrement.",
    settingsTitle: "Depuis les paramètres de votre entreprise",
    settingsDesc:
      "Configuration en direct issue de votre organisation, fiche et site web. Ces paramètres font foi en cas de conflit avec les notes.",
    readOnly: "Lecture seule",
    notOnFile: "Non renseigné",
    fieldName: "Nom",
    fieldType: "Type",
    fieldTimezone: "Fuseau horaire",
    fieldCurrency: "Devise",
    fieldAddress: "Adresse",
    fieldContact: "Contact",
    fieldHours: "Horaires d’ouverture",
    fieldOfferings: "Offres et fonctionnalités",
    emailPrefix: "E-mail",
    phonePrefix: "Téléphone",
    websitePrefix: "Site web",
  },
};

export function resolveKtLocale(locale?: string | null): KTLocale {
  return locale && locale.toLowerCase().startsWith("fr") ? "fr" : "en";
}

export function formatNotesCount(count: number, locale: KTLocale = "en"): string {
  return locale === "fr" ? `${count} sur 100 notes` : `${count} of 100 notes`;
}

export function filterKnowledgeNotes<T extends { title: string; body: string }>(
  notes: readonly T[],
  query: string
): T[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...notes];
  return notes.filter(
    (note) =>
      note.title.toLowerCase().includes(trimmed) ||
      note.body.toLowerCase().includes(trimmed)
  );
}
