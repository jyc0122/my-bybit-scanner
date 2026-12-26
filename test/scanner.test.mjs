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

function structureOpportunityBars(timeframe, baselineSide, isBreak = true) {
  const direction = baselineSide === "short" ? 1 : -1;
  return bars(timeframe, "long", 200).map((bar, index) => {
    const i = index - 40;
    const move = i < 0 ? -40 + i : i < 40 ? -i : i < 80 ? i - 80 : i < 120
      ? (isBreak ? -2 : -0.5) * (i - 80)
      : (isBreak ? -80 : -20) + i - 120;
    const c = 1000 + direction * move;
    const wick = index === 199 ? 2 : 0.2;
    return { ...bar, c, o: c, h: c + wick, l: c - wick };
  });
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

test("daily and 4H short select the largest structure opposite LRC21 opportunity", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    structureOpportunityBars("15m", "short"),
    structureOpportunityBars("1H", "short"),
    bars("4H", "short"),
  );
  assert.equal(result.dailySide, "short");
  assert.equal(result.h4Side, "short");
  assert.equal(result.baselinePassed, true);
  assert.equal(result.side, "short");
  assert.deepEqual(result.matchedTimeframes, ["1H"]);
  assert.equal(result.selectedTimeframe, "1H");
  assert.ok(result.selectedLrc21Angle > 0);
  assert.ok(result.selectedLrc21Angle > 20);
  assert.equal(result.selectedStructure, "LL");
});

test("15m can independently produce an opportunity", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    structureOpportunityBars("15m", "short"),
    bars("1H", "short"),
    bars("4H", "short"),
  );
  const confirmation = result.confirmations.find((item) => item.timeframe === "15m");
  assert.equal(confirmation.lrc21Side, "long");
  assert.equal(confirmation.anglePassed, true);
  assert.equal(confirmation.structure, "LL");
  assert.equal(confirmation.higherTimeframeSide, "short");
  assert.equal(confirmation.higherTimeframePassed, true);
  assert.equal(result.selectedTimeframe, "15m");
  assert.equal(result.side, "short");
});

test("rejects a 15m opportunity unless 1H LRC21 confirms the trade direction", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    structureOpportunityBars("15m", "short"),
    bars("1H", "long"),
    bars("4H", "short"),
  );
  const confirmation = result.confirmations.find((item) => item.timeframe === "15m");
  assert.equal(confirmation.directionPassed, true);
  assert.equal(confirmation.structure, "LL");
  assert.equal(confirmation.higherTimeframeSide, "long");
  assert.equal(confirmation.higherTimeframePassed, false);
  assert.equal(confirmation.passed, false);
  assert.equal(result.selectedTimeframe, null);
});

test("applies the LRC21 structure rule symmetrically to long opportunities", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "long"),
    bars("15m", "long"),
    structureOpportunityBars("1H", "long"),
    bars("4H", "long"),
  );
  assert.equal(result.side, "long");
  assert.equal(result.selectedTimeframe, "1H");
  assert.ok(result.selectedLrc21Angle < 0);
  assert.equal(result.selectedStructure, "HH");
});

test("rejects opportunities when daily and 4H LRC21 directions differ", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    structureOpportunityBars("15m", "short"),
    structureOpportunityBars("1H", "short"),
    bars("4H", "long"),
  );
  assert.equal(result.baselinePassed, false);
  assert.equal(result.selectedTimeframe, null);
});

test("rejects a low timeframe LRC21 in the baseline direction", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    structureOpportunityBars("15m", "long"),
    bars("1H", "short"),
    bars("4H", "short"),
  );
  assert.equal(result.confirmationPassed, false);
  assert.equal(result.selectedTimeframe, null);
});

test("rejects a missing previous low", () => {
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    bars("15m", "long"),
    bars("1H", "short"),
    bars("4H", "short"),
  );
  const confirmation = result.confirmations.find((item) => item.timeframe === "15m");
  assert.equal(confirmation.directionPassed, true);
  assert.equal(confirmation.structure, null);
  assert.equal(result.confirmationPassed, false);
});

test("LL and HH require the latest close strictly inside the preceding swing price", () => {
  for (const side of ["short", "long"]) {
    const hourly = structureOpportunityBars("1H", side);
    const scan = () => analyzeSymbol(symbol, bars("1D", side), bars("15m", side),
      hourly, bars("4H", side));
    const initial = scan();
    assert.equal(initial.selectedTimeframe, "1H");
    const { referencePrice } = initial.confirmations[1];
    assert.equal(referencePrice, side === "short" ? 1000.2 : 999.8);
    for (const distance of [0, 1]) {
      const c = referencePrice + (side === "short" ? distance : -distance);
      Object.assign(hourly.at(-1), { c, h: c + 0.2, l: c - 0.2 });
      const result = scan();
      assert.equal(result.confirmations[1].structure, initial.selectedStructure);
      assert.equal(result.confirmations[1].pricePassed, false);
      assert.equal(result.selectedTimeframe, null);
    }
  }
});

test("rejects broken projected support and resistance or missing line history", () => {
  for (const side of ["long", "short"]) {
    const hourly = structureOpportunityBars("1H", side);
    const scan = (data) => analyzeSymbol(symbol, bars("1D", side), bars("15m", side),
      data, bars("4H", side)).confirmations[1];
    assert.equal(scan(hourly.slice(40)).linePrice, null);
    assert.equal(scan(hourly.slice(40)).passed, false);
    const first = hourly[40];
    if (side === "long") first.l = 900;
    else first.h = 1100;
    const result = scan(hourly);
    assert.equal(result.pricePassed, true);
    assert.equal(result.passed, false);
    assert.ok(side === "long" ? result.linePrice > hourly.at(-1).c : result.linePrice < hourly.at(-1).c);
  }
});

test("only the latest LRC21 must weaken, with the same sign as the previous bar", () => {
  for (const side of ["long", "short"]) {
    const hourly = structureOpportunityBars("1H", side);
    const scan = () => analyzeSymbol(symbol, bars("1D", side), bars("15m", side),
      hourly, bars("4H", side)).confirmations[1];
    assert.equal(scan().passed, true);
    for (const step of [1, 0]) {
      const c = hourly.at(-2).c + (side === "short" ? 1 : -1) * step;
      Object.assign(hourly.at(-1), { c, h: c + 0.2, l: c - 0.2 });
      const result = scan();
      assert.equal(result.pricePassed, true);
      assert.equal(result.weakening, false);
      assert.equal(result.passed, false);
    }
  }
});

test("rejects HL instead of LL", () => {
  const result = analyzeSymbol(symbol, bars("1D", "short"), bars("15m", "short"),
    structureOpportunityBars("1H", "short", false), bars("4H", "short"));
  assert.equal(result.confirmations[1].structure, "HL");
  assert.equal(result.confirmationPassed, false);
});

test("requires the current opposite LRC21 angle to exceed 20 degrees", () => {
  const shallowLong = structureOpportunityBars("15m", "short");
  shallowLong.at(-1).h += 200;
  const result = analyzeSymbol(
    symbol,
    bars("1D", "short"),
    shallowLong,
    bars("1H", "short"),
    bars("4H", "short"),
  );
  const confirmation = result.confirmations.find((item) => item.timeframe === "15m");
  assert.ok(confirmation.lrc21Angle > 0 && confirmation.lrc21Angle <= 20);
  assert.equal(confirmation.anglePassed, false);
  assert.equal(result.selectedTimeframe, null);
});

test("requires 21 closed bars for each opportunity timeframe", () => {
  assert.throws(() => analyzeSymbol(
    symbol,
    bars("1D", "short"),
    bars("15m", "long", 20),
    bars("1H", "long"),
    bars("4H", "short"),
  ), /21 are required/);
});
