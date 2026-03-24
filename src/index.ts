import { GeminiClient } from "./client.ts";
import type { PredictionEvent, Position } from "./types.ts";

const apiKey = process.env.GEMINI_API_KEY;
const apiSecret = process.env.GEMINI_API_SECRET;

if (!apiKey || !apiSecret) {
  console.error("Missing GEMINI_API_KEY or GEMINI_API_SECRET in .env");
  process.exit(1);
}

const client = new GeminiClient(apiKey, apiSecret);

try {
  // Validate auth by hitting an authenticated endpoint
  console.log("Validating API keys...\n");
  const positionsRes = await client.post<{ positions: Position[] }>("/v1/prediction-markets/positions");
  const positions = positionsRes.positions;
  console.log(`Auth OK. Positions: ${positions.length === 0 ? "none" : JSON.stringify(positions, null, 2)}\n`);

  // Browse active prediction markets
  const eventsRes = await client.get<{ data: PredictionEvent[] }>("/v1/prediction-markets/events?status=active");
  const events = eventsRes.data;
  console.log(`Found ${events.length} active prediction market events:`);
  for (const event of events.slice(0, 5)) {
    console.log(`  - ${event.title}`);
  }
  if (events.length > 5) {
    console.log(`  ... and ${events.length - 5} more`);
  }
} catch (err) {
  console.error("Error:", err instanceof Error ? err.message : err);
  process.exit(1);
}
