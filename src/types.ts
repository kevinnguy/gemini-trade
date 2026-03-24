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
