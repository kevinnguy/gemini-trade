import crypto from "node:crypto";

export function signRequest(
  apiSecret: string,
  path: string,
  body?: Record<string, unknown>
): { payload: string; signature: string } {
  const nonce = Date.now();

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
