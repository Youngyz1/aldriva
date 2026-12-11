import { NextRequest, NextResponse } from "next/server";
import { unsubscribeByToken } from "@/lib/newsletter";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const result = await unsubscribeByToken(token);
  const language = "language" in result ? result.language : "en";
  const status = result.status === "unsubscribed" ? "ok" : "invalid";
  const url = new URL(
    `/newsletter/unsubscribed?status=${status}&lang=${language}`,
    request.url
  );
  return NextResponse.redirect(url);
}
