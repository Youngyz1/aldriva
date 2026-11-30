/**
 * Demo & Stripe-test-mode flags (staging / preview only).
 *
 * When NEXT_PUBLIC_DEMO_MODE === "true", public surfaces replace aggregate
 * statistics, raised totals, and Stripe "secure checkout" claims with
 * clear sample-data / test-mode notices.
 */

export function isDemoMode(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_MODE === "true";
}

export function isStripeTestMode(): boolean {
  const secretKey = process.env.STRIPE_SECRET_KEY ?? "";
  const publishableKey = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "";
  return secretKey.startsWith("sk_test_") || publishableKey.startsWith("pk_test_");
}

export function isPaymentsInTestMode(): boolean {
  return isDemoMode() || isStripeTestMode();
}
