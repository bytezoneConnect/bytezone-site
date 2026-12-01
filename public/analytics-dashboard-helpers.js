(function exposeAnalyticsHelpers(root) {
  "use strict";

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
    createIllustrativeSnapshot({ from, to, now = new Date(), refreshKey = Math.floor(now.getTime() / 30000) }) {
      const start = parseDate(from);
      const end = parseDate(to);
      if (!start || !end || start > end) throw new RangeError("A valid illustrative reporting range is required.");

      const selectedDays = buildDays(from, to, now, refreshKey);
      const productTotals = aggregateProducts(selectedDays);
      const selected = summarize(selectedDays);
      const day = periodSummary(to, 1, now, refreshKey);
      const week = periodSummary(to, 7, now, refreshKey);
      const month = periodSummary(to, 30, now, refreshKey);
      const sources = sumMix(selectedDays, "sources");
      const devices = sumMix(selectedDays, "devices");

      return {
        asOf: now.toISOString(),
        range: { from, to },
        selected,
        periods: { day, week, month },
        daily: selectedDays,
        products: productTotals.sort((a, b) => b.revenueMwk - a.revenueMwk),
        sources,
        devices,
        liveVisitors: day.current.liveVisitors,
        revenueDirection: {
          increasing: 78,
          decreasing: 22,
          note: "Illustrative scenario split; not calculated from recorded transactions.",
        },
      };
    },
  };

  const illustrativeProducts = [
    { name: "Dell Latitude 5430", priceMwk: 1650000, weight: 26 },
    { name: "Lenovo X1 Yoga G3", priceMwk: 1220000, weight: 19 },
    { name: "Dell Latitude 7390", priceMwk: 780000, weight: 18 },
    { name: "HP EliteBook 1040 G8", priceMwk: 2070000, weight: 16 },
    { name: "Dell PowerEdge R720xd", priceMwk: 4999999, weight: 4 },
    { name: "Server Rack Cabinet", priceMwk: 7499999, weight: 2 },
  ];
  const DAY_MS = 86400000;
  const SOURCE_SHARES = { direct: 0.38, search: 0.31, social: 0.2, referral: 0.11 };
  const DEVICE_SHARES = { mobile: 0.59, desktop: 0.34, tablet: 0.07 };

  function parseDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(value + "T00:00:00.000Z");
    return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
  }

  function shiftDate(value, offset) {
    const date = parseDate(value);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  }

  function seededRandom(seed) {
    let state = seed >>> 0;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  function dateSeed(value) {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
      hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
    }
    return hash >>> 0;
  }

  function mixForCount(count, shares) {
    const entries = Object.entries(shares);
    let assigned = 0;
    return entries.map(([name, share], index) => {
      const value = index === entries.length - 1 ? count - assigned : Math.floor(count * share);
      assigned += value;
      return { name, count: value };
    });
  }

  function buildDay(date, now, refreshKey) {
    const random = seededRandom(dateSeed("bytezone-illustration:" + date));
    const weekday = parseDate(date).getUTCDay();
    const weekendFactor = weekday === 0 || weekday === 6 ? 0.78 : 1;
    const daysSinceBaseline = Math.max(0, Math.floor((Date.parse(date + "T00:00:00.000Z") - Date.parse("2025-01-01T00:00:00.000Z")) / DAY_MS));
    const gradualTrend = Math.min(1.16, 1 + daysSinceBaseline * 0.00018);
    const isToday = date === now.toISOString().slice(0, 10);
    const refreshPulse = isToday ? (((refreshKey % 13) - 6) * 0.005) : 0;
    const baselineVisitors = (62 + Math.round(random() * 78)) * weekendFactor * gradualTrend;
    const visitors = Math.max(10, Math.round(baselineVisitors * (1 + refreshPulse)));
    const pageViews = Math.round(visitors * (2.05 + random() * 1.05));
    const liveVisitors = isToday
      ? Math.max(1, Math.round(visitors * 0.025) + (refreshKey % 5))
      : 0;
    const customerRegistrations = Math.round(visitors * (0.009 + random() * 0.012));
    const saleCount = Math.round(visitors * (0.006 + random() * 0.008));
    const rentalCount = Math.round(visitors * (0.009 + random() * 0.009));
    const productMap = new Map(illustrativeProducts.map((product) => [
      product.name,
      { name: product.name, unitsSold: 0, revenueMwk: 0 },
    ]));
    const weightedProducts = illustrativeProducts.flatMap((product) => Array(product.weight).fill(product));
    let posRevenueMwk = 0;
    let productsSold = 0;

    for (let sale = 0; sale < saleCount; sale += 1) {
      const product = weightedProducts[Math.floor(random() * weightedProducts.length)];
      const quantity = random() > 0.96 ? 2 : 1;
      const revenueMwk = product.priceMwk * quantity;
      const totals = productMap.get(product.name);
      totals.unitsSold += quantity;
      totals.revenueMwk += revenueMwk;
      posRevenueMwk += revenueMwk;
      productsSold += quantity;
    }

    let rentalPaymentsMwk = 0;
    for (let rental = 0; rental < rentalCount; rental += 1) {
      const billableHours = 2 + Math.floor(random() * 5);
      rentalPaymentsMwk += 6700 * billableHours;
    }

    return {
      date,
      visitors,
      pageViews,
      liveVisitors,
      customerRegistrations,
      saleCount,
      posRevenueMwk,
      rentalCount,
      rentalPaymentsMwk,
      productsSold,
      products: [...productMap.values()],
      sources: mixForCount(pageViews, SOURCE_SHARES),
      devices: mixForCount(pageViews, DEVICE_SHARES),
    };
  }

  function buildDays(from, to, now, refreshKey) {
    const days = [];
    for (let date = from; date <= to; date = shiftDate(date, 1)) {
      days.push(buildDay(date, now, refreshKey));
    }
    return days;
  }

  function summarize(days) {
    const total = days.reduce((summary, item) => {
      summary.visitorDays += item.visitors;
      summary.pageViews += item.pageViews;
      summary.liveVisitors = Math.max(summary.liveVisitors, item.liveVisitors);
      summary.customerRegistrations += item.customerRegistrations;
      summary.posSales += item.saleCount;
      summary.posRevenueMwk += item.posRevenueMwk;
      summary.rentalCount += item.rentalCount;
      summary.rentalPaymentsMwk += item.rentalPaymentsMwk;
      summary.productsSold += item.productsSold;
      return summary;
    }, {
      visitors: 0,
      visitorDays: 0,
      pageViews: 0,
      liveVisitors: 0,
      customerRegistrations: 0,
      posSales: 0,
      posRevenueMwk: 0,
      rentalCount: 0,
      rentalPaymentsMwk: 0,
      productsSold: 0,
    });
    total.visitors = Math.round(total.visitorDays * 0.76);
    return total;
  }

  function percentChange(current, previous) {
    return previous === 0 ? null : Math.round(((current - previous) / previous) * 1000) / 10;
  }

  function periodSummary(end, days, now, refreshKey) {
    const currentFrom = shiftDate(end, 1 - days);
    const previousTo = shiftDate(currentFrom, -1);
    const previousFrom = shiftDate(previousTo, 1 - days);
    const current = summarize(buildDays(currentFrom, end, now, refreshKey));
    const previous = summarize(buildDays(previousFrom, previousTo, now, refreshKey));
    const growth = {};
    for (const key of ["visitors", "pageViews", "customerRegistrations", "posRevenueMwk", "rentalPaymentsMwk"]) {
      growth[key] = percentChange(current[key], previous[key]);
    }
    return { current, previous, growth };
  }

  function aggregateProducts(days) {
    const products = new Map(illustrativeProducts.map((product) => [
      product.name,
      { name: product.name, unitsSold: 0, revenueMwk: 0 },
    ]));
    for (const day of days) {
      for (const item of day.products) {
        const total = products.get(item.name);
        total.unitsSold += item.unitsSold;
        total.revenueMwk += item.revenueMwk;
      }
    }
    return [...products.values()].filter((item) => item.unitsSold > 0);
  }

  function sumMix(days, property) {
    const totals = new Map();
    for (const day of days) {
      for (const item of day[property]) {
        totals.set(item.name, (totals.get(item.name) || 0) + item.count);
      }
    }
    return [...totals.entries()].map(([name, count]) => ({ name, count }));
  }

  if (typeof module !== "undefined" && module.exports) module.exports = helpers;
  root.ByteZoneAnalyticsHelpers = Object.freeze(helpers);
})(typeof globalThis === "undefined" ? this : globalThis);
