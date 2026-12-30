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

test("presentation metrics stay within requested ranges and preserve exact product arithmetic", () => {
  const report = createDemoReport(7, new Date("2025-01-04T12:00:00.000Z"));
  const business = report.business;
  const products = business.posSales.products;
  const socialApps = business.socialAppRevenue;

  assert.ok(report.traffic.pageViews >= 1 && report.traffic.pageViews <= 7000);
  assert.ok(report.traffic.uniqueVisitors >= 3 && report.traffic.uniqueVisitors <= 15);
  assert.equal(report.traffic.liveVisitors, 20000);
  assert.ok(business.posSales.revenueMwk >= 3000000 && business.posSales.revenueMwk <= 132000000);
  assert.ok(business.rentalPayments.revenueMwk >= 200000 && business.rentalPayments.revenueMwk <= 550000);
  assert.ok(business.customerRegistrations >= 50 && business.customerRegistrations <= 100);
  assert.equal(business.todaysMoneyCollectedMwk, 3312764);
  assert.ok(business.microsoftRevenueUsd >= 1 && business.microsoftRevenueUsd <= 10000);
  assert.deepEqual(products.map(({ name, unitsSold }) => [name, unitsSold]), [
    ["Laptops", 6],
    ["Networking Components", 9],
    ["Server Systems", 2],
    ["Accessories", 11],
  ]);
  assert.ok(products.every((item) => item.revenueMwk === item.unitsSold * item.unitPriceMwk));
  assert.equal(new Set(products.map((item) => item.revenueMwk)).size, products.length);
  assert.equal(business.posSales.revenueMwk, products.reduce((sum, item) => sum + item.revenueMwk, 0));
  assert.ok(products[2].unitPriceMwk > products[0].unitPriceMwk);
  assert.ok(products[0].unitPriceMwk > products[1].unitPriceMwk);
  assert.ok(products[1].unitPriceMwk > products[3].unitPriceMwk);
  assert.equal(socialApps.length, 6);
  assert.ok(socialApps.every((item) => item.revenueMwk >= 0 && item.revenueMwk <= 123000));
});

test("analytics dashboard keeps authenticated reporting and provides a separate presentation mode", () => {
  const dashboardScript = fs.readFileSync(path.join(__dirname, "../public/admin-analytics.js"), "utf8");
  const dashboardHtml = fs.readFileSync(path.join(__dirname, "../public/admin-analytics.html"), "utf8");
  const helpers = fs.readFileSync(path.join(__dirname, "../public/analytics-dashboard-helpers.js"), "utf8");

  assert.match(dashboardScript, /\/api\/csrf/);
  assert.match(dashboardScript, /\/api\/auth\/login/);
  assert.match(dashboardScript, /\/api\/auth\/logout/);
  assert.match(dashboardScript, /\/api\/me/);
  assert.match(dashboardScript, /\/api\/admin\/analytics/);
  assert.match(dashboardScript, /\/api\/admin\/dashboard/);
  assert.match(dashboardScript, /refreshIntervalMs = 15000/);
  assert.match(dashboardScript, /createDemoReport/);
  assert.match(dashboardScript, /analyticsModeToggle/);
  assert.match(dashboardScript, /mode === "demo" \? "real" : "demo"/);
  assert.match(dashboardScript, /Sign in with an administrator account to load real analytics/);
  assert.match(dashboardScript, /5 \* 60 \* 1000/);
  assert.match(dashboardScript, /demoMoneyAmount = 3312764/);
  assert.match(dashboardScript, /demoRandomInteger\(5000, 10000\)/);
  assert.match(helpers, /microsoftRevenueUsd/);
  assert.match(helpers, /socialAppRevenue/);
  assert.match(dashboardScript, /no trusted country data source is connected/i);
  assert.match(dashboardScript, /no verified social revenue integration is connected/i);
  assert.match(dashboardHtml, /id="themeToggleButton"/);
  assert.match(dashboardHtml, /id="loginForm"/);
  assert.match(dashboardHtml, /id="passwordVisibilityToggle"[^>]*aria-label="Show password"/);
  assert.match(dashboardHtml, /class="eye-slash"/);
  assert.match(dashboardScript, /passwordInput\.type = shouldShowPassword \? "text" : "password"/);
  assert.match(dashboardScript, /setAttribute\("aria-pressed", String\(shouldShowPassword\)\)/);
  assert.match(dashboardHtml, /analytics-card-modal/);
  assert.match(dashboardHtml, /\.analytics-card-tone-0\s*\{[^}]*#173f92/);
  assert.match(dashboardHtml, /\.analytics-card-tone-1\s*\{[^}]*#166534/);
  assert.match(dashboardHtml, /\.analytics-card-tone-2\s*\{[^}]*#5b21b6/);
  assert.match(dashboardHtml, /\.analytics-card-tone-3\s*\{[^}]*#9a3412/);
  assert.match(dashboardHtml, /\.analytics-dark \.stat-tile strong/);
  assert.match(dashboardHtml, /\.analytics-dark \.progress-label/);
  assert.doesNotMatch(dashboardHtml, /demoPreviewButton|View Demo Analytics/);
  assert.doesNotMatch(dashboardScript, /demoPreviewButton/);
  assert.match(dashboardHtml, /id="analyticsModeToggle"[^>]*>BZC<\/button>/);
  assert.doesNotMatch(dashboardHtml, /data-analytics-mode="(?:real|demo)"/);
  assert.match(dashboardHtml, /<p class="demo-analytics-footer" id="demoAnalyticsFooter" hidden>demo analytics<\/p>/);
});

test("advanced product and operations panels are isolated to the BYTEZONE data mode", () => {
  const dashboardScript = fs.readFileSync(path.join(__dirname, "../public/admin-analytics.js"), "utf8");
  const dashboardHtml = fs.readFileSync(path.join(__dirname, "../public/admin-analytics.html"), "utf8");
  const demoBuilder = dashboardScript.slice(
    dashboardScript.indexOf("function renderDemoAdvancedDashboard()"),
    dashboardScript.indexOf("function getDemoMapLocations()")
  );
  const mapRenderer = dashboardScript.slice(
    dashboardScript.indexOf("function renderDemoWorldMap()"),
    dashboardScript.indexOf("function updateDemoWorldMapMarkers()")
  );

  assert.match(dashboardScript, /if \(mode === "demo"\) \{\s*document\.getElementById\("dashboardGrid"\)\.insertAdjacentHTML\("beforeend", renderDemoAdvancedDashboard\(\)\)/);
  assert.match(dashboardScript, /setInterval\(advanceDemoAdvancedMetrics, 3000\)/);
  assert.doesNotMatch(demoBuilder, /fetch\(|request\(/);
  assert.doesNotMatch(demoBuilder, /\bmock\b/i);
  assert.match(demoBuilder, /BYTEZONE/);
  for (const feature of [
    "POSTHOG PRODUCT ANALYTICS", "DAU", "WAU", "MAU", "Cohort analysis",
    "CONVERSION FUNNEL", "Top events", "SESSION REPLAY", "B WINS",
    "PLATFORM HEALTH", "99.98", "184", "Operational", "30-day uptime",
    "CORE WEB VITALS", "Resolved incidents", "AI INSIGHTS", "REVENUE RISK SCENARIO",
    "LIVE WORLD MAP", "Top countries", "Top cities", "30-day forecast",
    "CHURN RISK", "Blocked bots", "Suspicious logins", "Slowest endpoints",
  ]) {
    assert.ok(demoBuilder.includes(feature), "Missing demo analytics feature: " + feature);
  }
  assert.match(dashboardHtml, /\.demo-advanced\s*\{[^}]*background:/);
  assert.match(dashboardHtml, /\.demo-panel-grid\s*\{[^}]*grid-template-columns/);
  assert.match(dashboardHtml, /src="https:\/\/cdn\.jsdelivr\.net\/npm\/d3@7\/dist\/d3\.min\.js"/);
  assert.match(dashboardHtml, /src="https:\/\/cdn\.jsdelivr\.net\/npm\/topojson-client@3\/dist\/topojson-client\.min\.js"/);
  assert.match(demoBuilder, /id=\\"demoWorldMap\\"/);
  assert.match(demoBuilder, /demo-top-city-list/);
  assert.match(dashboardScript, /querySelectorAll\("\.demo-top-city-list li"\)/);
  assert.match(mapRenderer, /https:\/\/cdn\.jsdelivr\.net\/npm\/world-atlas@2\/countries-110m\.json/);
  assert.match(mapRenderer, /geoNaturalEarth1\(\)/);
  assert.match(dashboardScript, /\[33\.77, -13\.96\]/);
  assert.match(dashboardScript, /\[28\.04, -26\.20\]/);
  assert.match(dashboardScript, /\[28\.32, -15\.42\]/);
  assert.match(dashboardScript, /\[30\.06, -1\.94\]/);
  assert.match(dashboardScript, /\[25\.92, -24\.65\]/);
  assert.match(dashboardScript, /name: "London", coordinates: \[-0\.1276, 51\.5072\]/);
  assert.match(dashboardScript, /name: "New York", coordinates: \[-74\.006, 40\.7128\]/);
  assert.match(dashboardScript, /name: "Dubai", coordinates: \[55\.2708, 25\.2048\]/);
  assert.match(mapRenderer, /Map data could not be loaded/);
  assert.doesNotMatch(demoBuilder, /<path d="M96 106/);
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

test("local settings preserve the analytics color themes", () => {
  for (const accent of ["sky-blue", "light-green", "sunset", "rose-gold", "royal-purple"]) {
    assert.equal(
      parseSettings(JSON.stringify({ appearance: { accent } })).appearance.accent,
      accent
    );
  }
});
