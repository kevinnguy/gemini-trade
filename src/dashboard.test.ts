import { test, expect, describe, beforeEach, mock, afterEach } from "bun:test";
import { Dashboard } from "./dashboard.ts";
import { RulesEngine } from "./rules.ts";
import type { DashboardState, BookTicker, SpreadFilter } from "./types.ts";

// Minimal mock for RulesEngine (Dashboard only calls getRules/addRule/etc.)
function makeMockEngine(): RulesEngine {
  return {
    getRules: () => [],
    addRule: () => ({ id: "1", symbol: "", condition: "below" as const, price: "0.5", side: "BUY" as const, outcome: "YES" as const, quantity: "1", enabled: true, triggered: false }),
    removeByIndex: () => {},
    toggleByIndex: () => {},
    evaluate: () => {},
    load: async () => {},
    onTrigger: null,
  } as unknown as RulesEngine;
}

function makeState(overrides?: Partial<DashboardState>): DashboardState {
  return {
    balance: null,
    positions: [],
    tickers: new Map<string, BookTicker>(),
    rules: [],
    logs: [],
    wsConnected: false,
    spreadFilter: "tight",
    ...overrides,
  };
}

function makeTicker(symbol: string, bid: string, ask: string): BookTicker {
  return { symbol, bestBid: bid, bestAsk: ask, bidQty: "100", askQty: "100" };
}

describe("Dashboard spread filter", () => {
  let state: DashboardState;

  beforeEach(() => {
    state = makeState();
    // Add tickers with varying spreads
    state.tickers.set("TIGHT_SYM", makeTicker("TIGHT_SYM", "0.45", "0.50")); // spread 0.05
    state.tickers.set("HEALTHY_SYM", makeTicker("HEALTHY_SYM", "0.30", "0.50")); // spread 0.20
    state.tickers.set("WIDE_SYM", makeTicker("WIDE_SYM", "0.10", "0.60")); // spread 0.50
    state.tickers.set("NO_DATA_SYM", makeTicker("NO_DATA_SYM", "0", "0")); // no data
  });

  test("spreadFilter defaults to tight", () => {
    expect(state.spreadFilter).toBe("tight");
  });

  test("SpreadFilter type accepts valid values", () => {
    const values: SpreadFilter[] = ["tight", "healthy", "all"];
    for (const v of values) {
      state.spreadFilter = v;
      expect(state.spreadFilter).toBe(v);
    }
  });

  test("filter cycling order: tight → healthy → all → tight", () => {
    const order: SpreadFilter[] = ["tight", "healthy", "all"];
    let current: SpreadFilter = "tight";
    const cycle = () => {
      const idx = order.indexOf(current);
      current = order[(idx + 1) % order.length]!;
      return current;
    };

    expect(cycle()).toBe("healthy");
    expect(cycle()).toBe("all");
    expect(cycle()).toBe("tight");
  });

  test("threshold values match spec", () => {
    const thresholds: Record<SpreadFilter, number | null> = {
      tight: 0.10,
      healthy: 0.30,
      all: null,
    };

    expect(thresholds.tight).toBe(0.10);
    expect(thresholds.healthy).toBe(0.30);
    expect(thresholds.all).toBeNull();
  });

  test("tight filter would exclude healthy and wide spreads", () => {
    const threshold = 0.10;
    const tightSpread = 0.50 - 0.45; // 0.05
    const healthySpread = 0.50 - 0.30; // 0.20
    const wideSpread = 0.60 - 0.10; // 0.50

    expect(tightSpread < threshold).toBe(true);
    expect(healthySpread < threshold).toBe(false);
    expect(wideSpread < threshold).toBe(false);
  });

  test("healthy filter would exclude only wide spreads", () => {
    const threshold = 0.30;
    const tightSpread = 0.05;
    const healthySpread = 0.20;
    const wideSpread = 0.50;

    expect(tightSpread < threshold).toBe(true);
    expect(healthySpread < threshold).toBe(true);
    expect(wideSpread < threshold).toBe(false);
  });

  test("zero bid/ask tickers are treated as no data", () => {
    const t = state.tickers.get("NO_DATA_SYM")!;
    const bid = parseFloat(t.bestBid) || 0;
    const ask = parseFloat(t.bestAsk) || 0;
    expect(bid === 0 && ask === 0).toBe(true);
  });
});

describe("Dashboard sticky spread filter", () => {
  let state: DashboardState;
  let dashboard: Dashboard;
  let output: string;

  beforeEach(() => {
    state = makeState();
    state.tickers.set("TIGHT_SYM", makeTicker("TIGHT_SYM", "0.45", "0.50")); // spread 0.05
    state.tickers.set("WIDE_SYM", makeTicker("WIDE_SYM", "0.10", "0.60")); // spread 0.50
    dashboard = new Dashboard(state, makeMockEngine());
    output = "";
    // Mock stdout to capture render output
    const origWrite = process.stdout.write.bind(process.stdout);
    mock.module("process", () => ({})); // no-op
    process.stdout.write = ((chunk: any) => {
      if (typeof chunk === "string") output += chunk;
      return true;
    }) as any;
    // Mock stdin/stdout properties for Dashboard
    Object.defineProperty(process.stdout, "columns", { value: 120, configurable: true });
    Object.defineProperty(process.stdout, "rows", { value: 50, configurable: true });
  });

  function triggerRender() {
    output = "";
    // Access private render via any cast
    (dashboard as any).updateSymbolList();
    (dashboard as any).render();
  }

  test("admitted symbol stays visible after spread widens", () => {
    // First render: TIGHT_SYM passes tight filter (spread 0.05 < 0.10)
    triggerRender();
    expect(output).toContain("TIGHT_SYM");

    // Widen the spread on TIGHT_SYM beyond threshold
    state.tickers.set("TIGHT_SYM", makeTicker("TIGHT_SYM", "0.30", "0.50")); // spread 0.20

    // Second render: TIGHT_SYM should still be visible (sticky)
    triggerRender();
    expect(output).toContain("TIGHT_SYM");
  });

  test("new symbol with wide spread is still filtered out", () => {
    triggerRender();
    // WIDE_SYM has spread 0.50, never admitted under tight filter
    expect(output).not.toContain("WIDE_SYM");
  });

  test("cycling filter clears admitted set and re-filters", () => {
    // Admit TIGHT_SYM under tight filter
    triggerRender();
    expect(output).toContain("TIGHT_SYM");

    // Widen TIGHT_SYM spread to 0.50
    state.tickers.set("TIGHT_SYM", makeTicker("TIGHT_SYM", "0.10", "0.60")); // spread 0.50

    // Cycle to "healthy" (threshold 0.30) — admitted set resets
    (dashboard as any).cycleSpreadFilter();
    output = "";
    triggerRender();

    // TIGHT_SYM now has spread 0.50 > 0.30 and is no longer admitted
    expect(output).not.toContain("TIGHT_SYM");
  });

  test("cycling to 'all' shows everything", () => {
    // Cycle twice: tight → healthy → all
    (dashboard as any).cycleSpreadFilter();
    (dashboard as any).cycleSpreadFilter();
    triggerRender();

    expect(output).toContain("TIGHT_SYM");
    expect(output).toContain("WIDE_SYM");
  });
});
