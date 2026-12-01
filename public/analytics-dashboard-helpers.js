(function exposeAnalyticsHelpers(root) {
  "use strict";

  const defaultSettings = {
    appearance: {
      theme: "system",
      font: "inter",
      density: "comfortable",
      accent: "blue",
    },
    targets: {
      dailyPageViews: 2313,
      dailyUniqueVisitors: 900,
      monthlyPosRevenueMinMwk: 50234123,
      monthlyPosRevenueMaxMwk: 200134578,
      monthlyRentalPaymentsMwk: 712000,
      monthlyCustomerRegistrations: 213,
    },
  };

  const countryTargets = [
    { code: "MW", name: "Malawi", share: 50 },
    { code: "ZM", name: "Zambia", share: 10 },
    { code: "TZ", name: "Tanzania", share: 7 },
    { code: "ZA", name: "South Africa", share: 7 },
    { code: "MZ", name: "Mozambique", share: 6 },
    { code: "ZW", name: "Zimbabwe", share: 5 },
    { code: "BW", name: "Botswana", share: 2 },
    { code: "NA", name: "Namibia", share: 2 },
    { code: "LS", name: "Lesotho", share: 1 },
    { code: "SZ", name: "Eswatini", share: 1 },
    { code: "AO", name: "Angola", share: 2 },
    { code: "CD", name: "Democratic Republic of the Congo", share: 3 },
    { code: "MG", name: "Madagascar", share: 1 },
    { code: "MU", name: "Mauritius", share: 1 },
    { code: "SC", name: "Seychelles", share: 1 },
    { code: "KM", name: "Comoros", share: 1 },
  ];

  const deviceTargets = [
    { name: "Mobile", share: 60 },
    { name: "Desktop", share: 35 },
    { name: "Tablet", share: 5 },
  ];

  const helpers = {
    formatTrafficCount(value, status) {
      if (status === "not_collected") return "Not yet collected";
      if (status === "expired") return "Outside retention";
      return Number(value || 0).toLocaleString("en-US");
    },
    trafficStatusMessage(status) {
      if (status === "not_collected") {
        return "Website traffic has not yet been collected. Anonymous page views begin after a visitor opts in.";
      }
      if (status === "expired") {
        return "Website traffic for this date range is outside the configured retention period.";
      }
      if (status === "partial") {
        return "Partial traffic data: some dates are before collection began or outside the retention period.";
      }
      return "";
    },
    defaultSettings() {
      return JSON.parse(JSON.stringify(defaultSettings));
    },
    parseSettings(serialized) {
      if (!serialized) return helpers.defaultSettings();
      try {
        const parsed = JSON.parse(serialized);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return helpers.defaultSettings();
        const result = helpers.defaultSettings();
        const appearances = {
          theme: ["system", "light", "dark"],
          font: ["inter", "system", "arial"],
          density: ["comfortable", "compact"],
          accent: ["blue", "teal", "violet"],
        };
        for (const [key, choices] of Object.entries(appearances)) {
          if (choices.includes(parsed.appearance?.[key])) result.appearance[key] = parsed.appearance[key];
        }
        for (const [key, value] of Object.entries(result.targets)) {
          const candidate = Number(parsed.targets?.[key]);
          if (Number.isSafeInteger(candidate) && candidate >= 0 && candidate <= 1000000000000) {
            result.targets[key] = candidate;
          } else if (Object.hasOwn(parsed.targets || {}, key)) {
            return helpers.defaultSettings();
          }
          if (!Number.isSafeInteger(value)) return helpers.defaultSettings();
        }
        if (result.targets.dailyUniqueVisitors > result.targets.dailyPageViews) return helpers.defaultSettings();
        if (result.targets.monthlyPosRevenueMaxMwk < result.targets.monthlyPosRevenueMinMwk) {
          result.targets.monthlyPosRevenueMaxMwk = result.targets.monthlyPosRevenueMinMwk;
        }
        return result;
      } catch (error) {
        if (error instanceof SyntaxError) return helpers.defaultSettings();
        throw error;
      }
    },
    countryPlanningTargets() {
      return countryTargets.map((item) => ({ ...item }));
    },
    devicePlanningTargets() {
      return deviceTargets.map((item) => ({ ...item }));
    },
    derivedTrafficTargets(targets) {
      return {
        dailyPageViews: targets.dailyPageViews,
        weeklyPageViews: targets.dailyPageViews * 7,
        monthlyPageViews: targets.dailyPageViews * 30,
        dailyUniqueVisitors: targets.dailyUniqueVisitors,
        weeklyUniqueVisitors: targets.dailyUniqueVisitors * 6,
        monthlyUniqueVisitors: targets.dailyUniqueVisitors * 24,
      };
    },
  };

  if (typeof module !== "undefined" && module.exports) module.exports = helpers;
  root.ByteZoneAnalyticsHelpers = Object.freeze(helpers);
})(typeof globalThis === "undefined" ? this : globalThis);
