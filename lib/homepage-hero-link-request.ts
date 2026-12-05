export class HeroLinkRequestTooLargeError extends Error {
  constructor() {
    super("The request is too large.");
    this.name = "HeroLinkRequestTooLargeError";
  }
}

export async function readBoundedHeroLinkJson(request: Request, maxBytes = 8192): Promise<unknown> {
  const declaredLength = Number(request.headers.get("content-length") || "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new HeroLinkRequestTooLargeError();
  }

  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let length = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw new HeroLinkRequestTooLargeError();
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof HeroLinkRequestTooLargeError) throw error;
    return null;
  } finally {
    reader.releaseLock();
  }
}
