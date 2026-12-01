import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeSymbol,
  loadUniverse,
  normalizeBinanceKlines,
  normalizeKlines,
  normalizeOkxKlines,
  okxInstrumentIdForSymbol,
} from "../server.mjs";

function trendBars(count, direction = 1, stepMs = 86_400_000) {
  return Array.from({ length: count }, (_, index) => {
    const close = 1_000 + direction * index;
    return {
      t: new Date(index * stepMs).toISOString().slice(0, 10),
      ts: index * stepMs,
      o: close - direction * 0.1,
      h: close + 0.2,
      l: close - 0.2,
      c: close,
      v: 1,
      turnover: close,
    };
  });
}

const steps = {
  "15m": 900_000,
  "1H": 3_600_000,
  "4H": 14_400_000,
  "1D": 86_400_000,
};

const bars = (timeframe, side, count = 300) => trendBars(count, side === "long" ? 1 : -1, steps[timeframe]);

function weakeningOpportunityBars(timeframe, baselineSide, wickSizes = [5, 10, 15]) {
  const opportunitySide = baselineSide === "short" ? "long" : "short";
  const result = bars(timeframe, opportunitySide);
  wickSizes.forEach((wick, index) => {
    const bar = result.at(index - wickSizes.length);
    bar.h = bar.c + wick;
    bar.l = bar.c - wick;
  });
  return result;
}
const symbol = { symbol: "TESTUSDT", name: "Test", category: "Tests", market: "linear" };

test("loads, groups, and normalizes the configured symbol universe", async () => {
  const symbols = await loadUniverse();
  assert.equal(symbols.length, 147);
  assert.ok(symbols.some((item) => item.symbol === "SKHYNIXUSDT" && item.category === "TradFi & Commodities"));
  assert.ok(symbols.some((item) => item.symbol === "RAYDIUMUSDT" && item.category === "Crypto"));
  assert.ok(symbols.every((item) => item.market === "linear"));
});

test("drops the current unfinished Bybit candle and sorts oldest first", () => {
  const day = 86_400_000;
  const now = 3 * day + day / 2;
  const payload = { result: { list: [
    [String(3 * day), "3", "4", "2", "3.5", "1", "3.5"],
    [String(day), "1", "2", "0", "1.5", "1", "1.5"],
    [String(2 * day), "2", "3", "1", "2.5", "1", "2.5"],
  ] } };
  const normalized = normalizeKlines(payload, "D", now);
  assert.deepEqual(normalized.map((bar) => bar.ts), [day, 2 * day]);
});

test("drops the current unfinished Binance candle using its close time", () => {
  const day = 86_400_000;
  const now = 3 * day + day / 2;
  const payload = [
    [3 * day, "3", "4", "2", "3.5", "1", 4 * day - 1, "3.5", 1, "0", "0", "0"],
    [day, "1", "2", "0", "1.5", "1", 2 * day - 1, "1.5", 1, "0", "0", "0"],
    [2 * day, "2", "3", "1", "2.5", "1", 3 * day - 1, "2.5", 1, "0", "0", "0"],
  ];
  const normalized = normalizeBinanceKlines(payload, "1d", now);
  assert.deepEqual(normalized.map((bar) => bar.ts), [day, 2 * day]);
  assert.deepEqual(normalized.map((bar) => bar.turnover), [1.5, 2.5]);
});

test("keeps only confirmed OKX candles and sorts oldest first", () => {
  const day = 86_400_000;
  const payload = { code: "0", data: [
    [String(3 * day), "3", "4", "2", "3.5", "1", "1", "3.5", "0"],
    [String(2 * day), "2", "3", "1", "2.5", "1", "1", "2.5", "1"],
    [String(day), "1", "2", "0", "1.5", "1", "1", "1.5", "1"],
  ] };
  const normalized = normalizeOkxKlines(payload);
  assert.deepEqual(normalized.map((bar) => bar.ts), [day, 2 * day]);
  assert.deepEqual(normalized.map((bar) => bar.turnover), [1.5, 2.5]);
});

test("maps configured aliases to OKX USDT perpetual instrument ids", () => {
  assert.equal(okxInstrumentIdForSymbol("BTCUSDT"), "BTC-USDT-SWAP");
  assert.equal(okxInstrumentIdForSymbol("1000PEPEUSDT"), "PEPE-USDT-SWAP");
  assert.equal(okxInstrumentIdForSymbol("SHIB1000USDT"), "SHIB-USDT-SWAP");
  assert.equal(okxInstrumentIdForSymbol("PUMPFUNUSDT"), "PUMP-USDT-SWAP");
  assert.equal(okxInstrumentIdForSymbol("RAYDIUMUSDT"), "RAY-USDT-SWAP");
});

test("daily and 4H short select the largest weakening opposite LRC25 opportunity", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    weakeningOpportunityBars("15m", "short"),
    weakeningOpportunityBars("1H", "short"),
    bars("4H", "short"),
  );
  assert.equal(result.dailySide, "short");
  assert.equal(result.h4Side, "short");
  assert.equal(result.baselinePassed, true);
  assert.equal(result.side, "short");
  assert.deepEqual(result.matchedTimeframes, ["1H"]);
  assert.equal(result.selectedTimeframe, "1H");
  assert.ok(result.selectedLrc25Angle > 0);
  assert.ok(result.selectedLrc25Angle > 20);
  assert.equal(result.selectedLrc25Weakening3, true);
  assert.ok(Math.abs(result.selectedRecentLrc25Angles[0]) > Math.abs(result.selectedRecentLrc25Angles[1]));
  assert.ok(Math.abs(result.selectedRecentLrc25Angles[1]) > Math.abs(result.selectedRecentLrc25Angles[2]));
});

test("15m can independently produce an opportunity", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    weakeningOpportunityBars("15m", "short"),
    bars("1H", "short"),
    bars("4H", "short"),
  );
  const confirmation = result.confirmations.find((item) => item.timeframe === "15m");
  assert.equal(confirmation.lrc25Side, "long");
  assert.equal(confirmation.anglePassed, true);
  assert.equal(confirmation.weakening3, true);
  assert.equal(confirmation.higherTimeframeSide, "short");
  assert.equal(confirmation.higherTimeframePassed, true);
  assert.equal(result.selectedTimeframe, "15m");
  assert.equal(result.side, "short");
});

test("rejects a 15m opportunity unless 1H LRC25 confirms the trade direction", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    weakeningOpportunityBars("15m", "short"),
    bars("1H", "long"),
    bars("4H", "short"),
  );
  const confirmation = result.confirmations.find((item) => item.timeframe === "15m");
  assert.equal(confirmation.directionPassed, true);
  assert.equal(confirmation.weakening3, true);
  assert.equal(confirmation.higherTimeframeSide, "long");
  assert.equal(confirmation.higherTimeframePassed, false);
  assert.equal(confirmation.passed, false);
  assert.equal(result.selectedTimeframe, null);
});

test("applies the LRC25 weakening rule symmetrically to long opportunities", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "long"),
    bars("15m", "long"),
    weakeningOpportunityBars("1H", "long"),
    bars("4H", "long"),
  );
  assert.equal(result.side, "long");
  assert.equal(result.selectedTimeframe, "1H");
  assert.ok(result.selectedLrc25Angle < 0);
});

test("rejects opportunities when daily and 4H LRC25 directions differ", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    weakeningOpportunityBars("15m", "short"),
    weakeningOpportunityBars("1H", "short"),
    bars("4H", "long"),
  );
  assert.equal(result.baselinePassed, false);
  assert.equal(result.selectedTimeframe, null);
});

test("rejects a low timeframe LRC25 in the baseline direction", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    weakeningOpportunityBars("15m", "long"),
    bars("1H", "short"),
    bars("4H", "short"),
  );
  assert.equal(result.confirmationPassed, false);
  assert.equal(result.selectedTimeframe, null);
});

test("requires three consecutive weakening LRC25 values", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    bars("15m", "long"),
    bars("1H", "short"),
    bars("4H", "short"),
  );
  const confirmation = result.confirmations.find((item) => item.timeframe === "15m");
  assert.equal(confirmation.directionPassed, true);
  assert.equal(confirmation.weakening3, false);
  assert.equal(result.confirmationPassed, false);
});

test("requires the current opposite LRC25 angle to exceed 20 degrees", () => {
  const shallowLong = weakeningOpportunityBars("15m", "short", [100, 150, 200]);
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    shallowLong,
    bars("1H", "short"),
    bars("4H", "short"),
  );
  const confirmation = result.confirmations.find((item) => item.timeframe === "15m");
  assert.ok(confirmation.lrc25Angle > 0 && confirmation.lrc25Angle <= 20);
  assert.equal(confirmation.anglePassed, false);
  assert.equal(result.selectedTimeframe, null);
});

test("requires 27 closed bars for each opportunity timeframe", () => {
  assert.throws(() => analyzeSymbol(
    symbol,
    bars("1D", "short"),
    bars("15m", "long", 26),
    bars("1H", "long"),
    bars("4H", "short"),
  ), /27 are required/);
});
