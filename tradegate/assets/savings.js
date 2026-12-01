/**
 * TradeGate purchasing-analysis demo logic.
 *
 * Pure core (matchLineItem / lineSavings / calculateSavings) with the
 * side effects — DOM rendering, reading the edited table — kept at the
 * bottom in named functions. Tests run the pure core headless.
 *
 * TradeGate price = best (lowest) marketplace offer for the matched
 * product. All data is illustrative demo data.
 */
(function (global) {
  "use strict";

  /**
   * Pre-loaded example shopping list (~10 enterprise hardware line items).
   * The "executive line" docking station is intentionally overpriced so the
   * demo always shows meaningful savings; the hydraulic closer never matches.
   */
  const DEFAULT_SHOPPING_LIST = [
    { name: "USB-C 7-in-1 hub, field kit", quantityPerMonth: 400, currentUnitPrice: 34.5 },
    { name: "USB-C mini hub, travel bundle", quantityPerMonth: 250, currentUnitPrice: 27.8 },
    { name: "12-in-1 docking station, executive line", quantityPerMonth: 40, currentUnitPrice: 189.0 },
    { name: "65 W GaN charger, desk supply", quantityPerMonth: 250, currentUnitPrice: 41.9 },
    { name: "DIN-rail power supply 24 V, control cabinet", quantityPerMonth: 60, currentUnitPrice: 21.5 },
    { name: "LED driver 24 V 100 W, dimmable", quantityPerMonth: 120, currentUnitPrice: 58.0 },
    { name: "Wi-Fi MCU module, sensor fleet", quantityPerMonth: 500, currentUnitPrice: 9.9 },
    { name: "Aluminium enclosure 120 x 80, custom end panels", quantityPerMonth: 200, currentUnitPrice: 23.4 },
    { name: "IP67 enclosure, outdoor gateway build", quantityPerMonth: 150, currentUnitPrice: 14.2 },
    { name: "Temperature & humidity sensor module", quantityPerMonth: 300, currentUnitPrice: 14.8 },
    { name: "Hydraulic door closer, fire-rated", quantityPerMonth: 25, currentUnitPrice: 64.0 },
  ];

  const round2 = (value) => Math.round(value * 100) / 100;

  /** Rank catalog products against a line-item name; 0 means no relevance. */
  function scoreLineAgainstProduct(lineName, product) {
    const tokens = String(lineName)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    const haystacks = [
      product.name.toLowerCase(),
      product.category.toLowerCase(),
      product.keywords.join(" ").toLowerCase(),
    ];
    let score = 0;
    for (const token of tokens) {
      if (haystacks[0].includes(token)) score += 2;
      if (haystacks[1].includes(token)) score += 1;
      if (haystacks[2].includes(token)) score += 1;
    }
    return score;
  }

  /** Match one line item to its best catalog product, or null below threshold. */
  function matchLineItem(datasets, line) {
    const best = datasets.products.products
      .map((product) => ({ product, score: scoreLineAgainstProduct(line.name, product) }))
      .sort((a, b) => b.score - a.score || a.product.id.localeCompare(b.product.id))[0];
    // Require a clear signal so unrelated procurement lines don't match noise.
    return best && best.score >= 2 ? best.product : null;
  }

  /** Best (lowest) marketplace offer unit price for a product, or null. */
  function bestOfferUnitPrice(datasets, productId) {
    const prices = datasets.offers.offers
      .filter((offer) => offer.productId === productId)
      .map((offer) => offer.unitPrice);
    return prices.length === 0 ? null : Math.min(...prices);
  }

  /**
   * Savings for one line: per-unit delta, monthly and annual amounts.
   * Zero-match lines keep their input fields and report matched: false
   * with null savings so totals stay stable.
   */
  function lineSavings(datasets, line) {
    const product = matchLineItem(datasets, line);
    if (!product) {
      return {
        name: line.name,
        quantityPerMonth: line.quantityPerMonth,
        currentUnitPrice: line.currentUnitPrice,
        matched: false,
        productName: null,
        tradeGateUnitPrice: null,
        unitDelta: null,
        unitDeltaPercent: null,
        monthlySavings: null,
        annualSavings: null,
      };
    }
    const tradeGateUnitPrice = bestOfferUnitPrice(datasets, product.id);
    const unitDelta = round2(line.currentUnitPrice - tradeGateUnitPrice);
    const monthlySavings = round2(unitDelta * line.quantityPerMonth);
    return {
      name: line.name,
      quantityPerMonth: line.quantityPerMonth,
      currentUnitPrice: line.currentUnitPrice,
      matched: true,
      productName: product.name,
      tradeGateUnitPrice,
      unitDelta,
      unitDeltaPercent: Math.round((unitDelta / line.currentUnitPrice) * 1000) / 10,
      monthlySavings,
      annualSavings: round2(monthlySavings * 12),
    };
  }

  /**
   * Scan a whole shopping list. Totals only count matched lines; unmatched
   * lines pass through unchanged so the report never breaks.
   */
  function calculateSavings(datasets, lines) {
    const results = lines.map((line) => lineSavings(datasets, line));
    const matched = results.filter((result) => result.matched);
    const currentAnnual = round2(
      results.reduce(
        (sum, result) => sum + result.currentUnitPrice * result.quantityPerMonth * 12,
        0,
      ),
    );
    const tradeGateAnnual = round2(
      matched.reduce(
        (sum, result) => sum + result.tradeGateUnitPrice * result.quantityPerMonth * 12,
        0,
      ),
    );
    // Unmatched lines keep paying their current price; they contribute to
    // current spend but nothing can be saved on them.
    const totalAnnualSavings = round2(
      matched.reduce((sum, result) => sum + result.annualSavings, 0),
    );
    return {
      lines: results,
      totals: {
        currentAnnual,
        tradeGateAnnual: round2(currentAnnual - totalAnnualSavings),
        totalAnnualSavings,
        savingsPercent:
          currentAnnual === 0
            ? 0
            : Math.round((totalAnnualSavings / currentAnnual) * 1000) / 10,
      },
      matchedCount: matched.length,
      unmatchedCount: results.length - matched.length,
    };
  }

  global.TradeGateSavings = {
    DEFAULT_SHOPPING_LIST,
    matchLineItem,
    lineSavings,
    calculateSavings,
  };
})(globalThis);
