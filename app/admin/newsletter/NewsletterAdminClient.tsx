"use client";

import React, { useState } from "react";
import {
  IconSend as Send,
  IconMailForward as MailForward,
  IconLoader2 as Loader,
  IconMail as Mail,
  IconPhoto as Photo,
  IconUser as User,
} from "@tabler/icons-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  getNewsletterRecipientCounts,
  sendNewsletterBroadcast,
  sendNewsletterTest,
  type NewsletterComposerInput,
  type NewsletterRecipientCounts,
} from "@/lib/actions/newsletter-admin";
import { NEWSLETTER_LAYOUTS } from "@/lib/newsletter-rules.mjs";

const LAYOUT_LABEL: Record<string, string> = {
  announcement: "Announcement",
  spotlight: "Spotlight",
  letter: "Letter",
};

const LAYOUT_HINT: Record<string, string> = {
  announcement: "Headline, text, one button.",
  spotlight: "Image on top, short text, one button.",
  letter: "Plain text from a named sender.",
};

const LAYOUT_ICON: Record<string, React.ElementType> = {
  announcement: Mail,
  spotlight: Photo,
  letter: User,
};

const EMPTY: NewsletterComposerInput = {
  layout: "announcement",
  subjectEn: "",
  subjectFr: "",
  bodyEn: "",
  bodyFr: "",
  buttonTextEn: "",
  buttonTextFr: "",
  buttonUrlEn: "",
  buttonUrlFr: "",
  imageUrl: "",
  imageDescriptionEn: "",
  imageDescriptionFr: "",
  senderNameEn: "",
  senderNameFr: "",
};

type Busy = "idle" | "test" | "count" | "send";
type Notice = { tone: "ok" | "error"; text: string } | null;

type Readiness = {
  identityConfigured: boolean;
  resendConfigured: boolean;
  fromConfigured: boolean;
  segmentEn: boolean;
  segmentFr: boolean;
};

const fieldClass =
  "w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-sm font-medium text-zinc-950 outline-none transition placeholder:text-zinc-400 focus:border-orange-500 focus:ring-2 focus:ring-orange-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-white";

export default function NewsletterAdminClient({
  counts,
  readiness,
  businessName,
  postalAddress,
}: {
  counts: NewsletterRecipientCounts;
  readiness: Readiness;
  businessName: string;
  postalAddress: string;
}) {
  const [composer, setComposer] = useState<NewsletterComposerInput>(EMPTY);
  const [activeLang, setActiveLang] = useState<"en" | "fr">("en");
  const [busy, setBusy] = useState<Busy>("idle");
  const [notice, setNotice] = useState<Notice>(null);
  const [pendingCounts, setPendingCounts] = useState<NewsletterRecipientCounts | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const targetLanguages = (() => {
    const langs: Array<"en" | "fr"> = [];
    if (composer.subjectEn.trim() && composer.bodyEn.trim()) langs.push("en");
    if (composer.subjectFr.trim() && composer.bodyFr.trim()) langs.push("fr");
    return langs;
  })();

  const previewSubject =
    activeLang === "en" ? composer.subjectEn : composer.subjectFr;

  const missingLines = (() => {
    const lines: string[] = [];
    const entries: Array<{
      language: "en" | "fr";
      subject: string;
      body: string;
      buttonText: string;
      buttonUrl: string;
      senderName: string;
    }> = [
      {
        language: "en",
        subject: composer.subjectEn,
        body: composer.bodyEn,
        buttonText: composer.buttonTextEn,
        buttonUrl: composer.buttonUrlEn,
        senderName: composer.senderNameEn,
      },
      {
        language: "fr",
        subject: composer.subjectFr,
        body: composer.bodyFr,
        buttonText: composer.buttonTextFr,
        buttonUrl: composer.buttonUrlFr,
        senderName: composer.senderNameFr,
      },
    ];
    let anyComplete = false;
    for (const entry of entries) {
      const s = entry.subject.trim();
      const b = entry.body.trim();
      const name = entry.language === "en" ? "English" : "French";
      if (s && b) {
        anyComplete = true;
        if (composer.layout === "announcement" || composer.layout === "spotlight") {
          if (!entry.buttonText.trim()) lines.push(`Add a ${name} button label.`);
          else if (!entry.buttonUrl.trim()) lines.push(`Add a ${name} button link.`);
        } else if (composer.layout === "letter") {
          if (!entry.senderName.trim()) lines.push(`Add a ${name} sender name.`);
        }
        continue;
      }
      if (!s && !b) continue;
      if (!s) lines.push(`Add a ${name} subject.`);
      else if (!b) lines.push(`Add a ${name} message.`);
    }
    if (!anyComplete) {
      if (lines.length === 0) {
        const name = activeLang === "en" ? "English" : "French";
        lines.push(`Add a ${name} subject and message.`);
      }
    }
    return lines;
  })();

  const configMissing = (() => {
    const lines: string[] = [];
    if (!readiness.identityConfigured) lines.push("Add a postal address in Settings.");
    if (!readiness.resendConfigured) lines.push("Configure RESEND_API_KEY.");
    if (!readiness.fromConfigured) lines.push("Configure a newsletter sender address.");
    if (!readiness.segmentEn && targetLanguages.includes("en"))
      lines.push("Add RESEND_NEWSLETTER_SEGMENT_EN_ID before sending.");
    if (!readiness.segmentFr && targetLanguages.includes("fr"))
      lines.push("Add RESEND_NEWSLETTER_SEGMENT_FR_ID before sending.");
    return lines;
  })();

  const nothingToSend =
    targetLanguages.length === 0 ||
    targetLanguages.every((language) => counts[language] <= 0);

  const disabled = busy !== "idle" || missingLines.length > 0 || configMissing.length > 0;

  let missingLine: string | null = null;
  if (missingLines.length > 0) missingLine = missingLines.join(" ");
  else if (configMissing.length > 0) missingLine = configMissing[0];
  else if (nothingToSend) {
    missingLine =
      counts.total <= 0
        ? "No confirmed subscribers yet."
        : "No confirmed recipients in the language(s) you wrote.";
  }

  function update<K extends keyof NewsletterComposerInput>(key: K, value: string) {
    setComposer((previous) => ({ ...previous, [key]: value }));
    if (notice?.tone === "error") setNotice(null);
  }

  async function handleTest() {
    setBusy("test");
    setNotice(null);
    const result = await sendNewsletterTest(composer);
    setBusy("idle");
    setNotice(
      result.ok
        ? {
            tone: "ok",
            text: `Test sent to ${result.sentTo} in ${result.languages.map((lang) => lang.toUpperCase()).join(" and ")}.`,
          }
        : { tone: "error", text: result.error }
    );
  }

  async function handlePrepareSend() {
    setBusy("count");
    setNotice(null);
    const result = await getNewsletterRecipientCounts();
    setBusy("idle");
    if (!result.ok) {
      setNotice({ tone: "error", text: result.error });
      return;
    }
    setPendingCounts(result.counts);
    setConfirmOpen(true);
  }

  async function handleConfirmSend() {
    if (!pendingCounts) return;
    setBusy("send");
    const result = await sendNewsletterBroadcast(composer, pendingCounts);
    setBusy("idle");
    setConfirmOpen(false);
    setPendingCounts(null);
    setNotice(
      result.ok
        ? {
            tone: "ok",
            text: `Sent ${result.sentLanguages.map((lang) => lang.toUpperCase()).join(" + ")} to ${
              result.sentLanguages.reduce((sum, lang) => sum + (result.counts[lang] ?? 0), 0)
            } confirmed subscribers.`,
          }
        : { tone: "error", text: result.error }
    );
  }

  const paragraphs = (text: string) =>
    text
      .split(/\n{2,}/)
      .filter((block) => block.trim())
      .map((block, index) => (
        <p key={index} className="mb-4 text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
          {block.split("\n").map((line, lineIndex) => (
            <React.Fragment key={lineIndex}>
              {line}
              {lineIndex < block.split("\n").length - 1 && <br />}
            </React.Fragment>
          ))}
        </p>
      ));

  const isButtonLayout =
    composer.layout === "announcement" || composer.layout === "spotlight";

  const activeButtonText =
    activeLang === "en" ? composer.buttonTextEn : composer.buttonTextFr;
  const activeButtonUrl =
    activeLang === "en" ? composer.buttonUrlEn : composer.buttonUrlFr;
  const showButton =
    isButtonLayout &&
    activeButtonText.trim() !== "" &&
    /^https:\/\//.test(activeButtonUrl.trim());

  const buttonElement = (
    <a
      href={activeButtonUrl}
      className="inline-block bg-orange-600 text-white px-4 py-2 text-sm font-semibold rounded-xl hover:bg-orange-700 text-decoration-none"
    >
      {activeButtonText}
    </a>
  );

  return (
    <section aria-labelledby="newsletter-compose" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2
            id="newsletter-compose"
            className="text-sm font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
          >
            Compose
          </h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            {counts.total > 0
              ? `${counts.en} English · ${counts.fr} French confirmed recipients`
              : "No confirmed recipients yet."}
          </p>
        </div>

        <div className="inline-flex items-center rounded-full border border-zinc-200 bg-white p-1 dark:border-zinc-800 dark:bg-zinc-950">
          {(["en", "fr"] as const).map((lang) => (
            <button
              key={lang}
              type="button"
              onClick={() => setActiveLang(lang)}
              aria-pressed={activeLang === lang}
              className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${
                activeLang === lang
                  ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
                  : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
              }`}
            >
              {lang === "en" ? "English" : "French"}
            </button>
          ))}
        </div>
      </div>

      <div className="inline-flex items-center rounded-full border border-zinc-200 bg-white p-1 dark:border-zinc-800 dark:bg-zinc-950">
        {NEWSLETTER_LAYOUTS.map((layout) => {
          const Icon = LAYOUT_ICON[layout];
          const active = composer.layout === layout;
          return (
            <button
              key={layout}
              type="button"
              onClick={() => setComposer((previous) => ({ ...previous, layout }))}
              aria-pressed={active}
              className={`flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-semibold transition ${
                active
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {LAYOUT_LABEL[layout]}
            </button>
          );
        })}
      </div>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
        {LAYOUT_HINT[composer.layout]}
      </p>

      <div className="grid gap-4">
        <label className="block">
          <span className="mb-1.5 block text-xs font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Subject ({activeLang === "en" ? "English" : "French"})
          </span>
          <input
            type="text"
            maxLength={180}
            value={activeLang === "en" ? composer.subjectEn : composer.subjectFr}
            onChange={(event) =>
              update(activeLang === "en" ? "subjectEn" : "subjectFr", event.target.value)
            }
            className={fieldClass}
            placeholder={
              activeLang === "en"
                ? "What's new at Aldriva this month"
                : "Les nouveautés Aldriva ce mois-ci"
            }
          />
        </label>

        <label className="block">
          <span className="mb-1.5 block text-xs font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Message ({activeLang === "en" ? "English" : "French"})
          </span>
          <Textarea
            value={activeLang === "en" ? composer.bodyEn : composer.bodyFr}
            onChange={(event) =>
              update(activeLang === "en" ? "bodyEn" : "bodyFr", event.target.value)
            }
            rows={10}
            maxLength={20000}
            className="font-medium"
            placeholder={
              activeLang === "en"
                ? "Write the newsletter. Blank lines start a new paragraph."
                : "Rédigez l’infolettre. Les lignes vides créent un nouveau paragraphe."
            }
          />
          <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">
            Plain text. The Aldriva header, footer, and unsubscribe link are added
            automatically.
          </span>
        </label>

        {composer.layout === "spotlight" && (
          <>
            <label className="block">
              <span className="mb-1.5 block text-xs font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                Image URL
              </span>
              <input
                type="url"
                value={composer.imageUrl}
                onChange={(event) => update("imageUrl", event.target.value)}
                className={fieldClass}
                placeholder="https://example.com/newsletter-feature.jpg"
              />
              <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">
                Large image shown at the top of the email.
              </span>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-xs font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                Image description ({activeLang === "en" ? "English" : "French"})
              </span>
              <input
                type="text"
                maxLength={200}
                value={
                  activeLang === "en"
                    ? composer.imageDescriptionEn
                    : composer.imageDescriptionFr
                }
                onChange={(event) =>
                  update(
                    activeLang === "en"
                      ? "imageDescriptionEn"
                      : "imageDescriptionFr",
                    event.target.value
                  )
                }
                className={fieldClass}
                placeholder={
                  activeLang === "en"
                    ? "What the image shows"
                    : "Ce que montre l’image"
                }
              />
              <span className="mt-1 block text-xs text-zinc-500 dark:text-zinc-400">
                Used as the image alt text in the email.
              </span>
            </label>
          </>
        )}

        {(composer.layout === "announcement" || composer.layout === "spotlight") && (
          <>
            <label className="block">
              <span className="mb-1.5 block text-xs font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                Button label ({activeLang === "en" ? "English" : "French"})
              </span>
              <input
                type="text"
                maxLength={80}
                value={activeLang === "en" ? composer.buttonTextEn : composer.buttonTextFr}
                onChange={(event) =>
                  update(
                    activeLang === "en" ? "buttonTextEn" : "buttonTextFr",
                    event.target.value
                  )
                }
                className={fieldClass}
                placeholder={
                  activeLang === "en" ? "Read more" : "En savoir plus"
                }
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                Button link ({activeLang === "en" ? "English" : "French"})
              </span>
              <input
                type="url"
                maxLength={500}
                value={activeLang === "en" ? composer.buttonUrlEn : composer.buttonUrlFr}
                onChange={(event) =>
                  update(activeLang === "en" ? "buttonUrlEn" : "buttonUrlFr", event.target.value)
                }
                className={fieldClass}
                placeholder="https://example.com/page"
              />
            </label>
          </>
        )}

        {composer.layout === "letter" && (
          <label className="block">
            <span className="mb-1.5 block text-xs font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Sender name ({activeLang === "en" ? "English" : "French"})
            </span>
            <input
              type="text"
              maxLength={120}
              value={activeLang === "en" ? composer.senderNameEn : composer.senderNameFr}
              onChange={(event) =>
                update(
                  activeLang === "en" ? "senderNameEn" : "senderNameFr",
                  event.target.value
                )
              }
              className={fieldClass}
              placeholder={
                activeLang === "en" ? "The Aldriva team" : "L’équipe Aldriva"
              }
            />
          </label>
        )}
      </div>

      {notice && (
        <p
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm font-semibold ${
            notice.tone === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
              : "border-red-200 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
          }`}
        >
          {notice.text}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
        <button
          type="button"
          onClick={handleTest}
          disabled={disabled}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-4 text-sm font-bold text-zinc-900 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:hover:bg-zinc-900"
        >
          {busy === "test" ? (
            <Loader className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <MailForward className="h-4 w-4" aria-hidden="true" />
          )}
          Send test to me
        </button>

        <button
          type="button"
          onClick={handlePrepareSend}
          disabled={disabled || nothingToSend}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-orange-600 px-5 text-sm font-bold text-white transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy === "count" || busy === "send" ? (
            <Loader className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Send className="h-4 w-4" aria-hidden="true" />
          )}
          Send newsletter
        </button>

        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Sends one Broadcast per language. Identical copy can never be sent twice.
        </p>
        {missingLine && (
          <p className="mt-2 text-xs font-medium text-orange-600 dark:text-orange-400">
            {missingLine}
          </p>
        )}
      </div>

      <div className="mt-6 border border-zinc-200 rounded-xl p-4 dark:border-zinc-800 dark:bg-zinc-950">
        <h3 className="text-xs font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400 mb-3">
          Live preview
        </h3>
        <div className="max-w-[600px] border border-zinc-200 rounded-xl bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900 shadow-sm">
          <div className="mb-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              {businessName || "Aldriva"}
            </p>
            <h1 className="text-xl font-bold text-zinc-950 dark:text-zinc-100 leading-tight">
              {previewSubject ||
                (activeLang === "en"
                  ? "Newsletter subject"
                  : "Sujet de l’infolettre")}
            </h1>
          </div>
          <div className="mb-6">
            {composer.layout === "spotlight" && composer.imageUrl && (
              <img
                src={composer.imageUrl}
                alt={
                  activeLang === "en"
                    ? composer.imageDescriptionEn || composer.subjectEn
                    : composer.imageDescriptionFr || composer.subjectFr
                }
                className="w-full max-w-[600px] h-auto rounded-xl mb-4 block"
                style={{ display: composer.imageUrl ? "block" : "none" }}
              />
            )}
            {composer.layout === "letter" && composer.senderNameEn && composer.senderNameFr && (
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-2">
                From{" "}
                {activeLang === "en" ? composer.senderNameEn : composer.senderNameFr}
              </p>
            )}
            {paragraphs(activeLang === "en" ? composer.bodyEn : composer.bodyFr)}
            {showButton && (
              <div className="mt-2">{buttonElement}</div>
            )}
          </div>
          <div className="border-t border-zinc-200 pt-6 mt-6 dark:border-zinc-800">
            <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
              <strong className="text-zinc-900 dark:text-zinc-100">
                {businessName || "Aldriva"}
              </strong>{" "}
              {postalAddress ? postalAddress.replace(/\n/g, ", ") : ""}
            </p>
            <p className="mt-2 text-[11px] text-zinc-500 dark:text-zinc-400">
              <a href="#" className="underline underline-offset-4 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">
                Unsubscribe
              </a>
            </p>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!open) setPendingCounts(null);
          setConfirmOpen(open);
        }}
        title="Send this newsletter now?"
        description={
          pendingCounts
            ? `${targetLanguages
                .map((lang) => `${lang.toUpperCase()}: ${pendingCounts[lang]} confirmed recipients`)
                .join(" · ")}. Sending cannot be undone.`
            : undefined
        }
        confirmLabel={busy === "send" ? "Sending…" : "Send now"}
        cancelLabel="Cancel"
        loading={busy === "send"}
        onConfirm={handleConfirmSend}
      />
    </section>
  );
}
