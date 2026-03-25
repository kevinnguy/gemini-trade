import crypto from "node:crypto";

let lastNonce = 0;

export function signRequest(
  apiSecret: string,
  path: string,
  body?: Record<string, unknown>
): { payload: string; signature: string } {
  const now = Date.now();
  lastNonce = now > lastNonce ? now : lastNonce + 1;
  const nonce = lastNonce;

  const payloadObj = {
    request: path,
    nonce,
    ...body,
  };

  const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64");

  const signature = crypto
    .createHmac("sha384", apiSecret)
    .update(payload)
    .digest("hex");

  return { payload, signature };
}
