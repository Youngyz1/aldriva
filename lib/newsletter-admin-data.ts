import "server-only";

import { createSupabaseAdmin } from "@/lib/supabase-admin";
import type { NewsletterLanguage } from "@/lib/newsletter-rules.mjs";

export type NewsletterSubscriberRow = {
  id: string;
  email: string;
  language: NewsletterLanguage;
  status: "pending" | "confirmed" | "unsubscribed";
  source: "footer" | "articles";
  consent_at: string | null;
  created_at: string;
};

export type NewsletterSendRow = {
  id: string;
  status: "sending" | "sent" | "partial" | "failed";
  sent_languages: string[];
  recipient_counts: Record<string, number> | null;
  created_at: string;
  sent_at: string | null;
};

export type NewsletterAdminData = {
  counts: {
    confirmedEn: number;
    confirmedFr: number;
    pending: number;
    unsubscribed: number;
    total: number;
  };
  subscribers: NewsletterSubscriberRow[];
  recentSends: NewsletterSendRow[];
  schemaReady: boolean;
  schemaError: string | null;
};

/**
 * Read-only admin overview. The subscribers table is service-role only, so
 * this always uses the admin client. A missing table (migration not applied)
 * is reported instead of throwing, so the admin page still renders.
 */
export async function loadNewsletterAdminData(): Promise<NewsletterAdminData> {
  const admin = createSupabaseAdmin();

  const count = async (language?: NewsletterLanguage, status = "confirmed") => {
    let query = admin
      .from("newsletter_subscribers")
      .select("id", { count: "exact", head: true })
      .eq("status", status);
    if (language) query = query.eq("language", language);
    const { count: value, error } = await query;
    if (error) throw error;
    return value ?? 0;
  };

  try {
    const [
      confirmedEn,
      confirmedFr,
      pending,
      unsubscribed,
      totalResult,
      subscribersResult,
      sendsResult,
    ] = await Promise.all([
      count("en"),
      count("fr"),
      count(undefined, "pending"),
      count(undefined, "unsubscribed"),
      admin.from("newsletter_subscribers").select("id", { count: "exact", head: true }),
      admin
        .from("newsletter_subscribers")
        .select("id, email, language, status, source, consent_at, created_at")
        .order("created_at", { ascending: false })
        .limit(100),
      admin
        .from("newsletter_sends")
        .select("id, status, sent_languages, recipient_counts, created_at, sent_at")
        .order("created_at", { ascending: false })
        .limit(5),
    ]);

    if (totalResult.error) throw totalResult.error;
    if (subscribersResult.error) throw subscribersResult.error;

    return {
      counts: {
        confirmedEn,
        confirmedFr,
        pending,
        unsubscribed,
        total: totalResult.count ?? 0,
      },
      subscribers: (subscribersResult.data ?? []) as NewsletterSubscriberRow[],
      recentSends: sendsResult.error
        ? []
        : ((sendsResult.data ?? []) as NewsletterSendRow[]),
      schemaReady: true,
      schemaError: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Subscriber data unavailable.";
    return {
      counts: {
        confirmedEn: 0,
        confirmedFr: 0,
        pending: 0,
        unsubscribed: 0,
        total: 0,
      },
      subscribers: [],
      recentSends: [],
      schemaReady: false,
      schemaError: message,
    };
  }
}
