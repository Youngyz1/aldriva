import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { createNotification } from "@/lib/notifications";
import type { BachsDonationEmailPayload } from "@/lib/bachs-donation";
import { formatMajorCurrency } from "./currency.mjs";

export type DonationNotificationParams = {
  fundraiserId: string;
  donorName: string;
  amount: number | string;
  currency: string;
  message: string | null;
  base: string;
  dedupeKey?: string;
  emailIdempotencyKey?: string;
  throwOnFailure?: boolean;
  emailPayload?: BachsDonationEmailPayload | null;
  persistEmailPayload?: (payload: BachsDonationEmailPayload) => Promise<void>;
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function notifyOrganizerOfDonation(
  params: DonationNotificationParams
) {
  try {
    const admin = createSupabaseAdmin();
    const { data: fundraiser, error: fundraiserError } = await admin
      .from("fundraisers")
      .select("title, slug, organizer_id, user_id")
      .eq("id", params.fundraiserId)
      .maybeSingle();

    if (fundraiserError) {
      if (params.throwOnFailure) throw new Error("Fundraiser lookup failed.");
      return;
    }
    if (!fundraiser) {
      if (params.throwOnFailure) throw new Error("Fundraiser for notification was not found.");
      return;
    }

    let ownerUserId = fundraiser.user_id;
    if (fundraiser.organizer_id) {
      const { data: organizer, error: organizerError } = await admin
        .from("organizers")
        .select("user_id")
        .eq("id", fundraiser.organizer_id)
        .maybeSingle();
      if (organizerError && params.throwOnFailure) {
        throw new Error("Fundraiser organizer lookup failed.");
      }
      if (organizer?.user_id) ownerUserId = organizer.user_id;
    }
    if (!ownerUserId) {
      if (params.throwOnFailure) throw new Error("Fundraiser notification recipient was not found.");
      return;
    }

    const [profileRes, userRes] = await Promise.all([
      admin
        .from("profiles")
        .select("preferences")
        .eq("id", ownerUserId)
        .maybeSingle(),
      admin.auth.admin.getUserById(ownerUserId),
    ]);

    if (params.throwOnFailure && (profileRes.error || userRes.error)) {
      throw new Error("Fundraiser notification recipient lookup failed.");
    }

    const preferences = profileRes.data?.preferences as
      | Record<string, unknown>
      | null;
    const email = userRes.data?.user?.email;
    const shouldEmail =
      preferences?.notify_donation !== false &&
      Boolean(params.emailPayload?.to || email);
    const donorName = params.donorName || "Anonymous";
    const fundraiserTitle = fundraiser.title || "your fundraiser";
    const safeTitle = escapeHtml(fundraiserTitle);
    const safeDonorName = escapeHtml(donorName);
    const safeMessage = params.message ? escapeHtml(params.message) : "";
    const safeBase = params.base.replace(/\/+$/, "");
    const amount = formatMajorCurrency(params.amount, params.currency, "en-US") ?? `${params.currency} ${params.amount}`;

    const emailHtml = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      </head>
      <body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:40px 20px;">
          <tr>
            <td align="center">
              <table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
                <tr>
                  <td style="background:linear-gradient(135deg,#10b981,#059669);padding:32px;text-align:center;">
                    <p style="margin:0;color:#a7f3d0;font-size:12px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">Aldriva Alerts</p>
                    <h1 style="margin:8px 0 0;color:#ffffff;font-size:24px;font-weight:900;">New Donation Received! 💚</h1>
                  </td>
                </tr>
                <tr>
                  <td style="padding:32px;">
                    <p style="margin:0 0 16px;color:#18181b;font-size:16px;line-height:1.6;">Hi Organizer,</p>
                    <p style="margin:0 0 24px;color:#18181b;font-size:16px;line-height:1.6;">
                      Congratulations! You received a new donation for your campaign: <strong>${safeTitle}</strong>.
                    </p>
                    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;margin-bottom:24px;padding:20px;">
                      <tr>
                        <td style="padding:4px 0;color:#71717a;font-size:14px;"><strong>Donor:</strong></td>
                        <td style="padding:4px 0;color:#18181b;font-size:14px;text-align:right;">${safeDonorName}</td>
                      </tr>
                      <tr>
                        <td style="padding:4px 0;color:#71717a;font-size:14px;"><strong>Amount:</strong></td>
                        <td style="padding:4px 0;color:#10b981;font-size:14px;font-weight:700;text-align:right;">${amount}</td>
                      </tr>
                      ${safeMessage ? `
                      <tr>
                        <td colspan="2" style="padding-top:12px;border-top:1px solid #e4e4e7;color:#71717a;font-size:14px;">
                          <strong>Message:</strong><br />
                          <span style="display:block;margin-top:6px;color:#18181b;font-style:italic;">"${safeMessage}"</span>
                        </td>
                      </tr>
                      ` : ""}
                    </table>
                    <table width="100%" cellpadding="0" cellspacing="0">
                      <tr>
                        <td align="center" style="padding-bottom:12px;">
                          <a href="${safeBase}/dashboard" style="display:inline-block;background:#10b981;color:#ffffff;font-weight:700;font-size:14px;padding:12px 28px;border-radius:50px;text-decoration:none;">
                            Go to Creator Dashboard
                          </a>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td style="background:#fafafa;border-top:1px solid #f4f4f5;padding:20px 32px;text-align:center;">
                    <p style="margin:0;color:#a1a1aa;font-size:12px;">
                      Aldriva Alerts · You received this because your donation alerts are turned on.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
      </html>
    `;

    await createNotification({
      userId: ownerUserId,
      type: "donation",
      title: "New donation received",
      body: `${donorName} donated ${amount} to "${fundraiserTitle}".`,
      link: fundraiser.slug ? `/fundraisers/${fundraiser.slug}` : null,
      relatedType: "fundraiser",
      relatedId: params.fundraiserId,
      email: shouldEmail
        ? {
            to: params.emailPayload?.to ?? email!,
            subject:
              params.emailPayload?.subject ??
              `New donation received for ${fundraiserTitle} 💚`,
            html: params.emailPayload?.html ?? emailHtml,
            idempotencyKey: params.emailIdempotencyKey,
          }
        : null,
      emailPayload: shouldEmail ? params.emailPayload : null,
      persistEmailPayload: params.persistEmailPayload,
      dedupeKey: params.dedupeKey,
      throwOnFailure: params.throwOnFailure,
    });
  } catch (error) {
    console.error(
      "[donation-notification] Failed:",
      error instanceof Error ? error.name : "Unknown error"
    );
    if (params.throwOnFailure) throw error;
  }
}
