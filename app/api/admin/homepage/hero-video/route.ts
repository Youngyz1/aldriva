import "server-only";

import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/auth";
import { createSupabaseAdmin } from "@/lib/supabase-admin";
import { validateVideoMagicBytes, videoMimeToExtension } from "@/lib/video-validation";

const MAX_HERO_VIDEO_BYTES = 3 * 1024 * 1024;

export async function POST(request: NextRequest) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  const form = await request.formData().catch(() => null);
  const file = form?.get("video");
  const slot = Number(form?.get("slot"));
  const durationSeconds = Number(form?.get("durationSeconds"));
  if (!(file instanceof File) || !Number.isInteger(slot) || slot < 1 || slot > 10) {
    return NextResponse.json({ error: "Choose a video and a valid slot." }, { status: 400 });
  }
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 6) {
    return NextResponse.json({ error: "Hero videos must be 6 seconds or shorter." }, { status: 400 });
  }
  const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  const validation = validateVideoMagicBytes(head, file.size, MAX_HERO_VIDEO_BYTES);
  if (!validation.valid || !["video/mp4", "video/webm"].includes(validation.mimeType ?? "")) {
    return NextResponse.json({ error: validation.error ?? "Use an MP4 or WebM video under 3 MB." }, { status: 400 });
  }
  const extension = videoMimeToExtension(validation.mimeType ?? "video/mp4");
  const path = `homepage-hero/${slot}/${crypto.randomUUID()}.${extension}`;
  const admin = createSupabaseAdmin();
  const { error } = await admin.storage.from("videos").upload(path, Buffer.from(await file.arrayBuffer()), {
    contentType: validation.mimeType,
    upsert: false,
  });
  if (error) return NextResponse.json({ error: "Video upload failed." }, { status: 500 });
  const { data } = admin.storage.from("videos").getPublicUrl(path);
  return NextResponse.json({ videoUrl: data.publicUrl });
}
