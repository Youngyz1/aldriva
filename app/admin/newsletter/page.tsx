import { Suspense } from "react";
import { requireAdmin } from "@/lib/auth";
import PageHeader from "@/components/admin/PageHeader";
import {
  getNewsletterFromAddress,
  isResendSegmentConfigured,
  readNewsletterIdentity,
} from "@/lib/newsletter";
import { loadNewsletterAdminData } from "@/lib/newsletter-admin-data";
import NewsletterAdminClient from "./NewsletterAdminClient";

function NewsletterSkeleton() {
  return (
    <div className="w-full animate-pulse space-y-6">
      <div className="h-10 w-64 rounded-xl bg-zinc-200 dark:bg-zinc-800" />
      <div className="h-20 rounded-xl bg-zinc-100 dark:bg-zinc-900" />
      <div className="h-96 rounded-xl bg-zinc-100 dark:bg-zinc-900" />
    </div>
  );
}

export default function AdminNewsletterPage() {
  return (
    <Suspense fallback={<NewsletterSkeleton />}>
      <NewsletterContent />
    </Suspense>
  );
}

async function NewsletterContent() {
  await requireAdmin();
  const data = await loadNewsletterAdminData();
  const identity = await readNewsletterIdentity();
  const from = getNewsletterFromAddress();

  const readiness = {
    identityConfigured: identity.configured,
    resendConfigured: Boolean(process.env.RESEND_API_KEY),
    fromConfigured: Boolean(from),
    segmentEn: isResendSegmentConfigured("en"),
    segmentFr: isResendSegmentConfigured("fr"),
  };

  const statusTone: Record<string, string> = {
    confirmed:
      "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
    pending: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
    unsubscribed: "bg-zinc-100 text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400",
  };

  return (
    <div className="w-full space-y-8">
      <PageHeader
        eyebrow="Platform"
        title="Newsletter"
        description="Double opt-in subscribers, composed messages, and Resend Broadcasts. Only confirmed addresses are ever sent."
      />

      {!data.schemaReady && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          The newsletter tables are not available yet. Apply migration 328, then reload this page.
          {data.schemaError ? ` (${data.schemaError})` : ""}
        </div>
      )}

      <section aria-labelledby="newsletter-counts">
        <h2 id="newsletter-counts" className="text-sm font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
          Subscribers
        </h2>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-4 border-y border-zinc-200 py-4 sm:grid-cols-3 lg:grid-cols-5 dark:border-zinc-800">
          {[
            ["Confirmed EN", data.counts.confirmedEn],
            ["Confirmed FR", data.counts.confirmedFr],
            ["Awaiting confirmation", data.counts.pending],
            ["Unsubscribed", data.counts.unsubscribed],
            ["All records", data.counts.total],
          ].map(([label, value]) => (
            <div key={String(label)}>
              <dt className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                {label}
              </dt>
              <dd className="mt-1 text-2xl font-black tabular-nums text-zinc-950 dark:text-zinc-100">
                {Number(value).toLocaleString("en-US")}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      <NewsletterAdminClient
        counts={{
          en: data.counts.confirmedEn,
          fr: data.counts.confirmedFr,
          total: data.counts.confirmedEn + data.counts.confirmedFr,
        }}
        readiness={readiness}
        businessName={identity.businessName}
        postalAddress={identity.postalAddress}
      />

      <section aria-labelledby="newsletter-subscribers" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2
            id="newsletter-subscribers"
            className="text-sm font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
          >
            Recent subscribers
          </h2>
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Latest 100 records. Addresses are covered by the privacy policy.
          </p>
        </div>

        {data.subscribers.length === 0 ? (
          <p className="py-6 text-sm text-zinc-500 dark:text-zinc-400">
            No newsletter records yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs font-bold uppercase tracking-wide text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                  <th scope="col" className="py-2 pr-4">Email</th>
                  <th scope="col" className="py-2 pr-4">Language</th>
                  <th scope="col" className="py-2 pr-4">Status</th>
                  <th scope="col" className="py-2 pr-4">Source</th>
                  <th scope="col" className="py-2 pr-4">Consent</th>
                  <th scope="col" className="py-2">Created</th>
                </tr>
              </thead>
              <tbody>
                {data.subscribers.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-zinc-100 align-top last:border-0 dark:border-zinc-800/80"
                  >
                    <td className="max-w-[280px] truncate py-2.5 pr-4 font-medium text-zinc-950 dark:text-zinc-100">
                      {row.email}
                    </td>
                    <td className="py-2.5 pr-4 uppercase text-zinc-600 dark:text-zinc-300">
                      {row.language}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          statusTone[row.status] ?? statusTone.unsubscribed
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-zinc-600 dark:text-zinc-300">
                      {row.source}
                    </td>
                    <td className="py-2.5 pr-4 tabular-nums text-zinc-600 dark:text-zinc-300">
                      {row.consent_at
                        ? new Date(row.consent_at).toLocaleDateString("en-GB")
                        : "—"}
                    </td>
                    <td className="py-2.5 tabular-nums text-zinc-600 dark:text-zinc-300">
                      {new Date(row.created_at).toLocaleDateString("en-GB")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {data.recentSends.length > 0 && (
        <section aria-labelledby="newsletter-sends" className="space-y-3">
          <h2
            id="newsletter-sends"
            className="text-sm font-black uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
          >
            Recent sends
          </h2>
          <ul className="divide-y divide-zinc-100 border-y border-zinc-200 dark:divide-zinc-800/80 dark:border-zinc-800">
            {data.recentSends.map((send) => (
              <li key={send.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-sm">
                <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                  {new Date(send.sent_at ?? send.created_at).toLocaleString("en-GB")}
                </span>
                <span className="text-zinc-600 dark:text-zinc-300">
                  {send.sent_languages.length > 0
                    ? send.sent_languages.map((lang) => lang.toUpperCase()).join(" + ")
                    : "No language sent"}
                  {send.recipient_counts
                    ? ` · ${Object.values(send.recipient_counts)
                        .reduce((sum, value) => sum + Number(value ?? 0), 0)
                        .toLocaleString("en-US")} recipients`
                    : ""}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                    send.status === "sent"
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                      : send.status === "failed"
                        ? "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300"
                        : "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                  }`}
                >
                  {send.status}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
