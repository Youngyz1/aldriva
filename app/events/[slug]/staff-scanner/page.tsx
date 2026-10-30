import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  GUEST_SCANNER_FLAG_ENV,
  GUEST_SCANNER_UNAVAILABLE_MESSAGE,
  isGuestScannerEnabled,
} from "@/lib/staff/guest-scanner-flag";

/**
 * Guest scanner landing route.
 *
 * Account-less staff invitations redeem to this URL. The real scanner is not
 * part of this release (it depends on the verify-ticket guest rewrite), so this
 * route always answers with an explicit status instead of a 404 — no invite can
 * dead-end, and turning the flag on never exposes a broken scanner.
 */
export default async function EventStaffScannerPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  await params;
  const enabled = isGuestScannerEnabled();

  return (
    <main className="mx-auto flex min-h-[65vh] max-w-5xl items-center px-4 py-12 sm:px-6">
      <section role="status" className="mx-auto w-full max-w-lg text-center">
        <p className="text-xs font-black uppercase tracking-[0.18em] text-primary">
          Event team access
        </p>
        <h1 className="mt-2 text-xl font-black text-foreground">
          Guest scanning is not available yet
        </h1>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          {enabled
            ? `${GUEST_SCANNER_UNAVAILABLE_MESSAGE} (${GUEST_SCANNER_FLAG_ENV} is on for this environment, so this page will carry the scanner as soon as it ships.)`
            : `${GUEST_SCANNER_UNAVAILABLE_MESSAGE} Guest scanning is currently switched off for this environment.`}
        </p>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          If you already have an Aldriva account on this event&apos;s team, sign in and open the
          event dashboard to scan tickets.
        </p>
        <Button asChild className="mt-5">
          <Link href="/">Return to Aldriva</Link>
        </Button>
      </section>
    </main>
  );
}
