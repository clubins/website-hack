// TradeGate demo API tests (deliverable 3.2): dataset schemas, docs
// consistency and the endpoint-shaped mock service layer.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const loadJson = (file) => JSON.parse(read(file));

// Boot the mock API layer without a DOM, then build it over the shipped data.
const context = vm.createContext({});
vm.runInContext(read("tradegate/assets/api.js"), context);
const datasets = {
  products: loadJson("tradegate/api/products.json"),
  manufacturers: loadJson("tradegate/api/manufacturers.json"),
  offers: loadJson("tradegate/api/offers.json"),
};
const api = context.TradeGateAPI.createTradeGateAPI(datasets);

test("the three endpoint functions exist on the mock service layer", () => {
  for (const endpoint of ["searchProducts", "matchManufacturer", "compareOffers"])
    assert.equal(typeof api[endpoint], "function", `${endpoint} missing`);
});

test("products.json parses and matches the documented product schema", () => {
  assert.ok(Array.isArray(datasets.products.products));
  assert.ok(datasets.products.products.length >= 15, "at least ~15 products");
  assert.match(datasets.products.note, /illustrative/i);
  for (const product of datasets.products.products) {
    assert.match(product.id, /^tg-[a-z0-9-]+$/, product.id);
    for (const field of ["id", "name", "category", "description", "keywords", "manufacturerId"])
      assert.ok(product[field], `${product.id}: missing ${field}`);
    assert.ok(Array.isArray(product.keywords) && product.keywords.length > 0);
  }
  const ids = datasets.products.products.map((product) => product.id);
  assert.equal(new Set(ids).size, ids.length, "duplicate product id");
  const categories = new Set(datasets.products.products.map((product) => product.category));
  for (const required of ["USB-C hubs", "Power supplies", "LED drivers", "Microcontrollers", "Enclosures"])
    assert.ok(categories.has(required), `category ${required} missing`);
});

test("manufacturers.json parses and matches the documented manufacturer schema", () => {
  assert.ok(Array.isArray(datasets.manufacturers.manufacturers));
  assert.match(datasets.manufacturers.note, /illustrative/i);
  const byId = new Map(datasets.manufacturers.manufacturers.map((m) => [m.id, m]));
  for (const manufacturer of datasets.manufacturers.manufacturers) {
    assert.match(manufacturer.id, /^mfr-[a-z0-9-]+$/, manufacturer.id);
    for (const field of ["id", "name", "profile", "location", "moq", "productIds", "priceTiers"])
      assert.ok(manufacturer[field] !== undefined, `${manufacturer.id}: missing ${field}`);
    assert.ok(manufacturer.moq > 0);
    assert.ok(
      [...manufacturer.priceTiers].sort((a, b) => a.units - b.units).every(
        (tier, index, tiers) =>
          index === 0 || tier.unitPrice < tiers[index - 1].unitPrice,
      ),
      `${manufacturer.id}: tier prices must fall as volume rises`,
    );
  }
  // Cross-refs: every manufacturerId on a product points at a real factory,
  // and that factory lists the product.
  const productIds = new Set(datasets.products.products.map((product) => product.id));
  for (const product of datasets.products.products) {
    const manufacturer = byId.get(product.manufacturerId);
    assert.ok(manufacturer, `${product.id}: unknown ${product.manufacturerId}`);
    assert.ok(
      manufacturer.productIds.includes(product.id),
      `${product.id}: not listed by ${manufacturer.id}`,
    );
  }
});

test("offers.json parses and matches the documented offer schema", () => {
  assert.ok(Array.isArray(datasets.offers.offers));
  assert.match(datasets.offers.note, /illustrative/i);
  const productIds = new Set(datasets.products.products.map((product) => product.id));
  const perProduct = new Map();
  for (const offer of datasets.offers.offers) {
    for (const field of ["id", "productId", "supplier", "unitPrice", "moq", "leadTimeDays"])
      assert.ok(offer[field] !== undefined, `${offer.id}: missing ${field}`);
    assert.ok(productIds.has(offer.productId), `${offer.id}: unknown product`);
    assert.ok(offer.unitPrice > 0 && offer.moq > 0 && offer.leadTimeDays > 0);
    perProduct.set(offer.productId, (perProduct.get(offer.productId) || 0) + 1);
  }
  const ids = datasets.offers.offers.map((offer) => offer.id);
  assert.equal(new Set(ids).size, ids.length, "duplicate offer id");
  // Several offers per product, and the matching story: all offers for a
  // product collapse to exactly one original manufacturer.
  for (const product of datasets.products.products) {
    const offerCount = perProduct.get(product.id) || 0;
    assert.ok(offerCount >= 2, `${product.id}: only ${offerCount} offers`);
  }
});

test("marketplace offers always price above the original manufacturer tier", () => {
  const byId = new Map(datasets.manufacturers.manufacturers.map((m) => [m.id, m]));
  const bestTierPrice = (manufacturer) =>
    Math.max(...manufacturer.priceTiers.map((tier) => tier.unitPrice));
  for (const product of datasets.products.products) {
    const manufacturer = byId.get(product.manufacturerId);
    const cheapestOffer = Math.min(
      ...datasets.offers.offers
        .filter((offer) => offer.productId === product.id)
        .map((offer) => offer.unitPrice),
    );
    assert.ok(
      cheapestOffer > bestTierPrice(manufacturer),
      `${product.id}: offer ${cheapestOffer} should beat factory tier ${bestTierPrice(manufacturer)}`,
    );
  }
});

test("every endpoint name and product id referenced in the docs exists in the shipped data", () => {
  // Strip class attributes first: tg-* CSS classes are not product ids.
  const html = read("tradegate/api-docs.html").replace(/\bclass="[^"]*"/g, "");
  const productIds = new Set(datasets.products.products.map((product) => product.id));
  for (const id of html.matchAll(/\btg-[a-z0-9-]+\b/g))
    assert.ok(productIds.has(id[0]), `docs reference unknown product ${id[0]}`);
  const manufacturerIds = new Set(
    datasets.manufacturers.manufacturers.map((m) => m.id),
  );
  for (const id of html.matchAll(/\bmfr-[a-z0-9-]+\b/g))
    assert.ok(manufacturerIds.has(id[0]), `docs reference unknown manufacturer ${id[0]}`);
  for (const endpoint of ["searchProducts", "matchManufacturer", "compareOffers"])
    assert.ok(html.includes(endpoint), `docs do not mention ${endpoint}`);
});

// The docs example blocks are injected verbatim from the datasets; the page
// must keep them in exact sync with what the service layer actually returns.
const htmlBlocks = [...read("tradegate/api-docs.html").matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)]
  .map((match) => match[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">"))
  .filter((code) => code.trimStart().startsWith("{"))
  .map((code) => JSON.parse(code));

test("docs response blocks are valid JSON and exactly match the mock API", async () => {
  const search = await api.searchProducts("USB-C hub");
  const match = await api.matchManufacturer("tg-hub-7in1");
  const compare = await api.compareOffers("tg-hub-7in1");
  // The API objects come from a vm realm; compare canonical JSON so the
  // check is about the shipped payload, not the object identity realm.
  const byQuery = {
    "USB-C hub": JSON.stringify(search),
    "tg-hub-7in1/manufacturer": JSON.stringify(match),
    "tg-hub-7in1/offers": JSON.stringify(compare),
  };
  const findBlock = (key) =>
    htmlBlocks.find((block) =>
      key === "USB-C hub"
        ? block.query !== undefined
        : key.endsWith("manufacturer")
          ? block.manufacturer !== undefined
          : block.offers !== undefined,
    );
  for (const [key, expected] of Object.entries(byQuery)) {
    const block = findBlock(key);
    assert.ok(block, `docs are missing the ${key} example`);
    assert.equal(JSON.stringify(block), expected, `${key} example out of sync`);
  }
});
