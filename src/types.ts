export interface GeminiError {
  result: "error";
  reason: string;
  message: string;
}

export interface PredictionEvent {
  eventId: string;
  title: string;
  status: string;
  category: string;
  markets: PredictionMarket[];
}

export interface PredictionMarket {
  symbol: string;
  outcome: string;
  lastPrice: string;
  bidPrice: string;
  askPrice: string;
}

export interface Position {
  symbol: string;
  side: "yes" | "no";
  quantity: string;
  avgPrice: string;
}

export interface RawBookTicker {
  s: string;
  b: string;
  a: string;
  B: string;
  A: string;
}

export interface BookTicker {
  symbol: string;
  bestBid: string;
  bestAsk: string;
  bidQty: string;
  askQty: string;
}

export interface Balance {
  type: string;
  currency: string;
  amount: string;
  available: string;
  availableForWithdrawal: string;
}

export interface Rule {
  id: string;
  symbol: string;
  condition: "below" | "above";
  price: string;
  side: "BUY" | "SELL";
  outcome: "YES" | "NO";
  quantity: string;
  enabled: boolean;
  triggered: boolean;
}

export interface OrderParams {
  symbol: string;
  side: "buy" | "sell";
  type: "exchange limit";
  price: string;
  quantity: string;
  options: string[];
}

export interface OrderResult {
  order_id: string;
  symbol: string;
  side: string;
  price: string;
  original_amount: string;
  executed_amount: string;
  is_live: boolean;
  is_cancelled: boolean;
}

export type SpreadFilter = "tight" | "healthy" | "all";

export interface DashboardState {
  balance: Balance | null;
  positions: Position[];
  tickers: Map<string, BookTicker>;
  rules: Rule[];
  logs: string[];
  wsConnected: boolean;
  spreadFilter: SpreadFilter;
}

export type WsState = "disconnected" | "connecting" | "connected";

export interface WsEvents {
  bookTicker: (data: BookTicker) => void;
  open: () => void;
  close: (code: number, reason: string) => void;
  error: (err: Error) => void;
}
