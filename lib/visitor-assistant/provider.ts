import "server-only";
import { GeminiProvider } from "@/lib/ai/providers/gemini";
import type { AIProvider } from "@/lib/ai/types";

export interface VisitorGeminiConfig {
  apiKey: string;
  model: string;
}

/**
 * Strictly resolves Visitor Assistant's isolated Gemini config.
 * Never falls back to GEMINI_API_KEY, GEMINI_MODEL, OPENROUTER_API_KEY,
 * AI_PROVIDER_DEFAULT, or any hardcoded model name.
 */
export function getVisitorGeminiConfig(): VisitorGeminiConfig | null {
  const apiKey = process.env.VISITOR_GEMINI_API_KEY?.trim() ?? "";
  const model = process.env.VISITOR_GEMINI_MODEL?.trim() ?? "";
  if (!apiKey || !model) {
    return null;
  }
  return { apiKey, model };
}

/**
 * Creates a GeminiProvider bound strictly to VISITOR_GEMINI_API_KEY and
 * VISITOR_GEMINI_MODEL. Returns null when either env var is missing so
 * GeminiProvider's constructor can never fall back to organizer/admin env vars.
 */
export function createVisitorGeminiProvider(): {
  provider: AIProvider;
  model: string;
} | null {
  const config = getVisitorGeminiConfig();
  if (!config) {
    return null;
  }
  return {
    provider: new GeminiProvider({ apiKey: config.apiKey, model: config.model }),
    model: config.model,
  };
}
