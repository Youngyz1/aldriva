"use client";

import { IconMicrophone } from "@tabler/icons-react";

interface VoiceInputButtonProps {
  supported: boolean;
  isListening: boolean;
  disabled?: boolean;
  locale?: string | null;
  onToggle: () => void;
}

export default function VoiceInputButton({
  supported,
  isListening,
  disabled = false,
  locale = "en",
  onToggle,
}: VoiceInputButtonProps) {
  if (!supported) return null;

  const isFr = Boolean(locale && locale.toLowerCase().startsWith("fr"));
  const listeningLabel = isFr ? "Écoute en cours..." : "Listening...";
  const idleLabel = isFr ? "Microphone" : "Microphone";

  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled && !isListening}
      aria-label={isListening ? listeningLabel : idleLabel}
      aria-pressed={isListening}
      title={isListening ? listeningLabel : idleLabel}
      className={`inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors disabled:opacity-40 ${
        isListening
          ? "bg-primary/15 text-primary"
          : "text-muted-foreground hover:bg-muted hover:text-foreground"
      }`}
    >
      <IconMicrophone
        className={`h-4 w-4 ${isListening ? "animate-pulse" : ""}`}
      />
      {isListening && <span>{listeningLabel}</span>}
    </button>
  );
}
