export interface AgentInfo { name: string; role: "analyst" | "trader"; specialty: string; watches: string }

export const ANALYSTS: readonly AgentInfo[] = [
  { name: "Sung Jinwoo", role: "analyst", specialty: "Trend", watches: "15-minute EMA 9, 21 and 50" },
  { name: "Tanjiro", role: "analyst", specialty: "Momentum", watches: "RSI and MACD on 5-minute candles" },
  { name: "Erwin", role: "analyst", specialty: "Volatility", watches: "ATR expansion and squeeze breaks" },
  { name: "Mikasa", role: "analyst", specialty: "Structure", watches: "Swing highs, swing lows and range breaks" },
  { name: "Zenitsu", role: "analyst", specialty: "Order book", watches: "Live depth imbalance and spread, or volume flow" },
  { name: "Armin", role: "analyst", specialty: "Macro and regime", watches: "Hourly regime, trend strength and event risk" },
  { name: "Rengoku", role: "analyst", specialty: "Mean reversion", watches: "Bollinger stretch when the market is ranging" },
  { name: "Igris", role: "analyst", specialty: "Timeframe alignment", watches: "Agreement across 5m, 15m and 1h" },
  { name: "Shinobu", role: "analyst", specialty: "Sentiment", watches: "Funding rate crowding and price extremes" },
];
export const TRADERS: readonly AgentInfo[] = [
  { name: "Levi", role: "trader", specialty: "Risk and veto", watches: "Cost, spread, drawdown and margin" },
  { name: "All Might", role: "trader", specialty: "Trend trades", watches: "Trend, structure and alignment" },
  { name: "Vegeta", role: "trader", specialty: "Fast breakouts", watches: "Momentum, volatility and order flow" },
];
export const AGENTS: readonly AgentInfo[] = [...ANALYSTS, ...TRADERS];
