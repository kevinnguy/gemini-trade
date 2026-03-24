import { signRequest } from "./auth.ts";

const BASE_URL = "https://api.gemini.com";

export class GeminiClient {
  constructor(
    private apiKey: string,
    private apiSecret: string,
    private baseUrl = BASE_URL
  ) {}

  async get<T>(path: string): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`);
    if (!res.ok) {
      const err = (await res.json().catch(() => ({ message: res.statusText }))) as Record<string, string>;
      throw new Error(`GET ${path} failed (${res.status}): ${err.message ?? err.reason ?? JSON.stringify(err)}`);
    }
    return res.json() as Promise<T>;
  }

  async post<T>(path: string, body?: Record<string, unknown>): Promise<T> {
    const { payload, signature } = signRequest(this.apiSecret, path, body);

    const res = await fetch(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        "Content-Length": "0",
        "X-GEMINI-APIKEY": this.apiKey,
        "X-GEMINI-PAYLOAD": payload,
        "X-GEMINI-SIGNATURE": signature,
        "Cache-Control": "no-cache",
      },
    });

    if (!res.ok) {
      const err = (await res.json().catch(() => ({ message: res.statusText }))) as Record<string, string>;
      throw new Error(`POST ${path} failed (${res.status}): ${err.message ?? err.reason ?? JSON.stringify(err)}`);
    }

    return res.json() as Promise<T>;
  }
}
