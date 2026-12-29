const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { getMarketProduct } = require("../src/marketCatalog");

test("server-side marketplace catalog matches every public product name and listed price", () => {
  const html = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");
  const products = [...html.matchAll(/\{ id: '([^']+)', name: '([^']+)', category: '[^']+', price: 'MWK ([\d,]+)'/g)];

  assert.equal(products.length, 17);
  for (const [, id, name, price] of products) {
    assert.deepEqual(getMarketProduct(id), {
      name,
      listedPriceMwk: Number(price.replace(/,/g, "")),
    });
  }
  assert.match(html, /data-market-buy="\$\{product\.id\}"/);
});

test("consented Buy clicks queue a marketplace inquiry with the page view", async () => {
  const script = fs.readFileSync(path.join(__dirname, "../public/website-analytics.js"), "utf8");
  const documentListeners = new Map();
  const scheduledTimers = new Map();
  const storage = new Map([["bzc.website-analytics-consent-v2", "accepted"]]);
  const requests = [];
  let nextTimerId = 0;
  const navLinks = { appendChild() {}, classList: { remove() {} } };
  const document = {
    readyState: "complete",
    referrer: "",
    body: { appendChild() {} },
    getElementById(id) { return id === "navLinks" ? navLinks : null; },
    addEventListener(name, callback) { documentListeners.set(name, callback); },
    createElement() {
      return {
        addEventListener() {},
        appendChild() {},
        setAttribute() {},
        querySelector() { return { textContent: "", remove() {} }; },
        querySelectorAll() { return []; },
      };
    },
  };
  const window = {
    location: { protocol: "https:", port: "", pathname: "/" },
    localStorage: {
      getItem(key) { return storage.get(key) || null; },
      setItem(key, value) { storage.set(key, value); },
      removeItem(key) { storage.delete(key); },
    },
    sessionStorage: {
      getItem(key) { return storage.get(key) || null; },
      setItem(key, value) { storage.set(key, value); },
      removeItem(key) { storage.delete(key); },
    },
    crypto: { randomUUID: () => crypto.randomUUID() },
    matchMedia: () => ({ matches: false }),
    setTimeout(callback, delay) {
      const id = ++nextTimerId;
      scheduledTimers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) { scheduledTimers.delete(id); },
    addEventListener() {},
    removeEventListener() {},
  };

  vm.runInNewContext(script, {
    document,
    navigator: { userAgent: "", doNotTrack: "0" },
    window,
    fetch: async (url, options = {}) => {
      requests.push({ url, options });
      return {
        ok: true,
        async json() {
          return url === "/api/csrf" ? { csrfToken: "test-csrf-token" } : { accepted: 2, received: 2 };
        },
      };
    },
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1);
  const buyLink = { dataset: { marketBuy: "laptop-1" } };
  documentListeners.get("click")({ target: { closest: () => buyLink } });
  await new Promise((resolve) => setImmediate(resolve));

  const analyticsRequest = requests.find((request) => request.url === "/api/analytics/events");
  assert.ok(analyticsRequest);
  const events = JSON.parse(analyticsRequest.options.body).events;
  assert.deepEqual(events.map((event) => event.type), ["page_view", "market_inquiry"]);
  assert.equal(events[1].productId, "laptop-1");
  assert.equal(analyticsRequest.options.headers["X-CSRF-Token"], "test-csrf-token");
});
