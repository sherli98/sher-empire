export type Side = "long" | "short";
export type Direction = Side | "flat";

export interface Candle { t: number; o: number; h: number; l: number; c: number; v: number }

export interface OrderBook {
  /** [price, quantity in base units], best first */
  bids: [number, number][];
  asks: [number, number][];
}

export interface Funding { rate: number; nextAtMs: number }

export interface AgentVote {
  agent: string;
  role: "analyst" | "trader";
  /** -1 (max short) .. +1 (max long) */
  score: number;
  direction: Direction;
  weight: number;
  reasoning: string;
}

export interface Position {
  id: string;
  symbol: string;
  side: Side;
  qty: number;
  initialQty: number;
  entryPrice: number;
  markPrice: number;
  stopPrice: number;
  initialStop: number;
  tp1Price: number;
  tp2Price: number;
  bestPrice: number;
  atr15m: number;
  leverage: number;
  margin: number;
  initialMargin: number;
  riskUsd: number;
  grossPnl: number;
  feesPaid: number;
  fundingPaid: number;
  partialTaken: boolean;
  conviction: number;
  regime: string;
  votes: { agent: string; score: number; weight: number }[];
  fundingRate: number;
  nextFundingAtMs: number | null;
  openedAtMs: number;
  lastCheckedAtMs: number;
}

export type CloseReason =
  | "stop_loss" | "trailing_stop" | "take_profit_2" | "time_exit" | "kill_switch" | "liquidated";
