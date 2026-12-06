import "server-only";
import { Bachs } from "@bachs/sdk";

export function createBachsClient() {
  const apiKey = process.env.BACHS_API_KEY;
  if (!apiKey) {
    throw new Error("Bachs API is not configured.");
  }

  return new Bachs({ apiKey });
}
