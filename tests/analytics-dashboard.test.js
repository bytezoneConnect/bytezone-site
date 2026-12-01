const assert = require("node:assert/strict");
const test = require("node:test");
const {
  countryPlanningTargets,
  defaultSettings,
  derivedTrafficTargets,
  devicePlanningTargets,
  formatTrafficCount,
  parseSettings,
  trafficStatusMessage,
} = require("../public/analytics-dashboard-helpers");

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

test("SADC country audience goals total 100 percent and dominate the proposed target mix", () => {
  const countries = countryPlanningTargets();
  const sadcCountries = new Set(["MW", "ZM", "TZ", "ZA", "MZ", "ZW", "BW", "NA", "LS", "SZ", "AO", "CD", "MG", "MU", "SC", "KM"]);

  assert.equal(countries.reduce((sum, item) => sum + item.share, 0), 100);
  assert.equal(countries.filter((item) => sadcCountries.has(item.code)).reduce((sum, item) => sum + item.share, 0), 100);
  assert.equal(countries.length, 16);
  assert.equal(countries.find((item) => item.code === "MW").share, 50);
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
