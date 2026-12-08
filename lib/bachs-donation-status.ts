export type BachsDonationPollResult =
  | { status: "confirmed"; donationId: string; amount: string; isNonprofit: boolean }
  | { status: "timed_out" }
  | { status: "aborted" };

type StatusFetcher = (input: string, init?: RequestInit) => Promise<Response>;
type PollSleep = (milliseconds: number, signal?: AbortSignal) => Promise<void>;

type PollOptions = {
  timeoutMs?: number;
  intervalMs?: number;
  maxAttempts?: number;
  signal?: AbortSignal;
  fetcher?: StatusFetcher;
  now?: () => number;
  sleep?: PollSleep;
};

function retryAfterMilliseconds(response: Response, now: number) {
  const value = response.headers.get("Retry-After")?.trim();
  if (!value) return null;

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;

  const retryAt = Date.parse(value);
  return Number.isFinite(retryAt) ? Math.max(0, retryAt - now) : null;
}

function sleep(milliseconds: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }

    const finish = () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timeout = setTimeout(finish, milliseconds);
    signal?.addEventListener("abort", finish, { once: true });
  });
}

function confirmedResponse(value: unknown) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  const amount = typeof data.amount === "string" && /^\d+(?:\.\d+)?$/.test(data.amount)
    ? data.amount
    : null;
  if (
    data.status !== "confirmed" ||
    typeof data.donationId !== "string" ||
    !data.donationId ||
    amount === null ||
    typeof data.isNonprofit !== "boolean"
  ) {
    return null;
  }
  return {
    status: "confirmed" as const,
    donationId: data.donationId,
    amount,
    isNonprofit: data.isNonprofit,
  };
}

export async function waitForBachsDonationConfirmation(
  checkoutId: string,
  options: PollOptions = {}
): Promise<BachsDonationPollResult> {
  const timeoutMs = Math.max(0, options.timeoutMs ?? 60_000);
  const intervalMs = Math.max(1, options.intervalMs ?? 2_000);
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? 30));
  const now = options.now ?? Date.now;
  const fetcher = options.fetcher ?? fetch;
  const wait = options.sleep ?? sleep;
  const deadline = now() + timeoutMs;
  const url = `/api/donate/bachs/status?checkout_id=${encodeURIComponent(checkoutId)}`;
  let attempts = 0;
  let consecutiveRateLimits = 0;

  while (!options.signal?.aborted) {
    if (attempts >= maxAttempts || (attempts > 0 && now() >= deadline)) {
      return { status: "timed_out" };
    }
    attempts += 1;
    let nextDelayMs = intervalMs;

    const requestController = new AbortController();
    const abortRequest = () => requestController.abort();
    options.signal?.addEventListener("abort", abortRequest, { once: true });
    const requestTimeout = setTimeout(
      abortRequest,
      Math.min(10_000, Math.max(1, deadline - now()))
    );

    try {
      const response = await fetcher(url, {
        cache: "no-store",
        signal: requestController.signal,
      });
      if (response.status === 429) {
        consecutiveRateLimits += 1;
        const backoffMs = Math.min(
          30_000,
          intervalMs * 2 ** Math.min(consecutiveRateLimits - 1, 5)
        );
        nextDelayMs = Math.max(backoffMs, retryAfterMilliseconds(response, now()) ?? 0);
      } else {
        consecutiveRateLimits = 0;
      }
      if (response.ok) {
        const result = confirmedResponse(await response.json());
        if (result) return result;
      }
    } catch {
      if (options.signal?.aborted) return { status: "aborted" };
      consecutiveRateLimits = 0;
    } finally {
      clearTimeout(requestTimeout);
      options.signal?.removeEventListener("abort", abortRequest);
    }

    if (options.signal?.aborted) return { status: "aborted" };
    if (attempts >= maxAttempts) return { status: "timed_out" };
    const remaining = deadline - now();
    if (remaining <= 0) return { status: "timed_out" };
    await wait(Math.min(nextDelayMs, remaining), options.signal);
  }

  return { status: "aborted" };
}
