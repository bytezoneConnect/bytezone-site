const { db } = require("./database");
const { digest } = require("./security");
const { getMarketProduct } = require("./marketCatalog");

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RANGE_DAYS = 366;
const UUID_V4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const devices = new Set(["mobile", "tablet", "desktop"]);
const searchHostPatterns = [
  /(^|\.)google\.[a-z.]+$/,
  /(^|\.)bing\.com$/,
  /(^|\.)duckduckgo\.com$/,
  /(^|\.)search\.yahoo\.[a-z.]+$/,
  /(^|\.)baidu\.com$/,
  /(^|\.)yandex\.[a-z.]+$/,
];
const socialDomains = [
  "facebook.com", "instagram.com", "x.com", "twitter.com", "tiktok.com", "linkedin.com",
  "youtube.com", "reddit.com", "pinterest.com", "threads.net",
];
const retentionDays = readRetentionDays();

function readRetentionDays() {
  const configured = process.env.BYTEZONE_ANALYTICS_RETENTION_DAYS;
  if (configured === undefined) return 90;
  if (!/^\d+$/.test(configured)) throw new Error("BYTEZONE_ANALYTICS_RETENTION_DAYS must be a whole number between 1 and 730.");
  const days = Number(configured);
  if (!Number.isSafeInteger(days) || days < 1 || days > 730) {
    throw new Error("BYTEZONE_ANALYTICS_RETENTION_DAYS must be a whole number between 1 and 730.");
  }
  return days;
}

function invalid(message) {
  const error = new Error(message);
  error.status = 400;
  throw error;
}

function requireUuid(value, label) {
  if (typeof value !== "string" || !UUID_V4.test(value)) invalid(`${label} must be a random UUID.`);
  return value.toLowerCase();
}

function normalizePath(value) {
  if (typeof value !== "string" || value.length > 512 || !value.startsWith("/") || /[?#\u0000-\u001f]/.test(value)) {
    invalid("Each event requires a normalized page path without a query string or fragment.");
  }
  let pathname;
  try {
    pathname = new URL(value, "https://analytics.invalid").pathname;
  } catch {
    invalid("The page path is invalid.");
  }
  pathname = pathname.replace(/\/{2,}/g, "/");
  if (/^\/(?:admin-analytics|ops|operations(?:\.html)?|api)(?:\/|$)/i.test(pathname)) {
    invalid("Administrative and API paths cannot be collected.");
  }
  const segments = pathname.split("/").map((segment) => {
    if (!segment) return "";
    let decoded;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      invalid("The page path contains invalid encoding.");
    }
    if (
      /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(decoded) ||
      /^\d{6,}$/.test(decoded) ||
      /^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/.test(decoded) ||
      /^\+?[\d ().-]{7,}$/.test(decoded) ||
      /^[\da-f]{24,}$/i.test(decoded)
    ) return ":id";
    return encodeURIComponent(decoded);
  });
  const normalizedPath = segments.join("/");
  if (normalizedPath.length > 512) invalid("The normalized page path is too long.");
  return normalizedPath;
}

function normalizeSourceHost(value) {
  if (value === undefined || value === "") return "";
  if (typeof value !== "string" || value.length > 253 || !/^[a-z\d.-]+$/i.test(value)) {
    invalid("The referrer host is invalid.");
  }
  const host = value.toLowerCase().replace(/\.$/, "");
  if (!host || host.startsWith(".") || host.includes("..")) invalid("The referrer host is invalid.");
  return host;
}

function isDomain(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

function classifySource(host) {
  if (!host) return "direct";
  const configuredOrigin = process.env.BYTEZONE_PUBLIC_ORIGIN;
  if (configuredOrigin) {
    try {
      if (host === new URL(configuredOrigin).hostname.toLowerCase()) return "direct";
    } catch {
      // Invalid deployment configuration is validated during production startup.
    }
  }
  if (searchHostPatterns.some((pattern) => pattern.test(host))) return "search";
  if (socialDomains.some((domain) => isDomain(host, domain))) return "social";
  return "referral";
}

function normalizeEvent(event) {
  if (!event || typeof event !== "object" || Array.isArray(event)) invalid("Each event must be an object.");
  const allowed = new Set(["type", "eventId", "visitorId", "sessionId", "path", "device", "referrerHost", "productId"]);
  if (Object.keys(event).some((key) => !allowed.has(key))) invalid("An event contains unsupported fields.");
  if (!["page_view", "market_inquiry"].includes(event.type)) invalid("The analytics event type is invalid.");
  if (event.type === "page_view" && Object.hasOwn(event, "productId")) {
    invalid("Page-view events cannot include marketplace product data.");
  }
  if (!devices.has(event.device)) invalid("The device category is invalid.");
  const referrerHost = normalizeSourceHost(event.referrerHost);
  const marketProduct = event.type === "market_inquiry" ? getMarketProduct(event.productId) : null;
  if (event.type === "market_inquiry" && !marketProduct) invalid("The marketplace product is invalid.");
  return {
    eventId: requireUuid(event.eventId, "The event ID"),
    visitorDigest: digest(`website-visitor:${requireUuid(event.visitorId, "The visitor ID")}`),
    sessionDigest: digest(`website-session:${requireUuid(event.sessionId, "The session ID")}`),
    pagePath: normalizePath(event.path),
    sourceCategory: classifySource(referrerHost),
    deviceCategory: event.device,
    eventType: event.type,
    marketItemId: marketProduct ? event.productId : null,
    marketItemName: marketProduct ? marketProduct.name : null,
    listedPriceMwk: marketProduct ? marketProduct.listedPriceMwk : null,
  };
}

function recordEvents(body, now = new Date()) {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "events")) {
    invalid("The collector accepts only an events array.");
  }
  if (!Array.isArray(body.events) || body.events.length < 1 || body.events.length > 20) {
    invalid("Send between 1 and 20 analytics events per request.");
  }
  const events = body.events.map(normalizeEvent);
  const occurredAt = now.toISOString();
  const pendingEvents = events.filter((event) =>
    !db.prepare("SELECT 1 FROM website_analytics_events WHERE event_id = ?").get(event.eventId));
  if (!pendingEvents.length) return { accepted: 0, received: events.length };
  let accepted = 0;
  db.transaction(() => {
    const insert = db.prepare(`
      INSERT OR IGNORE INTO website_analytics_events
        (event_id, visitor_digest, session_digest, page_path, source_category, device_category, country_code,
         occurred_at, event_type, market_item_id, market_item_name, listed_price_mwk)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
    `);
    for (const event of pendingEvents) {
      accepted += insert.run(
        event.eventId,
        event.visitorDigest,
        event.sessionDigest,
        event.pagePath,
        event.sourceCategory,
        event.deviceCategory,
        occurredAt,
        event.eventType,
        event.marketItemId,
        event.marketItemName,
        event.listedPriceMwk,
      ).changes;
    }
    if (accepted > 0) {
      db.prepare("INSERT OR IGNORE INTO website_analytics_metadata (key, value) VALUES ('collection_started_at', ?)")
        .run(occurredAt);
    }
  })();
  return { accepted, received: events.length };
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

function getDateRange(query, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const defaultTo = validDate(today);
  const defaultFrom = new Date(defaultTo.getTime() - (29 * DAY_MS));
  const from = query.from === undefined ? defaultFrom : validDate(query.from);
  const to = query.to === undefined ? defaultTo : validDate(query.to);
  if (!from || !to) invalid("Date filters must use valid YYYY-MM-DD values.");
  if (to.toISOString().slice(0, 10) > today) invalid("The end date cannot be in the future.");
  const exclusiveEnd = new Date(to.getTime() + DAY_MS);
  const rangeDays = (exclusiveEnd.getTime() - from.getTime()) / DAY_MS;
  if (rangeDays < 1 || rangeDays > MAX_RANGE_DAYS) invalid(`Date range must be between 1 and ${MAX_RANGE_DAYS} days.`);
  return {
    fromDate: from.toISOString().slice(0, 10),
    toDate: to.toISOString().slice(0, 10),
    from: from.toISOString(),
    until: exclusiveEnd.toISOString(),
  };
}

function formatTrafficStatus(startedAt, range, retentionStart) {
  if (!startedAt) return "not_collected";
  if (range.until <= startedAt) return "not_collected";
  if (range.until <= retentionStart) return "expired";
  if (range.from < retentionStart || range.from < startedAt) return "partial";
  return "collected";
}

function countBy(rows, key) {
  return rows.map((row) => ({ [key]: row[key], pageViews: row.page_views }));
}

function getAnalyticsReport(query = {}, now = new Date()) {
  const range = getDateRange(query, now);
  const retentionStart = new Date(now.getTime() - retentionDays * DAY_MS).toISOString();
  const startedAt = db.prepare("SELECT value FROM website_analytics_metadata WHERE key = 'collection_started_at'").get()?.value || null;
  const trafficStatus = formatTrafficStatus(startedAt, range, retentionStart);
  const reportFrom = new Date(Math.max(
    Date.parse(range.from),
    Date.parse(retentionStart),
    startedAt ? Date.parse(startedAt) : now.getTime(),
  )).toISOString();
  const reportUntil = new Date(Math.min(Date.parse(range.until), now.getTime())).toISOString();
  const trafficSummary = db.prepare(`
    SELECT COUNT(*) AS page_views, COUNT(DISTINCT visitor_digest) AS unique_visitors
    FROM website_analytics_events
    WHERE event_type = 'page_view' AND occurred_at >= ? AND occurred_at < ?
  `).get(reportFrom, reportUntil);
  const liveVisitors = db.prepare(`
    SELECT COUNT(DISTINCT visitor_digest) AS count
    FROM website_analytics_events
    WHERE event_type = 'page_view' AND occurred_at >= ?
  `).get(new Date(now.getTime() - 5 * 60 * 1000).toISOString()).count;
  const dailyRows = db.prepare(`
    SELECT substr(occurred_at, 1, 10) AS date,
      COUNT(*) AS page_views, COUNT(DISTINCT visitor_digest) AS unique_visitors
    FROM website_analytics_events
    WHERE event_type = 'page_view' AND occurred_at >= ? AND occurred_at < ?
    GROUP BY substr(occurred_at, 1, 10)
    ORDER BY date
  `).all(reportFrom, reportUntil);
  const dailyMap = new Map(dailyRows.map((row) => [row.date, row]));
  const salesDailyRows = db.prepare(`
    SELECT substr(created_at, 1, 10) AS date, COUNT(*) AS sales_count,
      SUM(total_mwk) AS revenue_mwk
    FROM sales WHERE created_at >= ? AND created_at < ?
    GROUP BY substr(created_at, 1, 10)
  `).all(range.from, range.until);
  const registrationDailyRows = db.prepare(`
    SELECT substr(created_at, 1, 10) AS date, COUNT(*) AS registrations
    FROM users WHERE role = 'customer' AND created_at >= ? AND created_at < ?
    GROUP BY substr(created_at, 1, 10)
  `).all(range.from, range.until);
  const rentalDailyRows = db.prepare(`
    SELECT substr(created_at, 1, 10) AS date, SUM(amount_mwk) AS revenue_mwk
    FROM rental_payments WHERE created_at >= ? AND created_at < ?
    GROUP BY substr(created_at, 1, 10)
  `).all(range.from, range.until);
  const salesDailyMap = new Map(salesDailyRows.map((row) => [row.date, row.revenue_mwk]));
  const salesCountDailyMap = new Map(salesDailyRows.map((row) => [row.date, row.sales_count]));
  const registrationDailyMap = new Map(registrationDailyRows.map((row) => [row.date, row.registrations]));
  const rentalDailyMap = new Map(rentalDailyRows.map((row) => [row.date, row.revenue_mwk]));
  const daily = [];
  const businessDaily = [];
  for (let cursor = new Date(range.from); cursor.toISOString() < range.until; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const date = cursor.toISOString().slice(0, 10);
    const row = dailyMap.get(date);
    daily.push({
      date,
      pageViews: row?.page_views || 0,
      uniqueVisitors: row?.unique_visitors || 0,
    });
    businessDaily.push({
      date,
      posSalesCount: salesCountDailyMap.get(date) || 0,
      posSalesMwk: salesDailyMap.get(date) || 0,
      rentalPaymentsMwk: rentalDailyMap.get(date) || 0,
      customerRegistrations: registrationDailyMap.get(date) || 0,
    });
  }
  const sourceRows = db.prepare(`
    SELECT source_category, COUNT(*) AS page_views
    FROM website_analytics_events WHERE event_type = 'page_view' AND occurred_at >= ? AND occurred_at < ?
    GROUP BY source_category ORDER BY page_views DESC
  `).all(reportFrom, reportUntil);
  const deviceRows = db.prepare(`
    SELECT device_category, COUNT(*) AS page_views
    FROM website_analytics_events WHERE event_type = 'page_view' AND occurred_at >= ? AND occurred_at < ?
    GROUP BY device_category ORDER BY page_views DESC
  `).all(reportFrom, reportUntil);
  const pageRows = db.prepare(`
    SELECT page_path, COUNT(*) AS page_views, COUNT(DISTINCT visitor_digest) AS unique_visitors
    FROM website_analytics_events WHERE event_type = 'page_view' AND occurred_at >= ? AND occurred_at < ?
    GROUP BY page_path ORDER BY page_views DESC, page_path ASC LIMIT 10
  `).all(reportFrom, reportUntil);
  const marketInquiryRows = db.prepare(`
    SELECT market_item_id, market_item_name, listed_price_mwk, COUNT(*) AS inquiry_clicks
    FROM website_analytics_events
    WHERE event_type = 'market_inquiry' AND occurred_at >= ? AND occurred_at < ?
    GROUP BY market_item_id, market_item_name, listed_price_mwk
    ORDER BY inquiry_clicks DESC, market_item_name ASC
  `).all(reportFrom, reportUntil);
  const registrations = db.prepare(`
    SELECT COUNT(*) AS count FROM users
    WHERE role = 'customer' AND created_at >= ? AND created_at < ?
  `).get(range.from, range.until).count;
  const sales = db.prepare(`
    SELECT COUNT(*) AS count, COALESCE(SUM(total_mwk), 0) AS revenue_mwk,
      COALESCE(AVG(total_mwk), 0) AS average_mwk
    FROM sales WHERE created_at >= ? AND created_at < ?
  `).get(range.from, range.until);
  const payments = db.prepare(`
    SELECT COUNT(*) AS count, COALESCE(SUM(amount_mwk), 0) AS amount_mwk
    FROM rental_payments WHERE created_at >= ? AND created_at < ?
  `).get(range.from, range.until);
  const saleRows = db.prepare("SELECT items_json FROM sales WHERE created_at >= ? AND created_at < ?")
    .all(range.from, range.until);
  const productMap = new Map();
  for (const sale of saleRows) {
    const items = JSON.parse(sale.items_json);
    for (const item of items) {
      const previous = productMap.get(item.id) || { id: item.id, name: item.name, unitsSold: 0, revenueMwk: 0 };
      previous.unitsSold += item.quantity;
      previous.revenueMwk += item.lineTotalMwk;
      productMap.set(item.id, previous);
    }
  }
  const products = [...productMap.values()]
    .sort((left, right) => right.unitsSold - left.unitsSold || left.name.localeCompare(right.name))
    .slice(0, 10)
    .map(({ name, unitsSold, revenueMwk }) => ({ name, unitsSold, revenueMwk }));
  const repeatRentalCustomers = db.prepare(`
    SELECT COUNT(*) AS count FROM (
      SELECT customer_id FROM rentals
      WHERE checked_out_at >= ? AND checked_out_at < ?
      GROUP BY customer_id HAVING COUNT(*) > 1
    )
  `).get(range.from, range.until).count;
  const activity = db.prepare(`
    SELECT 'POS sales recorded' AS title, 'POS sale' AS unit_singular, 'POS sales' AS unit_plural,
      COUNT(*) AS record_count, SUM(total_mwk) AS amount_mwk, substr(created_at, 1, 10) AS activity_date
    FROM sales WHERE created_at >= ? AND created_at < ?
    GROUP BY substr(created_at, 1, 10)
    UNION ALL
    SELECT 'Rental payments received', 'rental payment', 'rental payments',
      COUNT(*), SUM(amount_mwk), substr(created_at, 1, 10)
    FROM rental_payments WHERE created_at >= ? AND created_at < ?
    GROUP BY substr(created_at, 1, 10)
    UNION ALL
    SELECT 'Customer registrations', 'customer account', 'customer accounts',
      COUNT(*), NULL, substr(created_at, 1, 10)
    FROM users WHERE role = 'customer' AND created_at >= ? AND created_at < ?
    GROUP BY substr(created_at, 1, 10)
    UNION ALL
    SELECT 'Rentals checked out', 'rental', 'rentals',
      COUNT(*), NULL, substr(checked_out_at, 1, 10)
    FROM rentals WHERE checked_out_at >= ? AND checked_out_at < ?
    GROUP BY substr(checked_out_at, 1, 10)
    ORDER BY activity_date DESC LIMIT 12
  `).all(range.from, range.until, range.from, range.until, range.from, range.until, range.from, range.until)
    .map((item) => ({
      title: item.title,
      detail: `${item.record_count.toLocaleString("en-US")} ${item.record_count === 1 ? item.unit_singular : item.unit_plural}` +
        (item.amount_mwk === null ? "" : ` · MWK ${Number(item.amount_mwk).toLocaleString("en-US")}`),
      date: item.activity_date,
    }));

  return {
    range: { from: range.fromDate, to: range.toDate, timezone: "UTC" },
    traffic: {
      status: trafficStatus,
      collectionStartedAt: startedAt,
      retainedFrom: retentionStart,
      pageViews: trafficSummary.page_views,
      uniqueVisitors: trafficSummary.unique_visitors,
      liveVisitors,
      liveVisitorsStatus: startedAt ? "collected" : "not_collected",
      daily,
      sources: countBy(sourceRows, "source_category").map(({ source_category, pageViews }) => ({ source: source_category, pageViews })),
      devices: countBy(deviceRows, "device_category").map(({ device_category, pageViews }) => ({ device: device_category, pageViews })),
      pages: pageRows.map((row) => ({ path: row.page_path, pageViews: row.page_views, uniqueVisitors: row.unique_visitors })),
      marketInquiries: {
        count: marketInquiryRows.reduce((sum, row) => sum + row.inquiry_clicks, 0),
        items: marketInquiryRows.map((row) => ({
          productId: row.market_item_id,
          productName: row.market_item_name,
          listedPriceMwk: row.listed_price_mwk,
          inquiryClicks: row.inquiry_clicks,
        })),
      },
      countries: {
        status: "unavailable",
        reason: "No trusted country data source is configured.",
        values: [],
      },
    },
    business: {
      customerRegistrations: registrations,
      posSales: {
        count: sales.count,
        revenueMwk: sales.revenue_mwk,
        averageSaleMwk: sales.average_mwk,
        productsSold: products.reduce((sum, product) => sum + product.unitsSold, 0),
        products,
        source: "Recorded POS sales; not independently processor-verified.",
      },
      rentalPayments: {
        count: payments.count,
        revenueMwk: payments.amount_mwk,
        description: "Confirmed rental payments collected; rental charges are not included.",
      },
      daily: businessDaily,
      combinedCollectedMwk: sales.revenue_mwk + payments.amount_mwk,
      combinedCollectedDescription: "Recorded POS sales plus confirmed rental payments; rental charges are not counted separately.",
      repeatRentalCustomers,
    },
    activity,
  };
}

function cleanupExpiredAnalytics(now = new Date()) {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS).toISOString();
  const expired = db.prepare("SELECT 1 FROM website_analytics_events WHERE occurred_at < ? LIMIT 1").get(cutoff);
  if (!expired) return 0;
  return db.transaction(() => db.prepare("DELETE FROM website_analytics_events WHERE occurred_at < ?").run(cutoff).changes)();
}

function startRetentionCleanup(logger = console) {
  let lastRun = 0;
  const run = () => {
    try {
      cleanupExpiredAnalytics();
      lastRun = Date.now();
    } catch (error) {
      logger.error("Website analytics retention cleanup failed.", error);
    }
  };
  run();
  const timer = setInterval(() => {
    if (Date.now() - lastRun >= DAY_MS) run();
  }, 60 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}

module.exports = {
  cleanupExpiredAnalytics,
  getAnalyticsReport,
  recordEvents,
  retentionDays,
  startRetentionCleanup,
};
