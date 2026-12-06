import { MAX_PUBLIC_MEDIA_BYTES } from "@/lib/media/constants";

const MAX_FORM_BYTES = MAX_PUBLIC_MEDIA_BYTES + 64 * 1024;

export class HomepageHeroManualUploadTooLargeError extends Error {}

export async function readBoundedHomepageHeroManualForm(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data;")) {
    throw new Error("Invalid form data.");
  }
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_FORM_BYTES) {
    throw new HomepageHeroManualUploadTooLargeError();
  }
  if (!request.body) throw new Error("Missing form data.");

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_FORM_BYTES) {
      await reader.cancel();
      throw new HomepageHeroManualUploadTooLargeError();
    }
    chunks.push(value);
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Response(body, { headers: { "content-type": contentType } }).formData();
}
