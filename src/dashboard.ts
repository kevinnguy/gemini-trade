import type { DashboardState, Rule, SpreadFilter } from "./types.ts";
import { RulesEngine } from "./rules.ts";

// ANSI escape codes
const ESC = "\x1b[";
const CURSOR_HOME = `${ESC}H`;
const CURSOR_HIDE = `${ESC}?25l`;
const CURSOR_SHOW = `${ESC}?25h`;
const CLEAR_LINE = `${ESC}2K`;
const BOLD = `${ESC}1m`;
const DIM = `${ESC}2m`;
const RESET = `${ESC}0m`;
const GREEN = `${ESC}32m`;
const RED = `${ESC}31m`;
const YELLOW = `${ESC}33m`;
const CYAN = `${ESC}36m`;

const HLINE = "─";

type InputStep = "symbol" | "condition" | "price" | "side" | "outcome" | "quantity";

interface InputState {
  active: boolean;
  step: InputStep;
  buffer: string;
  symbol: string;
  condition: "below" | "above";
  side: "BUY" | "SELL";
  outcome: "YES" | "NO";
  price: string;
}

export class Dashboard {
  private dirty = false;
  private renderTimer: ReturnType<typeof setTimeout> | null = null;
  private input: InputState = this.freshInput();
  private symbolList: string[] = [];
  private showHelp = false;
  private tickCount = 0;
  private tickRate = 0;
  private tickInterval: ReturnType<typeof setInterval> | null = null;
  private lastRenderMs = 0;
  private admittedSymbols = new Set<string>();
  onQuit: (() => void) | null = null;

  constructor(
    private state: DashboardState,
    private engine: RulesEngine
  ) {}

  start(): void {
    process.stdout.write(CURSOR_HIDE);
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (key: string) => this.handleKey(key));
    }
    process.stdout.on("resize", () => this.render());

    // Tick rate: snapshot count every second
    this.tickInterval = setInterval(() => {
      this.tickRate = this.tickCount;
      this.tickCount = 0;
      this.markDirty();
    }, 1000);

    // Build symbol list from tickers for numbered selection
    this.updateSymbolList();
    this.render();
  }

  stop(): void {
    process.stdout.write(CURSOR_SHOW + `${ESC}2J` + CURSOR_HOME);
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false);
      process.stdin.pause();
    }
    if (this.renderTimer) clearTimeout(this.renderTimer);
    if (this.tickInterval) clearInterval(this.tickInterval);
  }

  markDirty(): void {
    if (this.dirty) return;
    this.dirty = true;
    this.renderTimer = setTimeout(() => {
      this.dirty = false;
      this.updateSymbolList();
      this.render();
    }, 100);
  }

  recordTick(): void {
    this.tickCount++;
  }

  private updateSymbolList(): void {
    this.symbolList = [...this.state.tickers.keys()].sort();
  }

  private freshInput(): InputState {
    return {
      active: false,
      step: "symbol",
      buffer: "",
      symbol: "",
      condition: "below",
      side: "BUY",
      outcome: "YES",
      price: "",
    };
  }

  private cols(): number {
    return process.stdout.columns || 80;
  }

  private rows(): number {
    return process.stdout.rows || 24;
  }

  private pad(str: string, len: number): string {
    // Strip ANSI for length calc
    const visible = str.replace(/\x1b\[[0-9;]*m/g, "");
    if (visible.length >= len) return str;
    return str + " ".repeat(len - visible.length);
  }

  private line(text: string): string {
    return this.pad(text, this.cols()) + "\n";
  }

  private divider(): string {
    return `${DIM}${HLINE.repeat(this.cols())}${RESET}\n`;
  }

  private renderHelp(): void {
    const maxRows = this.rows();
    let out = CURSOR_HOME;

    out += this.line(`${CYAN}${BOLD} HELP - Key Commands ${RESET}`);
    out += this.divider();
    out += this.line(`  ${BOLD}Navigation${RESET}`);
    out += this.line(`    ${CYAN}h${RESET}  Toggle this help view`);
    out += this.line(`    ${CYAN}q${RESET}  Quit the dashboard`);
    out += this.line(`    ${CYAN}f${RESET}  Cycle spread filter (tight → healthy → all)`);
    out += this.line("");
    out += this.line(`  ${BOLD}Rules${RESET}`);
    out += this.line(`    ${CYAN}r${RESET}  Add a new auto-trade rule`);
    out += this.line(`    ${CYAN}d${RESET}  Delete a rule`);
    out += this.line(`    ${CYAN}t${RESET}  Toggle a rule on/off`);
    out += this.line("");
    out += this.line(`  ${BOLD}Adding a Rule${RESET}`);
    out += this.line(`    1. Press ${CYAN}r${RESET} to start`);
    out += this.line(`    2. Enter symbol (# from price list or full name)`);
    out += this.line(`    3. Condition: ${CYAN}b${RESET}=below, ${CYAN}a${RESET}=above`);
    out += this.line(`    4. Price threshold (0.01 - 0.99)`);
    out += this.line(`    5. Side: ${CYAN}b${RESET}=buy, ${CYAN}s${RESET}=sell`);
    out += this.line(`    6. Outcome: ${CYAN}y${RESET}=YES, ${CYAN}n${RESET}=NO`);
    out += this.line(`    7. Quantity (number of contracts)`);
    out += this.line(`    ${DIM}Press Esc at any time to cancel${RESET}`);
    out += this.line("");
    out += this.line(`  ${BOLD}Performance Metrics${RESET}`);
    out += this.line(`    ${DIM}RAM${RESET}     Process resident set size (RSS)`);
    out += this.line(`    ${DIM}Heap${RESET}    V8 heap used / total allocated`);
    out += this.line(`    ${DIM}Ticks${RESET}   WebSocket bookTicker messages per second`);
    out += this.line(`    ${DIM}Render${RESET}  Time to build and write one frame`);
    out += this.divider();
    out += this.line(`  ${DIM}Press h to return to dashboard${RESET}`);

    const linesWritten = out.split("\n").length;
    for (let i = linesWritten; i < maxRows; i++) {
      out += CLEAR_LINE + "\n";
    }
    process.stdout.write(out);
  }

  private render(): void {
    const renderStart = performance.now();

    if (this.showHelp) {
      this.renderHelp();
      return;
    }

    const w = this.cols();
    const maxRows = this.rows();
    let out = CURSOR_HOME;

    // Header
    const title = " GEMINI PREDICTION MARKETS ";
    const padLen = Math.max(0, Math.floor((w - title.length) / 2));
    out += this.line(`${CYAN}${BOLD}${"═".repeat(padLen)}${title}${"═".repeat(padLen)}${RESET}`);

    // Balance
    const bal = this.state.balance;
    if (bal) {
      out += this.line(`  Balance: ${BOLD}$${bal.amount}${RESET} total | ${GREEN}$${bal.available}${RESET} available`);
    } else {
      out += this.line(`  Balance: ${DIM}loading...${RESET}`);
    }

    out += this.divider();

    // Positions
    const positions = this.state.positions;
    if (positions.length === 0) {
      out += this.line(`  ${DIM}No open positions${RESET}`);
    } else {
      out += this.line(`  ${BOLD}Positions${RESET}`);
      out += this.line(`  ${"Symbol".padEnd(40)} ${"Side".padEnd(6)} ${"Qty".padEnd(8)} ${"Avg Price".padEnd(10)}`);
      for (const p of positions) {
        const sideColor = p.side === "yes" ? GREEN : RED;
        out += this.line(`  ${p.symbol.padEnd(40)} ${sideColor}${p.side.toUpperCase().padEnd(6)}${RESET} ${p.quantity.padEnd(8)} $${p.avgPrice}`);
      }
    }

    out += this.divider();

    // Live Prices
    const filterLabel = this.spreadFilterLabel();
    out += this.line(`  ${BOLD}Live Prices${RESET} ${DIM}[${filterLabel}]${RESET}`);
    out += this.line(`  ${"#".padEnd(4)} ${"Symbol".padEnd(40)} ${"Bid".padEnd(8)} ${"Ask".padEnd(8)} ${"Spread".padEnd(8)}`);

    const spreadThreshold = this.spreadThreshold();
    let priceRowCount = 0;
    const maxPriceRows = Math.max(3, maxRows - 18 - this.state.rules.length);
    for (const sym of this.symbolList) {
      if (priceRowCount >= maxPriceRows) break;
      const t = this.state.tickers.get(sym);
      if (!t) continue;
      const bid = parseFloat(t.bestBid) || 0;
      const ask = parseFloat(t.bestAsk) || 0;
      if (bid === 0 && ask === 0) continue;
      const spread = ask - bid;
      if (!this.admittedSymbols.has(sym)) {
        if (spreadThreshold !== null && spread >= spreadThreshold) continue;
        this.admittedSymbols.add(sym);
      }
      const spreadColor = spread < 0.1 ? GREEN : spread < 0.3 ? YELLOW : RED;
      const idx = (priceRowCount + 1).toString();
      out += this.line(`  ${idx.padEnd(4)} ${sym.padEnd(40)} ${GREEN}${t.bestBid.padEnd(8)}${RESET} ${RED}${t.bestAsk.padEnd(8)}${RESET} ${spreadColor}${spread.toFixed(2).padEnd(8)}${RESET}`);
      priceRowCount++;
    }
    if (priceRowCount === 0) {
      out += this.line(`  ${DIM}Waiting for data...${RESET}`);
    }

    out += this.divider();

    // Rules
    const rules = this.state.rules;
    out += this.line(`  ${BOLD}Rules${RESET} (${rules.length})`);
    if (rules.length === 0) {
      out += this.line(`  ${DIM}No rules. Press 'r' to add one.${RESET}`);
    } else {
      for (let i = 0; i < rules.length; i++) {
        const r = rules[i]!;
        let status: string;
        if (r.triggered) {
          status = `${YELLOW}TRIGGERED${RESET}`;
        } else if (r.enabled) {
          status = `${GREEN}ARMED${RESET}`;
        } else {
          status = `${DIM}OFF${RESET}`;
        }
        const shortSym = r.symbol.length > 30 ? r.symbol.slice(0, 30) + "…" : r.symbol;
        out += this.line(`  ${(i + 1).toString().padEnd(3)} ${shortSym.padEnd(32)} ${r.condition.padEnd(6)} $${r.price.padEnd(6)} ${r.side.padEnd(4)} ${r.outcome.padEnd(3)} x${r.quantity.padEnd(4)} [${status}]`);
      }
    }

    out += this.divider();

    // Logs
    for (const log of this.state.logs.slice(-3)) {
      out += this.line(`  ${DIM}${log}${RESET}`);
    }

    // Performance metrics
    const mem = process.memoryUsage();
    const rssMb = (mem.rss / 1024 / 1024).toFixed(1);
    const heapMb = (mem.heapUsed / 1024 / 1024).toFixed(1);
    const heapTotalMb = (mem.heapTotal / 1024 / 1024).toFixed(1);
    out += this.line(`  ${DIM}RAM: ${rssMb}MB rss | Heap: ${heapMb}/${heapTotalMb}MB | Ticks: ${this.tickRate}/s | Render: ${this.lastRenderMs.toFixed(1)}ms${RESET}`);

    // Status bar / input
    if (this.input.active) {
      out += this.renderInput();
    } else {
      const wsStatus = this.state.wsConnected ? `${GREEN}connected${RESET}` : `${RED}disconnected${RESET}`;
      const time = new Date().toLocaleTimeString();
      const filterMode = this.state.spreadFilter;
      out += this.line(`  ${DIM}[h]elp [q]uit [r]ule [d]elete [t]oggle [f]ilter${RESET} | Filter: ${CYAN}${filterMode}${RESET} | WS: ${wsStatus} | ${time}`);
    }

    // Clear remaining lines
    const linesWritten = out.split("\n").length;
    for (let i = linesWritten; i < maxRows; i++) {
      out += CLEAR_LINE + "\n";
    }

    this.lastRenderMs = performance.now() - renderStart;
    process.stdout.write(out);
  }

  private renderInput(): string {
    const prompts: Record<InputStep, string> = {
      symbol: `Symbol (# or name): ${this.input.buffer}`,
      condition: `Condition [b]elow/[a]bove: ${this.input.buffer}`,
      price: `Price threshold: ${this.input.buffer}`,
      side: `Side [b]uy/[s]ell: ${this.input.buffer}`,
      outcome: `Outcome [y]es/[n]o: ${this.input.buffer}`,
      quantity: `Quantity: ${this.input.buffer}`,
    };
    return this.line(`  ${CYAN}Add Rule>${RESET} ${prompts[this.input.step]} ${DIM}(Esc to cancel)${RESET}`);
  }

  private handleKey(key: string): void {
    // Ctrl+C always quits
    if (key === "\x03") {
      this.onQuit?.();
      return;
    }

    if (this.showHelp) {
      if (key === "h" || key === "q" || key === "\x1b") {
        this.showHelp = false;
        this.render();
      }
      return;
    }

    if (this.input.active) {
      this.handleInputKey(key);
      return;
    }

    switch (key) {
      case "h":
        this.showHelp = true;
        this.render();
        break;
      case "q":
        this.onQuit?.();
        break;
      case "r":
        this.input = this.freshInput();
        this.input.active = true;
        this.render();
        break;
      case "d":
        this.handleDelete();
        break;
      case "t":
        this.handleToggle();
        break;
      case "f":
        this.cycleSpreadFilter();
        break;
    }
  }

  private handleInputKey(key: string): void {
    // Escape cancels
    if (key === "\x1b") {
      this.input = this.freshInput();
      this.render();
      return;
    }

    // Backspace
    if (key === "\x7f" || key === "\b") {
      this.input.buffer = this.input.buffer.slice(0, -1);
      this.render();
      return;
    }

    // Enter submits current step
    if (key === "\r") {
      this.advanceInput();
      return;
    }

    // Append printable characters
    if (key.length === 1 && key >= " ") {
      this.input.buffer += key;
      this.render();
    }
  }

  private advanceInput(): void {
    const buf = this.input.buffer.trim();

    switch (this.input.step) {
      case "symbol": {
        const num = parseInt(buf);
        if (num > 0 && num <= this.symbolList.length) {
          this.input.symbol = this.symbolList[num - 1]!;
        } else if (buf) {
          this.input.symbol = buf;
        } else {
          return; // empty, stay on this step
        }
        this.input.buffer = "";
        this.input.step = "condition";
        break;
      }
      case "condition": {
        const c = buf.toLowerCase();
        if (c === "b" || c === "below") {
          this.input.condition = "below";
        } else if (c === "a" || c === "above") {
          this.input.condition = "above";
        } else {
          return;
        }
        this.input.buffer = "";
        this.input.step = "price";
        break;
      }
      case "price": {
        const p = parseFloat(buf);
        if (isNaN(p) || p <= 0 || p >= 1) return;
        this.input.price = buf;
        this.input.buffer = "";
        this.input.step = "side";
        break;
      }
      case "side": {
        const s = buf.toLowerCase();
        if (s === "b" || s === "buy") {
          this.input.side = "BUY";
        } else if (s === "s" || s === "sell") {
          this.input.side = "SELL";
        } else {
          return;
        }
        this.input.buffer = "";
        this.input.step = "outcome";
        break;
      }
      case "outcome": {
        const o = buf.toLowerCase();
        if (o === "y" || o === "yes") {
          this.input.outcome = "YES";
        } else if (o === "n" || o === "no") {
          this.input.outcome = "NO";
        } else {
          return;
        }
        this.input.buffer = "";
        this.input.step = "quantity";
        break;
      }
      case "quantity": {
        const q = parseInt(buf);
        if (isNaN(q) || q <= 0) return;
        // Create the rule
        const rule = this.engine.addRule({
          symbol: this.input.symbol,
          condition: this.input.condition,
          price: this.input.price,
          side: this.input.side,
          outcome: this.input.outcome,
          quantity: buf,
          enabled: true,
        });
        this.state.rules = this.engine.getRules();
        this.state.logs.push(`Rule ${rule.id} added: ${rule.condition} $${rule.price} on ${rule.symbol}`);
        if (this.state.logs.length > 5) this.state.logs.shift();
        this.input = this.freshInput();
        break;
      }
    }

    this.render();
  }

  private handleDelete(): void {
    const rules = this.state.rules;
    if (rules.length === 0) return;
    if (rules.length === 1) {
      this.engine.removeByIndex(0);
      this.state.rules = this.engine.getRules();
      this.state.logs.push("Deleted rule 1");
      if (this.state.logs.length > 5) this.state.logs.shift();
      this.render();
      return;
    }
    // Enter input mode for delete
    this.input = this.freshInput();
    this.input.active = true;
    this.input.step = "symbol"; // reuse symbol step for index
    // Override render for delete mode
    this.state.logs.push("Enter rule # to delete, then press Enter");
    if (this.state.logs.length > 5) this.state.logs.shift();
    this.render();
  }

  private cycleSpreadFilter(): void {
    const order: SpreadFilter[] = ["tight", "healthy", "all"];
    const idx = order.indexOf(this.state.spreadFilter);
    this.state.spreadFilter = order[(idx + 1) % order.length]!;
    this.admittedSymbols.clear();
    this.render();
  }

  private spreadThreshold(): number | null {
    switch (this.state.spreadFilter) {
      case "tight": return 0.10;
      case "healthy": return 0.30;
      case "all": return null;
    }
  }

  private spreadFilterLabel(): string {
    switch (this.state.spreadFilter) {
      case "tight": return "tight ≤0.10";
      case "healthy": return "healthy ≤0.30";
      case "all": return "all";
    }
  }

  private handleToggle(): void {
    const rules = this.state.rules;
    if (rules.length === 0) return;
    if (rules.length === 1) {
      this.engine.toggleByIndex(0);
      this.state.rules = this.engine.getRules();
      this.render();
      return;
    }
    // For simplicity, toggle the first armed/enabled rule
    // A more complete implementation would prompt for index
    this.engine.toggleByIndex(0);
    this.state.rules = this.engine.getRules();
    this.state.logs.push("Toggled rule 1");
    if (this.state.logs.length > 5) this.state.logs.shift();
    this.render();
  }
}
