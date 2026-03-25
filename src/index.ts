import { GeminiClient } from "./client.ts";
import { GeminiWebSocket } from "./ws.ts";
import { RulesEngine } from "./rules.ts";
import { Dashboard } from "./dashboard.ts";
import type { PredictionEvent, Position, Balance, BookTicker, DashboardState } from "./types.ts";

const apiKey = process.env.GEMINI_API_KEY;
const apiSecret = process.env.GEMINI_API_SECRET;

if (!apiKey || !apiSecret) {
  console.error("Missing GEMINI_API_KEY or GEMINI_API_SECRET in .env");
  process.exit(1);
}

const client = new GeminiClient(apiKey, apiSecret);
const engine = new RulesEngine(client);

try {
  console.log("Loading...");

  // Load rules and fetch initial data in parallel
  const [, balances, positionsRes, eventsRes] = await Promise.all([
    engine.load(),
    client.post<Balance[]>("/v1/balances"),
    client.post<{ positions: Position[] }>("/v1/prediction-markets/positions"),
    client.get<{ data: PredictionEvent[] }>("/v1/prediction-markets/events?status=active"),
  ]);

  const usd = balances.find((b) => b.currency === "USD") ?? null;
  const positions = positionsRes.positions;
  const events = eventsRes.data;

  // Extract contract symbols (limit to first 10 events, 3 contracts each)
  const symbols: string[] = [];
  for (const event of events.slice(0, 10)) {
    const contracts = (event as unknown as Record<string, unknown>).contracts as
      Array<Record<string, unknown>> | undefined;
    if (contracts) {
      for (const contract of contracts.slice(0, 3)) {
        const sym = contract.instrumentSymbol as string | undefined;
        if (sym) symbols.push(sym);
      }
    }
  }

  // Initialize dashboard state
  const state: DashboardState = {
    balance: usd,
    positions,
    tickers: new Map<string, BookTicker>(),
    rules: engine.getRules(),
    logs: [],
    wsConnected: false,
    spreadFilter: "tight",
  };

  const dashboard = new Dashboard(state, engine);
  const ws = new GeminiWebSocket();

  // Wire WebSocket events
  ws.on("bookTicker", (ticker: BookTicker) => {
    state.tickers.set(ticker.symbol, ticker);
    engine.evaluate(ticker);
    dashboard.recordTick();
    dashboard.markDirty();
  });

  ws.on("open", () => {
    state.wsConnected = true;
    ws.subscribe(symbols);
    dashboard.markDirty();
  });

  ws.on("close", () => {
    state.wsConnected = false;
    dashboard.markDirty();
  });

  ws.on("error", (err) => {
    state.logs.push(`WS error: ${err.message}`);
    if (state.logs.length > 5) state.logs.shift();
    dashboard.markDirty();
  });

  // Rule trigger callback
  engine.onTrigger = (rule, success, error) => {
    if (success) {
      state.logs.push(`Order placed: ${rule.side} ${rule.outcome} x${rule.quantity} @ $${rule.price}`);
    } else {
      state.logs.push(`Order FAILED: ${error}`);
    }
    state.rules = engine.getRules();
    if (state.logs.length > 5) state.logs.shift();
    dashboard.markDirty();
  };

  // Poll balance every 30s
  const balanceInterval = setInterval(async () => {
    try {
      const b = await client.post<Balance[]>("/v1/balances");
      state.balance = b.find((x) => x.currency === "USD") ?? null;
      dashboard.markDirty();
    } catch {
      // silent
    }
  }, 30_000);

  // Poll positions every 60s
  const positionsInterval = setInterval(async () => {
    try {
      const p = await client.post<{ positions: Position[] }>("/v1/prediction-markets/positions");
      state.positions = p.positions;
      dashboard.markDirty();
    } catch {
      // silent
    }
  }, 60_000);

  // Shutdown handler
  const shutdown = () => {
    dashboard.stop();
    clearInterval(balanceInterval);
    clearInterval(positionsInterval);
    ws.close();
    process.exit(0);
  };

  dashboard.onQuit = shutdown;
  process.on("SIGINT", shutdown);

  // Launch
  ws.connect();
  dashboard.start();
} catch (err) {
  console.error("Error:", err instanceof Error ? err.message : err);
  process.exit(1);
}
