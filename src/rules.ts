import type { GeminiClient } from "./client.ts";
import type { Rule, BookTicker } from "./types.ts";
import { placeOrder } from "./orders.ts";

const RULES_PATH = "rules.json";

export class RulesEngine {
  private rules: Rule[] = [];
  onTrigger: ((rule: Rule, success: boolean, error?: string) => void) | null = null;

  constructor(private client: GeminiClient) {}

  async load(): Promise<void> {
    try {
      const file = Bun.file(RULES_PATH);
      if (await file.exists()) {
        const text = await file.text();
        this.rules = JSON.parse(text) as Rule[];
      }
    } catch {
      this.rules = [];
    }
  }

  private async save(): Promise<void> {
    await Bun.write(RULES_PATH, JSON.stringify(this.rules, null, 2));
  }

  addRule(params: Omit<Rule, "id" | "triggered">): Rule {
    const rule: Rule = {
      ...params,
      id: `rule_${Date.now()}`,
      triggered: false,
    };
    this.rules.push(rule);
    this.save();
    return rule;
  }

  removeRule(id: string): boolean {
    const idx = this.rules.findIndex((r) => r.id === id);
    if (idx === -1) return false;
    this.rules.splice(idx, 1);
    this.save();
    return true;
  }

  removeByIndex(index: number): boolean {
    if (index < 0 || index >= this.rules.length) return false;
    this.rules.splice(index, 1);
    this.save();
    return true;
  }

  toggleRule(id: string): void {
    const rule = this.rules.find((r) => r.id === id);
    if (!rule) return;
    rule.enabled = !rule.enabled;
    if (rule.enabled) rule.triggered = false;
    this.save();
  }

  toggleByIndex(index: number): void {
    const rule = this.rules[index];
    if (!rule) return;
    rule.enabled = !rule.enabled;
    if (rule.enabled) rule.triggered = false;
    this.save();
  }

  evaluate(ticker: BookTicker): void {
    for (const rule of this.rules) {
      if (!rule.enabled || rule.triggered) continue;
      if (rule.symbol !== ticker.symbol) continue;

      const threshold = parseFloat(rule.price);
      let triggered = false;

      if (rule.condition === "below") {
        const ask = parseFloat(ticker.bestAsk);
        if (ask > 0 && ask <= threshold) triggered = true;
      } else if (rule.condition === "above") {
        const bid = parseFloat(ticker.bestBid);
        if (bid > 0 && bid >= threshold) triggered = true;
      }

      if (triggered) {
        rule.triggered = true;
        this.save();
        this.executeOrder(rule);
      }
    }
  }

  private async executeOrder(rule: Rule): Promise<void> {
    try {
      await placeOrder(this.client, {
        symbol: rule.symbol,
        side: rule.side.toLowerCase() as "buy" | "sell",
        type: "exchange limit",
        price: rule.price,
        quantity: rule.quantity,
        options: ["immediate-or-cancel"],
      });
      this.onTrigger?.(rule, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.onTrigger?.(rule, false, msg);
    }
  }

  getRules(): Rule[] {
    return [...this.rules];
  }
}
