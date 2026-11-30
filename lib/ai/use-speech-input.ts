"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import {
  getSpeechRecognitionCtor,
  mapSpeechLocale,
  mergeTranscript,
  mapSpeechError,
  type SpeechRecognitionLike,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionErrorEventLike,
} from "./speech-input";

export type SpeechInputStatus = "idle" | "listening" | "error";

interface UseSpeechInputOptions {
  locale?: string | null;
  currentInput: string;
  onTranscriptChange: (nextInput: string) => void;
}

export function useSpeechInput({
  locale,
  currentInput,
  onTranscriptChange,
}: UseSpeechInputOptions) {
  const [supported, setSupported] = useState(false);
  const [status, setStatus] = useState<SpeechInputStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showPrivacyNote, setShowPrivacyNote] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const baseInputRef = useRef<string>("");
  const currentInputRef = useRef<string>(currentInput);
  const onTranscriptChangeRef = useRef(onTranscriptChange);
  const localeRef = useRef(locale);
  const errorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasUsedMicRef = useRef(false);

  useEffect(() => {
    currentInputRef.current = currentInput;
  }, [currentInput]);

  useEffect(() => {
    onTranscriptChangeRef.current = onTranscriptChange;
  }, [onTranscriptChange]);

  useEffect(() => {
    localeRef.current = locale;
  }, [locale]);

  useEffect(() => {
    setSupported(Boolean(getSpeechRecognitionCtor(window)));
  }, []);

  const clearErrorTimer = useCallback(() => {
    if (errorTimerRef.current) {
      clearTimeout(errorTimerRef.current);
      errorTimerRef.current = null;
    }
  }, []);

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      recognitionRef.current = null;
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.stop();
      } catch {
        // Ignore errors when stopping an already-ended recognition instance
      }
    }
    setStatus((prev) => (prev === "listening" ? "idle" : prev));
  }, []);

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor(window);
    if (!Ctor) return;

    clearErrorTimer();
    setErrorMessage(null);

    if (!hasUsedMicRef.current) {
      hasUsedMicRef.current = true;
      setShowPrivacyNote(true);
    }

    baseInputRef.current = currentInputRef.current;

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = mapSpeechLocale(localeRef.current);

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      let finalText = "";
      let interimText = "";
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        const piece = result?.[0]?.transcript ?? "";
        if (!piece) continue;
        if (result.isFinal) {
          finalText += (finalText ? " " : "") + piece.trim();
        } else {
          interimText += (interimText ? " " : "") + piece.trim();
        }
      }
      const merged = mergeTranscript(
        baseInputRef.current,
        finalText,
        interimText
      );
      onTranscriptChangeRef.current(merged);
    };

    rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (event?.error === "aborted") {
        recognitionRef.current = null;
        setStatus("idle");
        return;
      }
      const msg = mapSpeechError(event?.error, localeRef.current);
      recognitionRef.current = null;
      setStatus("error");
      setErrorMessage(msg);
      clearErrorTimer();
      errorTimerRef.current = setTimeout(() => {
        setErrorMessage(null);
        setStatus((prev) => (prev === "error" ? "idle" : prev));
      }, 4500);
    };

    rec.onend = () => {
      recognitionRef.current = null;
      setStatus((prev) => (prev === "listening" ? "idle" : prev));
    };

    recognitionRef.current = rec;
    try {
      rec.start();
      setStatus("listening");
    } catch {
      recognitionRef.current = null;
      setStatus("error");
      setErrorMessage(mapSpeechError("other", localeRef.current));
      clearErrorTimer();
      errorTimerRef.current = setTimeout(() => {
        setErrorMessage(null);
        setStatus("idle");
      }, 4500);
    }
  }, [clearErrorTimer]);

  const toggleListening = useCallback(() => {
    if (status === "listening") {
      stopListening();
    } else {
      startListening();
    }
  }, [status, startListening, stopListening]);

  // Stop on page hide and on unmount
  useEffect(() => {
    const handleVisibilityOrHide = () => {
      if (document.hidden) {
        stopListening();
      }
    };
    const handlePageHide = () => {
      stopListening();
    };
    document.addEventListener("visibilitychange", handleVisibilityOrHide);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrHide);
      window.removeEventListener("pagehide", handlePageHide);
      clearErrorTimer();
      stopListening();
    };
  }, [clearErrorTimer, stopListening]);

  return {
    supported,
    status,
    isListening: status === "listening",
    errorMessage,
    showPrivacyNote,
    toggleListening,
    stopListening,
  };
}
