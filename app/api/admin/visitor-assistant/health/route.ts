import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { isVisitorAssistantEnabled } from "@/lib/visitor-assistant/kill-switch";
import { getVisitorGeminiConfig } from "@/lib/visitor-assistant/provider";
import { getValidatedVisitorSessionSecret } from "@/lib/visitor-assistant/session";

export interface VisitorAssistantHealthPayload {
  env: {
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: boolean;
    TURNSTILE_SECRET_KEY: boolean;
    VISITOR_SESSION_SECRET: boolean;
    VISITOR_GEMINI_API_KEY: boolean;
    VISITOR_GEMINI_MODEL: boolean;
    SUPABASE_SERVICE_ROLE_KEY: boolean;
  };
  sessionSecretValid: boolean;
  providerConfigured: boolean;
  killSwitchEnabled: boolean;
  rpcs: {
    consumeVisitorSessionTurnCallable: boolean;
    reserveVisitorModelCallCallable: boolean;
  };
  publishedGuides: {
    en: number;
    fr: number;
  };
}

function isRpcHealthResponse(data: unknown, error: unknown): boolean {
  if (error || !data || typeof data !== "object" || Array.isArray(data)) {
    return false;
  }
  return "allowed" in data;
}

export async function GET() {
  if (!(await isAdmin())) {
    return NextResponse.json(
      { error: "Forbidden" },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  const env = {
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: Boolean(
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim()
    ),
    TURNSTILE_SECRET_KEY: Boolean(process.env.TURNSTILE_SECRET_KEY?.trim()),
    VISITOR_SESSION_SECRET: Boolean(process.env.VISITOR_SESSION_SECRET?.trim()),
    VISITOR_GEMINI_API_KEY: Boolean(process.env.VISITOR_GEMINI_API_KEY?.trim()),
    VISITOR_GEMINI_MODEL: Boolean(process.env.VISITOR_GEMINI_MODEL?.trim()),
    SUPABASE_SERVICE_ROLE_KEY: Boolean(
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
    ),
  };

  const sessionSecretValid = getValidatedVisitorSessionSecret().ok;
  const providerConfigured = getVisitorGeminiConfig() !== null;
  const killSwitchEnabled = await isVisitorAssistantEnabled().catch(() => false);

  let consumeCallable = false;
  let reserveCallable = false;
  let enCount = 0;
  let frCount = 0;

  try {
    const admin = createSupabaseAdmin();

    const [consumeRes, reserveRes, guidesRes] = await Promise.all([
      admin.rpc("consume_visitor_session_turn", {
        p_session_hash: "",
        p_max_messages: 0,
        p_ttl_seconds: 0,
      }),
      admin.rpc("reserve_visitor_model_call", {
        p_daily_cap: 0,
      }),
      admin
        .from("visitor_guides")
        .select("title_en, body_en, title_fr, body_fr")
        .eq("status", "published"),
    ]);

    consumeCallable = isRpcHealthResponse(consumeRes.data, consumeRes.error);
    reserveCallable = isRpcHealthResponse(reserveRes.data, reserveRes.error);

    if (!guidesRes.error && Array.isArray(guidesRes.data)) {
      for (const row of guidesRes.data) {
        const rec = row as {
          title_en?: string | null;
          body_en?: string | null;
          title_fr?: string | null;
          body_fr?: string | null;
        };
        if (rec.title_en?.trim() && rec.body_en?.trim()) {
          enCount += 1;
        }
        if (rec.title_fr?.trim() && rec.body_fr?.trim()) {
          frCount += 1;
        }
      }
    }
  } catch {
    consumeCallable = false;
    reserveCallable = false;
  }

  const payload: VisitorAssistantHealthPayload = {
    env,
    sessionSecretValid,
    providerConfigured,
    killSwitchEnabled,
    rpcs: {
      consumeVisitorSessionTurnCallable: consumeCallable,
      reserveVisitorModelCallCallable: reserveCallable,
    },
    publishedGuides: {
      en: enCount,
      fr: frCount,
    },
  };

  return NextResponse.json(payload, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}
