import { NextRequest, NextResponse } from "next/server";
import { confirmSubscription, type ConfirmationResult } from "@/lib/newsletter";

function outcome(result: ConfirmationResult): string {
  if (result.status === "confirmed" || result.status === "already") return "ok";
  return result.status;
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const result = await confirmSubscription(token);
  const language = "language" in result ? result.language : "en";
  const url = new URL(
    `/newsletter/confirmed?status=${outcome(result)}&lang=${language}`,
    request.url
  );
  return NextResponse.redirect(url);
}
