export type AssetClass = "crypto" | "commodity" | "index" | "stock" | "forex";

export interface SymbolSpec {
  symbol: string;
  name: string;
  cls: AssetClass;
  source: "okx" | "yahoo";
  feedId: string;
  tradingView: string;
  decimals: number;
  /** Base units per OKX contract, used to turn book sizes into base units. */
  contractValue?: number;
  /** One-way slippage in bps when there is no live order book to walk. */
  slippageBps: number;
}

const s = (
  symbol: string, name: string, cls: AssetClass, feedId: string, tradingView: string,
  decimals: number, slippageBps: number, contractValue?: number,
): SymbolSpec => ({
  symbol, name, cls, source: cls === "crypto" ? "okx" : "yahoo", feedId, tradingView, decimals, slippageBps, contractValue,
});

export const SYMBOLS: readonly SymbolSpec[] = [
  s("BTC", "Bitcoin", "crypto", "BTC-USDT-SWAP", "OKX:BTCUSDT.P", 1, 1, 0.01),
  s("ETH", "Ethereum", "crypto", "ETH-USDT-SWAP", "OKX:ETHUSDT.P", 2, 1, 0.1),
  s("SOL", "Solana", "crypto", "SOL-USDT-SWAP", "OKX:SOLUSDT.P", 2, 2, 1),
  s("XRP", "XRP", "crypto", "XRP-USDT-SWAP", "OKX:XRPUSDT.P", 4, 2, 100),
  s("DOGE", "Dogecoin", "crypto", "DOGE-USDT-SWAP", "OKX:DOGEUSDT.P", 5, 2, 1000),
  s("XAU", "Gold", "commodity", "GC=F", "COMEX:GC1!", 1, 1),
  s("XAG", "Silver", "commodity", "SI=F", "COMEX:SI1!", 3, 2),
  s("WTI", "Crude oil", "commodity", "CL=F", "NYMEX:CL1!", 2, 2),
  s("SPY", "S&P 500 ETF", "index", "SPY", "AMEX:SPY", 2, 0.5),
  s("QQQ", "Nasdaq 100 ETF", "index", "QQQ", "NASDAQ:QQQ", 2, 0.5),
  s("NVDA", "Nvidia", "stock", "NVDA", "NASDAQ:NVDA", 2, 1),
  s("AAPL", "Apple", "stock", "AAPL", "NASDAQ:AAPL", 2, 1),
  s("TSLA", "Tesla", "stock", "TSLA", "NASDAQ:TSLA", 2, 1),
  s("AMZN", "Amazon", "stock", "AMZN", "NASDAQ:AMZN", 2, 1),
  s("JPM", "JPMorgan", "stock", "JPM", "NYSE:JPM", 2, 1.5),
  s("XOM", "Exxon Mobil", "stock", "XOM", "NYSE:XOM", 2, 1.5),
  s("LLY", "Eli Lilly", "stock", "LLY", "NYSE:LLY", 2, 2),
  s("EURUSD", "Euro / dollar", "forex", "EURUSD=X", "FX:EURUSD", 5, 0.5),
  // USDJPY is modelled as a USD-settled contract: PnL is the percentage move on USD notional.
  s("USDJPY", "Dollar / yen", "forex", "USDJPY=X", "FX:USDJPY", 3, 0.5),
];

export const SYMBOL_MAP: ReadonlyMap<string, SymbolSpec> = new Map(SYMBOLS.map((x) => [x.symbol, x]));
