import crypto from "node:crypto";
import WS from "ws";
import type { BookTicker, RawBookTicker, WsState, WsEvents } from "./types.ts";

const DEFAULT_WS_URL = "wss://ws.gemini.com";
const MAX_RECONNECT_DELAY = 30_000;

type EventKey = keyof WsEvents;

interface GeminiWebSocketOptions {
  apiKey?: string;
  apiSecret?: string;
  baseWsUrl?: string;
}

export class GeminiWebSocket {
  private ws: WS | null = null;
  private state: WsState = "disconnected";
  private subscriptions = new Set<string>();
  private listeners = new Map<EventKey, Set<Function>>();
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private shouldReconnect = true;
  private msgId = 0;
  private apiKey?: string;
  private apiSecret?: string;
  private baseWsUrl: string;

  constructor(opts: GeminiWebSocketOptions = {}) {
    this.apiKey = opts.apiKey;
    this.apiSecret = opts.apiSecret;
    this.baseWsUrl = opts.baseWsUrl ?? DEFAULT_WS_URL;
  }

  connect(): void {
    if (this.state === "connecting" || this.state === "connected") return;

    this.state = "connecting";
    this.shouldReconnect = true;

    const wsOpts: WS.ClientOptions = {};

    // Add auth headers if credentials provided (needed for order streams)
    if (this.apiKey && this.apiSecret) {
      const nonce = Math.floor(Date.now() / 1000).toString();
      const payload = Buffer.from(nonce).toString("base64");
      const signature = crypto
        .createHmac("sha384", this.apiSecret)
        .update(payload)
        .digest("hex");

      wsOpts.headers = {
        "X-GEMINI-APIKEY": this.apiKey,
        "X-GEMINI-NONCE": nonce,
        "X-GEMINI-PAYLOAD": payload,
        "X-GEMINI-SIGNATURE": signature,
      };
    }

    this.ws = new WS(this.baseWsUrl, wsOpts);

    this.ws.on("open", () => {
      this.state = "connected";
      this.reconnectAttempt = 0;
      this.emit("open");

      // Re-send subscriptions on reconnect
      if (this.subscriptions.size > 0) {
        this.sendSubscribe([...this.subscriptions]);
      }
    });

    this.ws.on("message", (data) => {
      this.handleMessage(data.toString());
    });

    this.ws.on("close", (code, reason) => {
      this.state = "disconnected";
      this.ws = null;
      this.emit("close", code, reason.toString());
      this.scheduleReconnect();
    });

    this.ws.on("error", (err) => {
      this.emit("error", err);
    });
  }

  subscribe(symbols: string[]): void {
    const streams = symbols.map((s) => `${s}@bookTicker`);
    for (const stream of streams) {
      this.subscriptions.add(stream);
    }
    if (this.state === "connected") {
      this.sendSubscribe(streams);
    }
  }

  unsubscribe(symbols: string[]): void {
    const streams = symbols.map((s) => `${s}@bookTicker`);
    for (const stream of streams) {
      this.subscriptions.delete(stream);
    }
    if (this.state === "connected" && this.ws) {
      this.ws.send(JSON.stringify({
        id: String(++this.msgId),
        method: "unsubscribe",
        params: streams,
      }));
    }
  }

  on<K extends EventKey>(event: K, fn: WsEvents[K]): void {
    let fns = this.listeners.get(event);
    if (!fns) {
      fns = new Set();
      this.listeners.set(event, fns);
    }
    fns.add(fn);
  }

  off<K extends EventKey>(event: K, fn: WsEvents[K]): void {
    this.listeners.get(event)?.delete(fn);
  }

  close(): void {
    this.shouldReconnect = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.state = "disconnected";
  }

  get connected(): boolean {
    return this.state === "connected";
  }

  private sendSubscribe(streams: string[]): void {
    if (!this.ws) return;
    // Batch subscriptions in groups of 5 to avoid overloading
    const batchSize = 5;
    for (let i = 0; i < streams.length; i += batchSize) {
      const batch = streams.slice(i, i + batchSize);
      const msg = JSON.stringify({
        id: String(++this.msgId),
        method: "subscribe",
        params: batch,
      });
      if (i === 0) {
        this.ws.send(msg);
      } else {
        // Stagger batches slightly
        setTimeout(() => {
          if (this.ws && this.state === "connected") {
            this.ws.send(msg);
          }
        }, (i / batchSize) * 200);
      }
    }
  }

  private handleMessage(data: string): void {
    const msg = JSON.parse(data) as Record<string, unknown>;

    // BookTicker: identified by presence of 's' field with bid/ask data
    if (msg.s !== undefined && msg.b !== undefined) {
      const raw = msg as unknown as RawBookTicker;
      // Skip empty updates (b="" means no bid)
      if (!raw.b && !raw.a) return;
      const ticker: BookTicker = {
        symbol: raw.s,
        bestBid: raw.b,
        bestAsk: raw.a,
        bidQty: raw.B,
        askQty: raw.A,
      };
      this.emit("bookTicker", ticker);
    }
  }

  private emit<K extends EventKey>(event: K, ...args: Parameters<WsEvents[K]>): void {
    const fns = this.listeners.get(event);
    if (!fns) return;
    for (const fn of fns) {
      (fn as (...a: unknown[]) => void)(...args);
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect) return;
    const delay = Math.min(1000 * 2 ** this.reconnectAttempt, MAX_RECONNECT_DELAY);
    // Emit error so dashboard can display reconnect status
    this.emit("error", new Error(`Reconnecting in ${delay}ms (attempt ${this.reconnectAttempt + 1})`));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectAttempt++;
      this.connect();
    }, delay);
  }
}
