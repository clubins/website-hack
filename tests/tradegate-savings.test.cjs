// TradeGate savings-analysis tests (deliverable 3.3): per-line deltas,
// totals, and zero-match lines that must not break the report.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const loadJson = (file) => JSON.parse(read(file));

const context = vm.createContext({});
vm.runInContext(read("tradegate/assets/savings.js"), context);
const {
  DEFAULT_SHOPPING_LIST,
  matchLineItem,
  lineSavings,
  calculateSavings,
} = context.TradeGateSavings;

const datasets = {
  products: loadJson("tradegate/api/products.json"),
  manufacturers: loadJson("tradegate/api/manufacturers.json"),
  offers: loadJson("tradegate/api/offers.json"),
};

const bestOfferPrice = (productId) =>
  Math.min(
    ...datasets.offers.offers
      .filter((offer) => offer.productId === productId)
      .map((offer) => offer.unitPrice),
  );

test("the default shopping list is pre-loaded, enterprise-shaped and demo-safe", () => {
  assert.ok(DEFAULT_SHOPPING_LIST.length >= 10, "about 10 line items");
  for (const line of DEFAULT_SHOPPING_LIST) {
    assert.ok(line.name.length > 0);
    assert.ok(line.quantityPerMonth > 0);
    assert.ok(line.currentUnitPrice > 0);
  }
});

test("each list line matches its intended catalog product", () => {
  const expected = [
    ["tg-hub-7in1", "field kit"],
    ["tg-hub-4in1", "travel bundle"],
    ["tg-dock-12in1", "executive line"],
    ["tg-psu-65w", "desk supply"],
    ["tg-psu-din24", "control cabinet"],
    ["tg-led-24v100", "dimmable"],
    ["tg-mcu-wifi", "sensor fleet"],
    ["tg-enc-alu120", "custom end panels"],
    ["tg-enc-ip67", "outdoor gateway"],
    ["tg-sens-th", "humidity"],
  ];
  for (const [productId, marker] of expected) {
    const line = DEFAULT_SHOPPING_LIST.find((entry) => entry.name.includes(marker));
    assert.ok(line, `default list lost the line with ${marker}`);
    const match = matchLineItem(datasets, line);
    assert.ok(match, `${line.name}: no catalog match`);
    assert.equal(match.id, productId, `${line.name}: wrong match`);
  }
});

test("per-line delta: current price minus best offer, monthly and annual", () => {
  const line = { name: "USB-C 7-in-1 hub, field kit", quantityPerMonth: 400, currentUnitPrice: 34.5 };
  const result = lineSavings(datasets, line);
  assert.equal(result.matched, true);
  const tradeGatePrice = bestOfferPrice("tg-hub-7in1");
  assert.equal(result.tradeGateUnitPrice, tradeGatePrice);
  assert.equal(result.unitDelta, Math.round((34.5 - tradeGatePrice) * 100) / 100);
  assert.equal(result.monthlySavings, Math.round(result.unitDelta * 400 * 100) / 100);
  assert.equal(result.annualSavings, Math.round(result.monthlySavings * 12 * 100) / 100);
});

test("at least one intentionally overpriced line always yields meaningful savings", () => {
  const report = calculateSavings(datasets, DEFAULT_SHOPPING_LIST);
  const overpriced = report.lines.filter(
    (line) => line.matched && line.unitDeltaPercent >= 50,
  );
  assert.ok(overpriced.length >= 1, "no overpriced line in the default list");
  assert.ok(report.totals.totalAnnualSavings > 0);
});

test("zero-match lines render as no match and leave the totals stable", () => {
  const line = { name: "Hydraulic door closer, fire-rated", quantityPerMonth: 25, currentUnitPrice: 64.0 };
  const result = lineSavings(datasets, line);
  assert.equal(result.matched, false);
  assert.equal(result.productName, null);
  assert.equal(result.tradeGateUnitPrice, null);
  assert.equal(result.annualSavings, null);

  const report = calculateSavings(datasets, [
    line,
    { name: "USB-C 7-in-1 hub, field kit", quantityPerMonth: 100, currentUnitPrice: 34.5 },
  ]);
  assert.equal(report.unmatchedCount, 1);
  assert.equal(report.matchedCount, 1);
  // The unmatched line must not add savings or NaN to any total.
  const onlyMatched = calculateSavings(datasets, [
    { name: "USB-C 7-in-1 hub, field kit", quantityPerMonth: 100, currentUnitPrice: 34.5 },
  ]);
  assert.equal(report.totals.totalAnnualSavings, onlyMatched.totals.totalAnnualSavings);
  for (const value of Object.values(report.totals))
    assert.equal(Number.isFinite(value), true, `non-finite total ${value}`);
});

test("totals equal the sum of the matched per-line savings", () => {
  const report = calculateSavings(datasets, DEFAULT_SHOPPING_LIST);
  const sum = report.lines
    .filter((line) => line.matched)
    .reduce((total, line) => total + line.annualSavings, 0);
  assert.equal(
    report.totals.totalAnnualSavings,
    Math.round(sum * 100) / 100,
  );
  assert.equal(
    report.totals.tradeGateAnnual,
    Math.round((report.totals.currentAnnual - report.totals.totalAnnualSavings) * 100) / 100,
  );
  assert.ok(report.totals.savingsPercent > 0 && report.totals.savingsPercent < 100);
});

test("an edited line re-scans with the new values (client-side, no server)", () => {
  const before = lineSavings(datasets, {
    name: "65 W GaN charger, desk supply",
    quantityPerMonth: 250,
    currentUnitPrice: 41.9,
  });
  const after = lineSavings(datasets, {
    name: "65 W GaN charger, desk supply",
    quantityPerMonth: 250,
    currentUnitPrice: 12.0,
  });
  assert.ok(after.unitDelta < before.unitDelta);
  assert.ok(after.unitDelta >= 0, "cheap lines must not report negative savings");
});
