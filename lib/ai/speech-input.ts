/**
 * lib/ai/speech-input.ts
 *
 * Commit 18e: Pure helpers for browser Web Speech API voice input.
 * Zero server dependencies, zero runtime browser globals required for unit tests.
 */

export type SpeechLocale = "en-US" | "fr-FR";

export type SpeechErrorCode =
  | "not-allowed"
  | "service-not-allowed"
  | "no-speech"
  | "audio-capture"
  | "network"
  | "aborted"
  | "other";

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  error?: string;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognitionCtor(
  win: unknown
): SpeechRecognitionCtor | null {
  if (!win || typeof win !== "object") return null;
  const candidate = win as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
  };
  if (typeof candidate.SpeechRecognition === "function") {
    return candidate.SpeechRecognition as SpeechRecognitionCtor;
  }
  if (typeof candidate.webkitSpeechRecognition === "function") {
    return candidate.webkitSpeechRecognition as SpeechRecognitionCtor;
  }
  return null;
}

export function mapSpeechLocale(locale?: string | null): SpeechLocale {
  return locale && locale.toLowerCase().startsWith("fr") ? "fr-FR" : "en-US";
}

export function mergeTranscript(
  existing: string,
  finalText: string,
  interimText: string
): string {
  const parts = [existing.trim(), finalText.trim(), interimText.trim()].filter(
    (part) => part.length > 0
  );
  return parts.join(" ");
}

export const SPEECH_ERROR_MESSAGES: Record<
  SpeechErrorCode,
  { en: string; fr: string }
> = {
  "not-allowed": {
    en: "Microphone access was denied.",
    fr: "L'accès au microphone a été refusé.",
  },
  "service-not-allowed": {
    en: "Speech service is not allowed in this browser.",
    fr: "Le service de dictée n'est pas autorisé dans ce navigateur.",
  },
  "no-speech": {
    en: "No speech was detected.",
    fr: "Aucune voix détectée.",
  },
  "audio-capture": {
    en: "No microphone was found.",
    fr: "Aucun microphone détecté.",
  },
  network: {
    en: "Network error during speech recognition.",
    fr: "Erreur réseau pendant la dictée vocale.",
  },
  aborted: {
    en: "Listening stopped.",
    fr: "Écoute arrêtée.",
  },
  other: {
    en: "Voice input could not be completed.",
    fr: "La saisie vocale n'a pas pu aboutir.",
  },
};

export function mapSpeechError(
  errorCode?: string | null,
  locale?: string | null
): string {
  const loc = locale && locale.toLowerCase().startsWith("fr") ? "fr" : "en";
  const normalized = (errorCode || "other") as SpeechErrorCode;
  const entry =
    SPEECH_ERROR_MESSAGES[normalized] ?? SPEECH_ERROR_MESSAGES.other;
  return entry[loc];
}
