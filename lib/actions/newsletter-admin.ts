"use server";

import { Resend } from "resend";
import { getCurrentUser, isAdmin } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { getSiteUrl } from "@/lib/site-url";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  getNewsletterFromAddress,
  isResendSegmentConfigured,
  readNewsletterIdentity,
  syncConfirmedSubscribersToResend,
} from "@/lib/newsletter";
import {
  buildBroadcastHtml,
  buildBroadcastText,
  isHttpsUrl,
  NEWSLETTER_LAYOUTS,
  newsletterCompleteLanguages,
  newsletterContentHash,
  type NewsletterLanguage,
  type NewsletterLayout,
} from "@/lib/newsletter-rules.mjs";

export type NewsletterComposerInput = {
  layout: NewsletterLayout;
  subjectEn: string;
  subjectFr: string;
  bodyEn: string;
  bodyFr: string;
  buttonTextEn: string;
  buttonTextFr: string;
  buttonUrlEn: string;
  buttonUrlFr: string;
  imageUrl: string;
  imageDescriptionEn: string;
  imageDescriptionFr: string;
  senderNameEn: string;
  senderNameFr: string;
};

export type NewsletterRecipientCounts = {
  en: number;
  fr: number;
  total: number;
};

type AdminOk<T> = { ok: true } & T;
type AdminError = { ok: false; error: string };
type AdminResult<T> = AdminOk<T> | AdminError;

const MAX_SUBJECT = 180;
const MAX_BODY = 20_000;

function clean(value: unknown): string {
  return typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
}

function validateComposer(input: NewsletterComposerInput):
  | { ok: true; value: Required<NewsletterComposerInput>; languages: NewsletterLanguage[] }
  | { ok: false; error: string } {
  const layout = NEWSLETTER_LAYOUTS.includes(input.layout)
    ? input.layout
    : "announcement";
  const subjectEn = clean(input.subjectEn);
  const subjectFr = clean(input.subjectFr);
  const bodyEn = clean(input.bodyEn);
  const bodyFr = clean(input.bodyFr);
  const buttonTextEn = clean(input.buttonTextEn);
  const buttonTextFr = clean(input.buttonTextFr);
  const buttonUrlEn = clean(input.buttonUrlEn);
  const buttonUrlFr = clean(input.buttonUrlFr);
  const senderNameEn = clean(input.senderNameEn);
  const senderNameFr = clean(input.senderNameFr);
  const imageUrl = clean(input.imageUrl);
  const imageDescriptionEn = clean(input.imageDescriptionEn);
  const imageDescriptionFr = clean(input.imageDescriptionFr);

  const languages = newsletterCompleteLanguages({
    subjectEn,
    subjectFr,
    bodyEn,
    bodyFr,
  });
  if (languages.length === 0) {
    return { ok: false, error: "Add a subject and message in at least one language." };
  }

  for (const language of languages) {
    const subject = language === "fr" ? subjectFr : subjectEn;
    const body = language === "fr" ? bodyFr : bodyEn;
    if (!subject || !body) continue;
    if (layout === "announcement" || layout === "spotlight") {
      const buttonText = language === "fr" ? buttonTextFr : buttonTextEn;
      const buttonUrl = language === "fr" ? buttonUrlFr : buttonUrlEn;
      if (!buttonText || !buttonUrl) {
        return {
          ok: false,
          error:
            "Add a button label and link for each language before sending.",
        };
      }
      if (!isHttpsUrl(buttonUrl)) {
        return {
          ok: false,
          error: "Button links must use https.",
        };
      }
    } else if (layout === "letter") {
      const senderName = language === "fr" ? senderNameFr : senderNameEn;
      if (!senderName) {
        return {
          ok: false,
          error: "Add a sender name for each language before sending.",
        };
      }
    }
  }

  if (imageUrl && !isHttpsUrl(imageUrl)) {
    return { ok: false, error: "The image link must use https." };
  }

  if (
    [subjectEn, subjectFr].some((subject) => subject.length > MAX_SUBJECT)
  ) {
    return { ok: false, error: `Subjects must be ${MAX_SUBJECT} characters or fewer.` };
  }
  if ([bodyEn, bodyFr].some((body) => body.length > MAX_BODY)) {
    return { ok: false, error: `Messages must be ${MAX_BODY.toLocaleString()} characters or fewer.` };
  }
  return {
    ok: true,
    value: {
      layout,
      subjectEn,
      subjectFr,
      bodyEn,
      bodyFr,
      buttonTextEn,
      buttonTextFr,
      buttonUrlEn,
      buttonUrlFr,
      imageUrl,
      imageDescriptionEn,
      imageDescriptionFr,
      senderNameEn,
      senderNameFr,
    },
    languages,
  };
}

async function guardAdmin(rateLimitName?: "newsletterAdminTest" | "newsletterAdminSend") {
  if (!(await isAdmin())) return { ok: false as const, error: "Forbidden." };
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, error: "Sign in again." };

  if (rateLimitName) {
    const result = await checkRateLimit(rateLimitName, `user:${user.id}`);
    if (!result.allowed) {
      return { ok: false as const, error: "Too many newsletter actions. Try again later." };
    }
  }
  return { ok: true as const, user };
}

async function confirmedCounts(): Promise<
  { ok: true; counts: NewsletterRecipientCounts } | { ok: false; error: string }
> {
  const admin = createSupabaseAdmin();
  const count = async (language: NewsletterLanguage) => {
    const { count: value, error } = await admin
      .from("newsletter_subscribers")
      .select("id", { count: "exact", head: true })
      .eq("status", "confirmed")
      .eq("language", language);
    if (error) throw error;
    return value ?? 0;
  };

  try {
    const [en, fr] = await Promise.all([count("en"), count("fr")]);
    return { ok: true, counts: { en, fr, total: en + fr } };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? `Could not read subscribers: ${error.message}`
          : "Could not read subscribers.",
    };
  }
}

/**
 * Step one of sending: the UI must show this number and get an explicit
 * confirmation before sendNewsletterBroadcast is called.
 */
export async function getNewsletterRecipientCounts(): Promise<
  AdminResult<{ counts: NewsletterRecipientCounts }>
> {
  const guard = await guardAdmin();
  if (!guard.ok) return guard;

  const result = await confirmedCounts();
  if (!result.ok) return result;
  return { ok: true, counts: result.counts };
}

export async function sendNewsletterTest(
  input: NewsletterComposerInput
): Promise<AdminResult<{ sentTo: string; languages: NewsletterLanguage[] }>> {
  const guard = await guardAdmin("newsletterAdminTest");
  if (!guard.ok) return guard;

  const validated = validateComposer(input);
  if (!validated.ok) return validated;

  const to = guard.user.email;
  if (!to) return { ok: false, error: "Your admin account has no email address." };

  const apiKey = process.env.RESEND_API_KEY;
  const from = getNewsletterFromAddress();
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not configured." };
  if (!from) return { ok: false, error: "RESEND_NEWSLETTER_FROM is not configured." };

  const identity = await readNewsletterIdentity();
  if (!identity.configured) {
    return {
      ok: false,
      error:
        "Set the newsletter business name and postal address in Admin → Settings before sending.",
    };
  }

  const resend = new Resend(apiKey);
  const siteUrl = getSiteUrl();

  for (const language of validated.languages) {
    const subject = language === "fr" ? validated.value.subjectFr : validated.value.subjectEn;
    const body = language === "fr" ? validated.value.bodyFr : validated.value.bodyEn;
    const built = buildBroadcastHtml({
      language,
      layout: validated.value.layout,
      subject,
      body,
      buttonText:
        language === "fr" ? validated.value.buttonTextFr : validated.value.buttonTextEn,
      buttonUrl:
        language === "fr" ? validated.value.buttonUrlFr : validated.value.buttonUrlEn,
      imageUrl: validated.value.imageUrl,
      imageDescription:
        language === "fr"
          ? validated.value.imageDescriptionFr
          : validated.value.imageDescriptionEn,
      senderName:
        language === "fr" ? validated.value.senderNameFr : validated.value.senderNameEn,
      siteUrl,
      businessName: identity.businessName,
      postalAddress: identity.postalAddress,
      // Test emails are not broadcasts, so the Resend placeholder would show
      // literally. Point at the privacy section that explains the newsletter.
      unsubscribeUrl: `${siteUrl}/privacy#newsletter-and-email-updates`,
    });
    if (!built) return { ok: false, error: "Could not build the test email." };
    const plain = buildBroadcastText({
      language,
      layout: validated.value.layout,
      subject,
      body,
      buttonText:
        language === "fr" ? validated.value.buttonTextFr : validated.value.buttonTextEn,
      buttonUrl:
        language === "fr" ? validated.value.buttonUrlFr : validated.value.buttonUrlEn,
      imageUrl: validated.value.imageUrl,
      imageDescription:
        language === "fr"
          ? validated.value.imageDescriptionFr
          : validated.value.imageDescriptionEn,
      senderName:
        language === "fr" ? validated.value.senderNameFr : validated.value.senderNameEn,
      businessName: identity.businessName,
      postalAddress: identity.postalAddress,
      unsubscribeUrl: `${siteUrl}/privacy#newsletter-and-email-updates`,
    });

    const { error } = await resend.emails.send({
      from,
      to,
      subject: `[TEST ${language.toUpperCase()}] ${subject}`,
      html: built.html,
      text: plain?.text,
    });
    if (error) {
      console.error("[newsletter] test send failed:", error.name, error.message);
      return { ok: false, error: "Could not send the test email. Check the Resend configuration." };
    }
  }

  return { ok: true, sentTo: to, languages: validated.languages };
}

/**
 * Step two: send to Resend Broadcasts, one broadcast per language segment.
 * content_hash is unique in newsletter_sends, so identical copy can never be
 * sent twice; a partial failure retries only languages that have not sent.
 */
export async function sendNewsletterBroadcast(
  input: NewsletterComposerInput,
  expected: NewsletterRecipientCounts
): Promise<
  AdminResult<{
    counts: NewsletterRecipientCounts;
    sentLanguages: NewsletterLanguage[];
  }>
> {
  const guard = await guardAdmin("newsletterAdminSend");
  if (!guard.ok) return guard;

  const validated = validateComposer(input);
  if (!validated.ok) return validated;

  const apiKey = process.env.RESEND_API_KEY;
  const from = getNewsletterFromAddress();
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not configured." };
  if (!from) return { ok: false, error: "RESEND_NEWSLETTER_FROM is not configured." };

  const identity = await readNewsletterIdentity();
  if (!identity.configured) {
    return {
      ok: false,
      error:
        "Set the newsletter business name and postal address in Admin → Settings before sending.",
    };
  }

  const countsResult = await confirmedCounts();
  if (!countsResult.ok) return countsResult;
  const { counts } = countsResult;

  for (const language of validated.languages) {
    if (
      Number(expected?.[language]) !== counts[language]
    ) {
      return {
        ok: false,
        error:
          "The confirmed recipient count changed. Review the new count and confirm again.",
      };
    }
  }

  for (const language of validated.languages) {
    if (!isResendSegmentConfigured(language)) {
      return {
        ok: false,
        error:
          language === "fr"
            ? "Add RESEND_NEWSLETTER_SEGMENT_FR_ID before sending."
            : "Add RESEND_NEWSLETTER_SEGMENT_EN_ID before sending.",
      };
    }
  }

  const admin = createSupabaseAdmin();
  const contentHash = newsletterContentHash(validated.value);

  type SendRecord = {
    id: string;
    status: "sending" | "sent" | "partial" | "failed";
    sent_languages: string[] | null;
    broadcast_ids: Record<string, string> | null;
    recipient_counts: Record<string, number> | null;
  };

  let record: SendRecord | null = null;

  const { data: existing, error: existingError } = await admin
    .from("newsletter_sends")
    .select("id, status, sent_languages, broadcast_ids, recipient_counts")
    .eq("content_hash", contentHash)
    .maybeSingle();

  if (existingError) {
    return { ok: false, error: `Could not check send history: ${existingError.message}` };
  }

  if (existing) {
    record = existing as SendRecord;
    if (record?.status === "sent") {
      return {
        ok: false,
        error: "This exact newsletter has already been sent. Change the copy to send a new one.",
      };
    }
  } else {
    const { data: inserted, error: insertError } = await admin
      .from("newsletter_sends")
      .insert({
        content_hash: contentHash,
        subject_en: validated.value.subjectEn,
        subject_fr: validated.value.subjectFr,
        body_en: validated.value.bodyEn,
        body_fr: validated.value.bodyFr,
        status: "sending",
        recipient_counts: counts,
        created_by: guard.user.id,
      })
      .select("id, status, sent_languages, broadcast_ids, recipient_counts")
      .single();

    if (insertError) {
      if (insertError.code === "23505") {
        return {
          ok: false,
          error: "This exact newsletter is already being sent or has been sent.",
        };
      }
      return { ok: false, error: `Could not create the send log: ${insertError.message}` };
    }
    record = inserted as SendRecord;
  }

  if (!record) return { ok: false, error: "Could not create the send log." };

  const resend = new Resend(apiKey);
  const siteUrl = getSiteUrl();
  const sentLanguages = new Set<string>(
    Array.isArray(record.sent_languages) ? record.sent_languages : []
  );
  const broadcastIds: Record<string, string> = {
    ...(record.broadcast_ids ?? {}),
  };
  const errors: string[] = [];

  for (const language of validated.languages) {
    if (counts[language] <= 0 || sentLanguages.has(language)) continue;

    const sync = await syncConfirmedSubscribersToResend(language);
    if (sync.failed > 0 || sync.synced !== counts[language]) {
      errors.push(
        `${language.toUpperCase()}: Resend sync incomplete (${sync.synced}/${counts[language]})${sync.firstError ? ` — ${sync.firstError}` : ""}. Nothing was sent for this language.`
      );
      continue;
    }

    const built = buildBroadcastHtml({
      language,
      layout: validated.value.layout,
      subject:
        language === "fr" ? validated.value.subjectFr : validated.value.subjectEn,
      body: language === "fr" ? validated.value.bodyFr : validated.value.bodyEn,
      buttonText:
        language === "fr" ? validated.value.buttonTextFr : validated.value.buttonTextEn,
      buttonUrl:
        language === "fr" ? validated.value.buttonUrlFr : validated.value.buttonUrlEn,
      imageUrl: validated.value.imageUrl,
      imageDescription:
        language === "fr"
          ? validated.value.imageDescriptionFr
          : validated.value.imageDescriptionEn,
      senderName:
        language === "fr" ? validated.value.senderNameFr : validated.value.senderNameEn,
      siteUrl,
      businessName: identity.businessName,
      postalAddress: identity.postalAddress,
      unsubscribeUrl: "{{{RESEND_UNSUBSCRIBE_URL}}}",
    });
    if (!built) {
      errors.push(`${language.toUpperCase()}: could not build the email.`);
      continue;
    }

    const plain = buildBroadcastText({
      language,
      layout: validated.value.layout,
      subject:
        language === "fr" ? validated.value.subjectFr : validated.value.subjectEn,
      body: language === "fr" ? validated.value.bodyFr : validated.value.bodyEn,
      buttonText:
        language === "fr" ? validated.value.buttonTextFr : validated.value.buttonTextEn,
      buttonUrl:
        language === "fr" ? validated.value.buttonUrlFr : validated.value.buttonUrlEn,
      imageUrl: validated.value.imageUrl,
      imageDescription:
        language === "fr"
          ? validated.value.imageDescriptionFr
          : validated.value.imageDescriptionEn,
      senderName:
        language === "fr" ? validated.value.senderNameFr : validated.value.senderNameEn,
      businessName: identity.businessName,
      postalAddress: identity.postalAddress,
      unsubscribeUrl: "{{{RESEND_UNSUBSCRIBE_URL}}}",
    });

    const segmentId =
      language === "fr"
        ? process.env.RESEND_NEWSLETTER_SEGMENT_FR_ID!.trim()
        : process.env.RESEND_NEWSLETTER_SEGMENT_EN_ID!.trim();

    const { data: broadcast, error: broadcastError } = await resend.broadcasts.create(
      {
        segmentId,
        from,
        subject: language === "fr" ? validated.value.subjectFr : validated.value.subjectEn,
        html: built.html,
        text: plain?.text,
        name: `Aldriva newsletter — ${language.toUpperCase()} — ${new Date().toISOString().slice(0, 10)}`,
        send: true,
      },
      { headers: { "Idempotency-Key": `newsletter-${contentHash}-${language}` } }
    );

    if (broadcastError || !broadcast) {
      errors.push(
        `${language.toUpperCase()}: ${broadcastError?.name ?? "send failed"} — ${broadcastError?.message ?? "unknown error"}`
      );
      continue;
    }

    // Persist each success immediately, before the next language, so a crash
    // cannot lead to a completed language being sent again.
    sentLanguages.add(language);
    broadcastIds[language] = broadcast.id;
    const { error: updateError } = await admin
      .from("newsletter_sends")
      .update({
        sent_languages: Array.from(sentLanguages),
        broadcast_ids: broadcastIds,
        status: "partial",
      })
      .eq("id", record.id);
    if (updateError) {
      // The broadcast went out; surface it rather than pretending nothing sent.
      errors.push(
        `${language.toUpperCase()}: sent, but the send log could not be updated (${updateError.message}).`
      );
    }
  }

  const targetLanguages = validated.languages.filter((language) => counts[language] > 0);
  const allSent = targetLanguages.length > 0 && targetLanguages.every((language) => sentLanguages.has(language));
  const finalStatus = allSent ? "sent" : sentLanguages.size > 0 ? "partial" : "failed";

  const { error: finalUpdateError } = await admin
    .from("newsletter_sends")
    .update({
      sent_languages: Array.from(sentLanguages),
      broadcast_ids: broadcastIds,
      status: finalStatus,
      recipient_counts: counts,
      error: errors.length ? errors.join(" | ").slice(0, 2000) : null,
      sent_at: allSent ? new Date().toISOString() : null,
    })
    .eq("id", record.id);

  if (finalUpdateError) {
    errors.push(`Send log update failed: ${finalUpdateError.message}`);
  }

  if (errors.length > 0 && !allSent) {
    return { ok: false, error: errors.join(" ") };
  }

  return {
    ok: true,
    counts,
    sentLanguages: Array.from(sentLanguages) as NewsletterLanguage[],
  };
}
