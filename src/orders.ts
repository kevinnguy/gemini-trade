import type { GeminiClient } from "./client.ts";
import type { OrderParams, OrderResult } from "./types.ts";

export async function placeOrder(
  client: GeminiClient,
  params: OrderParams
): Promise<OrderResult> {
  return client.post<OrderResult>("/v1/order/new", {
    symbol: params.symbol,
    amount: params.quantity,
    price: params.price,
    side: params.side,
    type: params.type,
    options: params.options,
  });
}

export async function cancelOrder(
  client: GeminiClient,
  orderId: string
): Promise<OrderResult> {
  return client.post<OrderResult>("/v1/order/cancel", {
    order_id: orderId,
  });
}
