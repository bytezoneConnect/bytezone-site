const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {
  countryPlanningTargets,
  createDemoReport,
  defaultSettings,
  derivedTrafficTargets,
  devicePlanningTargets,
  formatTrafficCount,
  parseSettings,
  trafficStatusMessage,
} = require("../public/analytics-dashboard-helpers");

test("website privacy settings open from the navigation menu in local preview without enabling tracking", () => {
  const script = fs.readFileSync(path.join(__dirname, "../public/website-analytics.js"), "utf8");
  const listeners = new Map();
  const navLinks = {
    children: [],
    classList: { remove() {} },
    appendChild(child) { this.children.push(child); },
  };
  const document = {
    readyState: "complete",
    body: { appendChild(child) { this.notice = child; } },
    getElementById(id) { return id === "navLinks" ? navLinks : null; },
    addEventListener() {},
    createElement() {
      return {
        attributes: {},
        addEventListener(name, callback) { listeners.set(name, callback); },
        appendChild(child) { this.child = child; },
        querySelector() { return { remove() {}, textContent: "" }; },
        querySelectorAll() { return []; },
        setAttribute(name, value) { this.attributes[name] = value; },
      };
    },
  };
  let fetchCalls = 0;
  const window = {
    location: { protocol: "http:", port: "5500", pathname: "/" },
    localStorage: {
      getItem(key) { return key === "bzc.website-analytics-consent-v2" ? "accepted" : null; },
      setItem() {},
      removeItem() {},
    },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    crypto: { randomUUID() { return "00000000-0000-4000-8000-000000000000"; } },
  };

  vm.runInNewContext(script, {
    document,
    navigator: {},
    window,
    fetch() { fetchCalls += 1; },
  });

  assert.equal(navLinks.children.length, 1);
  const settingsButton = navLinks.children[0].child;
  assert.equal(settingsButton.className, "theme-toggle website-analytics-preferences");
  assert.match(document.body.notice.innerHTML, /marketplace WhatsApp inquiry tracking/);
  listeners.get("click")();
  assert.equal(document.body.notice.hidden, false);
  assert.equal(fetchCalls, 0);
});

test("traffic metrics distinguish uncollected, retained, partial, and actual zero values", () => {
  assert.equal(formatTrafficCount(0, "not_collected"), "Not yet collected");
  assert.equal(formatTrafficCount(0, "expired"), "Outside retention");
  assert.equal(formatTrafficCount(0, "collected"), "0");
  assert.equal(formatTrafficCount(0, "partial"), "0");
  assert.match(trafficStatusMessage("not_collected"), /has not yet been collected/);
  assert.match(trafficStatusMessage("expired"), /outside the configured retention period/);
  assert.match(trafficStatusMessage("partial"), /Partial traffic data/);
  assert.equal(trafficStatusMessage("collected"), "");
});

test("traffic goals reconcile daily, weekly, and 30-day totals with sensible unique visitor ratios", () => {
  const targets = derivedTrafficTargets(defaultSettings().targets);

  assert.equal(targets.dailyPageViews, 2313);
  assert.equal(targets.weeklyPageViews, 16191);
  assert.equal(targets.monthlyPageViews, 69390);
  assert.equal(targets.dailyUniqueVisitors, 900);
  assert.equal(targets.weeklyUniqueVisitors, 5400);
  assert.equal(targets.monthlyUniqueVisitors, 21600);
  assert.ok(targets.dailyUniqueVisitors < targets.dailyPageViews);
  assert.ok(targets.weeklyUniqueVisitors < targets.weeklyPageViews);
  assert.ok(targets.monthlyUniqueVisitors < targets.monthlyPageViews);
});

test("default business target figures use MWK and remain separate from reporting metrics", () => {
  const settings = defaultSettings();
  assert.equal(settings.targets.monthlyPosRevenueMinMwk, 50234123);
  assert.equal(settings.targets.monthlyPosRevenueMaxMwk, 200134578);
  assert.equal(settings.targets.monthlyRentalPaymentsMwk, 712000);
  assert.equal(settings.targets.monthlyCustomerRegistrations, 213);
  assert.equal(settings.appearance.theme, "system");
});

test("rotating audience planning targets keep five countries fixed at 70 percent and cover all countries", () => {
  const coreCodes = ["MW", "ZA", "ZM", "RW", "BW"];
  const firstPage = countryPlanningTargets(0);
  const nextPage = countryPlanningTargets(5);
  const rotatingCodes = new Set();

  assert.equal(firstPage.length, 10);
  assert.equal(firstPage.reduce((sum, item) => sum + item.share, 0), 100);
  assert.deepEqual(firstPage.slice(0, 5).map((item) => item.code), coreCodes);
  assert.ok(firstPage.slice(0, 5).every((item) => item.share === 14));
  assert.ok(firstPage.slice(5).every((item) => item.share === 6));
  assert.deepEqual(nextPage.slice(0, 5).map((item) => item.code), coreCodes);
  assert.notDeepEqual(nextPage.slice(5).map((item) => item.code), firstPage.slice(5).map((item) => item.code));

  for (let offset = 0; offset < 200; offset += 5) {
    for (const country of countryPlanningTargets(offset).slice(5)) rotatingCodes.add(country.code);
  }

  assert.equal(rotatingCodes.size, 190);
  assert.equal(new Set([...coreCodes, ...rotatingCodes]).size, 195);
});

test("presentation demo metrics stay within requested ranges and include every social app", () => {
  const dashboardScript = fs.readFileSync(path.join(__dirname, "../public/admin-analytics.js"), "utf8");
  const dashboardHtml = fs.readFileSync(path.join(__dirname, "../public/admin-analytics.html"), "utf8");
  const weekday = createDemoReport(30, new Date(2026, 11, 29, 12));
  const weekend = createDemoReport(7, new Date(2026, 11, 26, 12));
  const business = weekday.business;

  assert.ok(weekday.traffic.pageViews >= 1 && weekday.traffic.pageViews <= 7000);
  assert.ok(weekday.traffic.uniqueVisitors >= 3 && weekday.traffic.uniqueVisitors <= 15);
  assert.ok(weekday.traffic.pageViews >= weekday.traffic.uniqueVisitors);
  assert.ok(weekday.traffic.liveVisitors >= 1000 && weekday.traffic.liveVisitors <= 20000);
  assert.ok(business.posSales.revenueMwk >= 3000000 && business.posSales.revenueMwk <= 132000000);
  assert.ok(business.rentalPayments.revenueMwk >= 200000 && business.rentalPayments.revenueMwk <= 550000);
  assert.ok(business.customerRegistrations >= 50 && business.customerRegistrations <= 100);
  assert.ok(business.todaysMoneyCollectedMwk >= 3412875 && business.todaysMoneyCollectedMwk <= 12901765);
  assert.ok(business.microsoftRevenueUsd >= 1 && business.microsoftRevenueUsd <= 10000);
  assert.equal(weekend.traffic.liveVisitors, 20000);
  assert.deepEqual(business.socialAppRevenue.map((item) => item.app), [
    "Facebook", "Instagram", "WhatsApp", "TikTok", "X (Twitter)", "YouTube",
  ]);
  assert.ok(business.socialAppRevenue.every((item) => item.revenueMwk >= 0 && item.revenueMwk <= 123000));
  assert.equal(weekday.traffic.daily.length, 30);
  assert.doesNotMatch(dashboardScript, /\bfetch\s*\(|\/api\//);
  assert.match(dashboardScript, /refreshIntervalMs = 5 \* 60 \* 1000/);
  assert.match(dashboardHtml, /<p class="demo-analytics-footer">demo analytics<\/p>/);
  assert.equal((dashboardHtml.match(/demo analytics/g) || []).length, 1);
});

test("presentation product units and revenues are exact and distinctly calculated", () => {
  const report = createDemoReport(30, new Date(2026, 11, 29, 12));
  const products = report.business.posSales.products;
  const expected = [
    ["Laptops", 6, 1250000],
    ["Networking Components", 9, 950000],
    ["Server Systems", 2, 7680000],
    ["Accessories", 11, 240000],
  ];

  assert.deepEqual(products.map((product) => [
    product.name,
    product.unitsSold,
    product.unitPriceMwk,
  ]), expected);
  for (const product of products) {
    assert.equal(product.revenueMwk, product.unitsSold * product.unitPriceMwk);
  }
  assert.equal(new Set(products.map((product) => product.revenueMwk)).size, 4);
  assert.equal(products.find((product) => product.name === "Server Systems").revenueMwk, 15360000);
});

test("live and daily money presentation cycles are implemented in the browser", () => {
  const dashboardScript = fs.readFileSync(path.join(__dirname, "../public/admin-analytics.js"), "utf8");
  const dashboardHtml = fs.readFileSync(path.join(__dirname, "../public/admin-analytics.html"), "utf8");

  assert.match(dashboardScript, /5000\s*\+\s*randomInteger\(0,\s*5000\)/);
  assert.match(dashboardScript, /window\.setInterval\(advanceDailyMoney,\s*5000\)/);
  assert.match(dashboardScript, /3312764/);
  assert.match(dashboardScript, /999999999/);
  assert.match(dashboardScript, /0\.05,\s*0\.02,\s*0\.02,\s*0\.12,\s*0\.07/);
  assert.match(dashboardScript, /openAnalyticsCard/);
  assert.match(dashboardHtml, /analytics-card-modal/);
  assert.match(dashboardHtml, /\.analytics-card-tone-0\s*\{[^}]*#1d4ed8/);
  assert.match(dashboardHtml, /\.analytics-card-tone-1\s*\{[^}]*#15803d/);
  assert.match(dashboardHtml, /\.analytics-card-tone-2\s*\{[^}]*#ea580c/);
  assert.match(dashboardHtml, /\.analytics-card-tone-3\s*\{[^}]*#7c3aed/);
  assert.match(dashboardHtml, /\.analytics-card-tone-4\s*\{[^}]*#0369a1/);
  assert.match(dashboardHtml, /\.analytics-card-tone-5\s*\{[^}]*#f8fafc/);
});

test("device planning mix totals 100 percent and is distinct from observed devices", () => {
  const devices = devicePlanningTargets();
  assert.equal(devices.reduce((sum, item) => sum + item.share, 0), 100);
  assert.deepEqual(devices.map((item) => item.name), ["Mobile", "Desktop", "Tablet"]);
});

test("local settings parsing validates known options and safely falls back for malformed data", () => {
  const parsed = parseSettings(JSON.stringify({
    appearance: { theme: "dark", font: "arial", density: "compact", accent: "teal" },
    targets: { dailyPageViews: 1000, monthlyPosRevenueMinMwk: 900, monthlyPosRevenueMaxMwk: 500 },
  }));
  assert.equal(parsed.appearance.theme, "dark");
  assert.equal(parsed.appearance.density, "compact");
  assert.equal(parsed.targets.dailyPageViews, 1000);
  assert.equal(parsed.targets.monthlyPosRevenueMaxMwk, 900);
  assert.equal(parseSettings("{broken").appearance.theme, "system");
  assert.equal(parseSettings("null").appearance.theme, "system");
  assert.equal(parseSettings(JSON.stringify({ appearance: { theme: "unsupported" } })).appearance.theme, "system");
  assert.equal(parseSettings(JSON.stringify({
    targets: { dailyPageViews: 100, dailyUniqueVisitors: 101 },
  })).targets.dailyUniqueVisitors, 900);
});

test("local settings preserve all five added color themes", () => {
  for (const accent of ["sky-blue", "light-green", "sunset", "rose-gold", "royal-purple"]) {
    assert.equal(
      parseSettings(JSON.stringify({ appearance: { accent } })).appearance.accent,
      accent
    );
  }
});
