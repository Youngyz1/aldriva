import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cron-auth";
import { runPosImportRetention } from "@/lib/pos/retention-run";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await runPosImportRetention({ request });
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
