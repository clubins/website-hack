/**
 * TradeGate mock API layer — demo environment.
 *
 * This file is the seam where a real backend replaces the mock: every
 * exported function is endpoint-shaped (async, JSON in/out, HTTP-like
 * errors) so pages can be rewired to live endpoints without touching
 * their UI code. Swap `createTradeGateAPI(datasets)` for `fetch()` calls
 * and nothing else changes.
 *
 * No server, no external calls, no trackers — all data ships in
 * tradegate/api/*.json and is illustrative demo data.
 */
(function (global) {
  "use strict";

  const DATASET_FILES = {
    products: "api/products.json",
    manufacturers: "api/manufacturers.json",
    offers: "api/offers.json",
  };

  /** Error thrown for HTTP-like failures (404 unknown id, 400 bad request). */
  class ApiError extends Error {
    constructor(status, code, message) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }

  const tokenize = (query) =>
    String(query)
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);

  /**
   * Score one product against the query tokens: name hits count double,
   * keyword hits single, description hits half. 0 means no relevance.
   */
  function scoreProduct(product, tokens) {
    const name = product.name.toLowerCase();
    const category = product.category.toLowerCase();
    const description = product.description.toLowerCase();
    const keywords = product.keywords.map((k) => k.toLowerCase());
    let score = 0;
    for (const token of tokens) {
      if (name.includes(token)) score += 2;
      if (keywords.some((k) => k.includes(token))) score += 1;
      if (description.includes(token)) score += 0.5;
      if (category.includes(token)) score += 0.5;
    }
    return score;
  }

  /** Pure search over the product catalog; returns the endpoint payload. */
  function searchProducts(datasets, query, limit = 8) {
    const tokens = tokenize(query);
    if (tokens.length === 0)
      throw new ApiError(400, "empty_query", "Query must not be empty.");
    const results = datasets.products.products
      .map((product) => ({ product, score: scoreProduct(product, tokens) }))
      .filter((hit) => hit.score > 0)
      .sort((a, b) => b.score - a.score || a.product.id.localeCompare(b.product.id))
      .slice(0, limit)
      .map(({ product, score }) => ({
        id: product.id,
        name: product.name,
        category: product.category,
        description: product.description,
        manufacturerId: product.manufacturerId,
        score: Math.round(score * 10) / 10,
      }));
    return { query, count: results.length, results };
  }

  function findProduct(datasets, productId) {
    const product = datasets.products.products.find((p) => p.id === productId);
    if (!product)
      throw new ApiError(
        404,
        "unknown_product",
        `No product with id '${productId}'.`,
      );
    return product;
  }

  /**
   * Manufacturer matching — the TradeGate core story: many marketplace
   * offers collapse to exactly one original manufacturer (OEM/factory).
   */
  function matchManufacturer(datasets, productId) {
    const product = findProduct(datasets, productId);
    const manufacturer = datasets.manufacturers.manufacturers.find(
      (m) => m.id === product.manufacturerId,
    );
    if (!manufacturer)
      throw new ApiError(
        500,
        "matching_failed",
        `Product '${productId}' has no manufacturer in the dataset.`,
      );
    const offerCount = datasets.offers.offers.filter(
      (offer) => offer.productId === productId,
    ).length;
    return { product: { id: product.id, name: product.name, category: product.category }, manufacturer, marketplaceOffersCollapsed: offerCount };
  }

  /** Offer comparison: all marketplace offers for one product, cheapest first. */
  function compareOffers(datasets, productId) {
    const product = findProduct(datasets, productId);
    const offers = datasets.offers.offers
      .filter((offer) => offer.productId === productId)
      .sort((a, b) => a.unitPrice - b.unitPrice);
    if (offers.length === 0)
      throw new ApiError(
        404,
        "no_offers",
        `No offers for product '${productId}'.`,
      );
    const prices = offers.map((offer) => offer.unitPrice);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    return {
      product: { id: product.id, name: product.name, category: product.category },
      currency: datasets.offers.currency,
      count: offers.length,
      bestUnitPrice: min,
      worstUnitPrice: max,
      spreadPercent: Math.round(((max - min) / min) * 1000) / 10,
      offers,
    };
  }

  /**
   * Build an endpoint-shaped API object over already-loaded datasets
   * (pure — used by tests and by the browser init below).
   */
  function createTradeGateAPI(datasets) {
    return {
      searchProducts: (query, limit) =>
        Promise.resolve(searchProducts(datasets, query, limit)),
      matchManufacturer: (productId) =>
        Promise.resolve(matchManufacturer(datasets, productId)),
      compareOffers: (productId) =>
        Promise.resolve(compareOffers(datasets, productId)),
    };
  }

  /** Browser init: fetch the three datasets and cache the API instance. */
  async function initTradeGateAPI(fetchImpl = global.fetch, baseUrl = "") {
    const entries = await Promise.all(
      Object.entries(DATASET_FILES).map(async ([name, file]) => {
        const response = await fetchImpl(baseUrl + file);
        if (!response.ok)
          throw new ApiError(
            response.status,
            "dataset_unavailable",
            `Failed to load ${file}: HTTP ${response.status}.`,
          );
        return [name, await response.json()];
      }),
    );
    return createTradeGateAPI(Object.fromEntries(entries));
  }

  global.TradeGateAPI = {
    ApiError,
    DATASET_FILES,
    createTradeGateAPI,
    initTradeGateAPI,
    // Exposed for direct (non-async) use in tests and in-page tools.
    _internals: { searchProducts, matchManufacturer, compareOffers, scoreProduct },
  };
})(globalThis);
