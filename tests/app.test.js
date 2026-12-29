const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { OAuth2Client } = require("google-auth-library");

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "bytezone-test-"));
process.env.BYTEZONE_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
process.env.BYTEZONE_DATABASE_PATH = path.join(temporaryDirectory, "test.sqlite");
process.env.BYTEZONE_VAULT_PATH = path.join(temporaryDirectory, "vault");
process.env.NODE_ENV = "test";

const { app, createUser } = require("../src/app");
const { db, migrate } = require("../src/database");
const { decryptJson, digest } = require("../src/security");
const { cleanupExpiredAnalytics, getAnalyticsReport, retentionDays } = require("../src/websiteAnalytics");
const { registerGracefulShutdown } = require("../server");

test("graceful shutdown waits for HTTP server closure before closing the database", async () => {
  const signals = new EventEmitter();
  let closeServer;
  let serverCloseCalls = 0;
  let cleanupStopCalls = 0;
  let databaseCloseCalls = 0;
  const logger = { log() {}, error() {} };
  const server = {
    close(callback) {
      serverCloseCalls += 1;
      closeServer = callback;
    },
  };
  const database = {
    async close() {
      databaseCloseCalls += 1;
    },
  };
  const shutdown = registerGracefulShutdown(server, database, signals, logger, () => { cleanupStopCalls += 1; });

  signals.emit("SIGTERM");
  signals.emit("SIGINT");
  signals.emit("SIGTERM");
  assert.equal(serverCloseCalls, 1);
  assert.equal(databaseCloseCalls, 0);

  closeServer();
  await shutdown("SIGTERM");
  assert.equal(cleanupStopCalls, 1);
  assert.equal(databaseCloseCalls, 1);
});

test("authenticated rentals, encrypted ownership evidence, sales, and admin workflows", async (t) => {
  await migrate();
  const publicInquiryMigration = db.prepare("SELECT name FROM schema_migrations WHERE name = ?").get("004_public_inquiries.sql");
  assert.ok(publicInquiryMigration);
  assert.ok(db.prepare("SELECT name FROM schema_migrations WHERE name = ?").get("005_website_analytics.sql"));
  assert.ok(db.prepare("SELECT name FROM schema_migrations WHERE name = ?").get("006_market_inquiry_analytics.sql"));
  const today = new Date().toISOString().slice(0, 10);
  const initialAnalytics = getAnalyticsReport({ from: today, to: today });
  assert.equal(initialAnalytics.traffic.status, "not_collected");
  assert.equal(initialAnalytics.traffic.pageViews, 0);
  assert.equal(initialAnalytics.traffic.uniqueVisitors, 0);
  assert.equal(initialAnalytics.traffic.liveVisitorsStatus, "not_collected");
  assert.equal(initialAnalytics.traffic.countries.status, "unavailable");
  assert.deepEqual(
    db.prepare("PRAGMA table_info(website_analytics_events)").all().map((column) => column.name),
    ["event_id", "visitor_digest", "session_digest", "page_path", "source_category", "device_category", "country_code", "occurred_at", "event_type", "market_item_id", "market_item_name", "listed_price_mwk"],
  );
  assert.deepEqual(
    db.prepare("PRAGMA table_info(public_inquiries)").all().map((column) => column.name),
    ["id", "encrypted_details", "created_at"],
  );
  await migrate();
  assert.equal(db.prepare("SELECT name FROM schema_migrations WHERE name = ?").all("004_public_inquiries.sql").length, 1);

  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await db.close();
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  const originalGoogleConfig = {
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    publicOrigin: process.env.BYTEZONE_PUBLIC_ORIGIN,
  };
  process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
  process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";
  process.env.BYTEZONE_PUBLIC_ORIGIN = "https://bytezone.example";
  t.after(() => {
    if (originalGoogleConfig.clientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = originalGoogleConfig.clientId;
    if (originalGoogleConfig.clientSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = originalGoogleConfig.clientSecret;
    if (originalGoogleConfig.publicOrigin === undefined) delete process.env.BYTEZONE_PUBLIC_ORIGIN;
    else process.env.BYTEZONE_PUBLIC_ORIGIN = originalGoogleConfig.publicOrigin;
  });

  let googleIdentity;
  const originalGetToken = OAuth2Client.prototype.getToken;
  const originalVerifyIdToken = OAuth2Client.prototype.verifyIdToken;
  OAuth2Client.prototype.getToken = async (code) => {
    assert.equal(code, "mock-google-code");
    return { tokens: { id_token: "mock-google-id-token" } };
  };
  OAuth2Client.prototype.verifyIdToken = async ({ idToken, audience }) => {
    assert.equal(idToken, "mock-google-id-token");
    assert.equal(audience, "test-google-client-id");
    return { getPayload: () => googleIdentity };
  };
  t.after(() => {
    OAuth2Client.prototype.getToken = originalGetToken;
    OAuth2Client.prototype.verifyIdToken = originalVerifyIdToken;
  });

  const origin = `http://127.0.0.1:${server.address().port}`;
  let cookies = new Map();
  let csrfToken = "";

  function updateCookies(response) {
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";");
      const separator = pair.indexOf("=");
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (header.includes("Max-Age=0")) cookies.delete(name);
      else cookies.set(name, value);
    }
  }

  async function call(url, { method = "GET", body, form, redirect = "follow", requestOrigin, csrfHeader = csrfToken } = {}) {
    const headers = { cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; ") };
    if (requestOrigin) headers.origin = requestOrigin;
    if (method !== "GET" && csrfHeader !== null) headers["x-csrf-token"] = csrfHeader;
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${origin}${url}`, {
      method,
      headers,
      redirect,
      body: form || (body === undefined ? undefined : JSON.stringify(body)),
    });
    updateCookies(response);
    const responseBody = response.status === 204 ? null
      : response.headers.get("content-type")?.includes("application/json") ? await response.json()
        : await response.text();
    return { response, body: responseBody };
  }

  assert.equal(cookies.has("bzcsrf"), false);
  const csrfResponse = await call("/api/csrf");
  csrfToken = csrfResponse.body.csrfToken;
  assert.match(csrfToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(cookies.get("bzcsrf"), csrfToken);

  const repeatedCsrfResponse = await call("/api/csrf");
  assert.equal(repeatedCsrfResponse.body.csrfToken, csrfToken);
  assert.equal(cookies.get("bzcsrf"), csrfToken);

  cookies.set("bzcsrf", "invalid-cookie-value");
  const invalidCsrfResponse = await call("/api/csrf");
  assert.match(invalidCsrfResponse.body.csrfToken, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(invalidCsrfResponse.body.csrfToken, "invalid-cookie-value");
  assert.equal(cookies.get("bzcsrf"), invalidCsrfResponse.body.csrfToken);
  csrfToken = invalidCsrfResponse.body.csrfToken;

  assert.equal((await call("/api/admin/analytics")).response.status, 401);
  const visitorA = crypto.randomUUID();
  const visitorB = crypto.randomUUID();
  const sessionA = crypto.randomUUID();
  const sessionB = crypto.randomUUID();
  const trackedEvents = [
    { type: "page_view", eventId: crypto.randomUUID(), visitorId: visitorA, sessionId: sessionA, path: "/", device: "desktop", referrerHost: "" },
    { type: "page_view", eventId: crypto.randomUUID(), visitorId: visitorA, sessionId: sessionA, path: "/market", device: "mobile", referrerHost: "www.google.com" },
    { type: "page_view", eventId: crypto.randomUUID(), visitorId: visitorB, sessionId: sessionB, path: "/", device: "tablet", referrerHost: "facebook.com" },
    { type: "page_view", eventId: crypto.randomUUID(), visitorId: visitorB, sessionId: sessionB, path: "/customers/jane%40example.test/1234567", device: "tablet", referrerHost: "" },
  ];
  assert.equal((await call("/api/analytics/events", {
    method: "POST",
    body: { events: [trackedEvents[0]] },
    requestOrigin: "https://bytezone.example",
    csrfHeader: null,
  })).response.status, 403);
  const collectedEvents = await call("/api/analytics/events", {
    method: "POST",
    body: { events: trackedEvents },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(collectedEvents.response.status, 202);
  assert.deepEqual(collectedEvents.body, { accepted: 4, received: 4 });
  const marketInquiryEvent = {
    type: "market_inquiry",
    eventId: crypto.randomUUID(),
    visitorId: crypto.randomUUID(),
    sessionId: crypto.randomUUID(),
    path: "/",
    device: "desktop",
    referrerHost: "",
    productId: "laptop-1",
  };
  const collectedMarketInquiry = await call("/api/analytics/events", {
    method: "POST",
    body: { events: [marketInquiryEvent] },
    requestOrigin: "https://bytezone.example",
  });
  assert.deepEqual(collectedMarketInquiry.body, { accepted: 1, received: 1 });
  assert.deepEqual(
    db.prepare("SELECT event_type, market_item_id, market_item_name, listed_price_mwk FROM website_analytics_events WHERE event_id = ?")
      .get(marketInquiryEvent.eventId),
    {
      event_type: "market_inquiry",
      market_item_id: "laptop-1",
      market_item_name: "Dell Latitude 5430",
      listed_price_mwk: 1650000,
    },
  );
  const invalidMarketInquiry = await call("/api/analytics/events", {
    method: "POST",
    body: { events: [{ ...marketInquiryEvent, eventId: crypto.randomUUID(), productId: "not-a-market-product" }] },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(invalidMarketInquiry.response.status, 400);
  const clientPricedInquiry = await call("/api/analytics/events", {
    method: "POST",
    body: { events: [{ ...marketInquiryEvent, eventId: crypto.randomUUID(), listedPriceMwk: 1 }] },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(clientPricedInquiry.response.status, 400);
  const duplicateEvents = await call("/api/analytics/events", {
    method: "POST",
    body: { events: [trackedEvents[0]] },
    requestOrigin: "https://bytezone.example",
  });
  assert.deepEqual(duplicateEvents.body, { accepted: 0, received: 1 });
  const invalidEvent = await call("/api/analytics/events", {
    method: "POST",
    body: { events: [{ ...trackedEvents[0], path: "/market?private=value" }] },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(invalidEvent.response.status, 400);
  const invalidEventFields = await call("/api/analytics/events", {
    method: "POST",
    body: { events: [{ ...trackedEvents[0], email: "private@example.test" }] },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(invalidEventFields.response.status, 400);
  const oversizedEvents = await call("/api/analytics/events", {
    method: "POST",
    body: { events: [{ ...trackedEvents[0], path: `/${"a".repeat(9000)}` }] },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(oversizedEvents.response.status, 413);
  assert.equal((await call(`/api/admin/analytics?from=${today}&to=${today}`)).response.status, 401);

  const contactInquiry = {
    type: "Website contact request",
    name: "Test Prospect",
    email: "prospect@example.test",
    phone: "0999 000 001",
    service: "IT Security",
    message: "Please provide an IT security consultation.",
  };
  assert.equal((await call("/api/public-inquiries", {
    method: "POST",
    body: contactInquiry,
    requestOrigin: "https://bytezone.example",
    csrfHeader: null,
  })).response.status, 403);
  assert.equal((await call("/api/public-inquiries", {
    method: "POST",
    body: contactInquiry,
    requestOrigin: "https://other.example",
  })).response.status, 403);

  assert.equal((await call("/api/auth/google/status")).body.clientId, "test-google-client-id");
  const googleClientId = process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_ID;
  assert.equal((await call("/api/auth/google/status")).body.clientId, "476466036015-8lomocr4u059678hk39n7p2jobdc5elt.apps.googleusercontent.com");
  const defaultClientResponse = await call("/api/auth/google/start", { redirect: "manual" });
  assert.equal(defaultClientResponse.response.status, 302);
  assert.equal(new URL(defaultClientResponse.response.headers.get("location")).searchParams.get("client_id"), "476466036015-8lomocr4u059678hk39n7p2jobdc5elt.apps.googleusercontent.com");
  process.env.GOOGLE_CLIENT_ID = googleClientId;
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_CLIENT_SECRET;
  assert.equal((await call("/api/auth/google/status")).body.enabled, true);
  assert.equal((await call("/api/auth/google/start", { redirect: "manual" })).response.status, 503);
  process.env.GOOGLE_CLIENT_SECRET = googleClientSecret;
  assert.equal((await call("/api/health")).body.status, "ok");
  assert.equal((await call("/")).response.status, 200);
  assert.equal((await call("/ops")).response.status, 200);

  function assertStoredInquiry(result, expected) {
    assert.equal(result.response.status, 201);
    assert.match(result.body.inquiryId, /^[0-9a-f-]{36}$/);
    const stored = db.prepare("SELECT id, encrypted_details, created_at FROM public_inquiries WHERE id = ?")
      .get(result.body.inquiryId);
    assert.ok(stored);
    assert.equal(stored.id, result.body.inquiryId);
    assert.ok(!stored.encrypted_details.includes(expected.email));
    assert.deepEqual(decryptJson(stored.encrypted_details), expected);
    assert.ok(!Number.isNaN(Date.parse(stored.created_at)));
  }

  const contactResult = await call("/api/public-inquiries", {
    method: "POST",
    body: contactInquiry,
    requestOrigin: "https://bytezone.example",
  });
  assertStoredInquiry(contactResult, contactInquiry);

  const signupResult = await call("/api/public-inquiries", {
    method: "POST",
    body: {
      type: "Website newsletter and market signup",
      name: "Website signup",
      email: "Signup@example.test",
      phone: "+265 999 000 003",
      service: "Marketplace and updates",
      message: "Please add this person to ByteZoneConnect updates and market launch notifications.",
      _subject: "New ByteZoneConnect Signup!",
      _captcha: "false",
    },
    requestOrigin: "https://bytezone.example",
  });
  assertStoredInquiry(signupResult, {
    type: "Website newsletter and market signup",
    name: "Website signup",
    email: "signup@example.test",
    phone: "+265 999 000 003",
    service: "Marketplace and updates",
    message: "Please add this person to ByteZoneConnect updates and market launch notifications.",
  });

  const enrollmentResult = await call("/api/public-inquiries", {
    method: "POST",
    body: {
      name: "Test Student",
      email: "student@example.test",
      whatsapp: "0999000002",
      course: "Full Stack Web Dev - MWK 255,000",
      message: "I would like to enroll.",
    },
    requestOrigin: "https://bytezone.example",
  });
  assertStoredInquiry(enrollmentResult, {
    type: "Academy enrollment",
    name: "Test Student",
    email: "student@example.test",
    phone: "0999000002",
    service: "Full Stack Web Dev - MWK 255,000",
    message: "I would like to enroll.",
  });

  const missingName = await call("/api/public-inquiries", {
    method: "POST",
    body: { ...contactInquiry, name: " " },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(missingName.response.status, 400);
  const invalidEmail = await call("/api/public-inquiries", {
    method: "POST",
    body: { ...contactInquiry, email: "not-an-email" },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(invalidEmail.response.status, 400);
  const phoneOnlyPlus = await call("/api/public-inquiries", {
    method: "POST",
    body: { ...contactInquiry, phone: "+" },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(phoneOnlyPlus.response.status, 400);
  const phoneWithoutDigits = await call("/api/public-inquiries", {
    method: "POST",
    body: { ...contactInquiry, phone: "letters" },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(phoneWithoutDigits.response.status, 400);
  const enrollmentWithoutPhone = await call("/api/public-inquiries", {
    method: "POST",
    body: {
      name: "Student Without Phone",
      email: "student-without-phone@example.test",
      course: "Full Stack Web Dev - MWK 255,000",
      message: "I would like to enroll.",
    },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(enrollmentWithoutPhone.response.status, 400);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM public_inquiries").get().count, 3);

  db.exec(`
    CREATE TRIGGER reject_public_inquiry BEFORE INSERT ON public_inquiries
    BEGIN SELECT RAISE(ABORT, 'sensitive database failure'); END
  `);
  const databaseFailure = await call("/api/public-inquiries", {
    method: "POST",
    body: contactInquiry,
    requestOrigin: "https://bytezone.example",
  });
  db.exec("DROP TRIGGER reject_public_inquiry");
  assert.equal(databaseFailure.response.status, 500);
  assert.equal(databaseFailure.body.error, "The request could not be completed. Contact the system administrator.");

  const lastAllowedInquiry = await call("/api/public-inquiries", {
    method: "POST",
    body: { ...contactInquiry, email: "repeat@example.test" },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(lastAllowedInquiry.response.status, 201);
  const countBeforeRateLimit = db.prepare("SELECT COUNT(*) AS count FROM public_inquiries").get().count;
  const rateLimited = await call("/api/public-inquiries", {
    method: "POST",
    body: { ...contactInquiry, email: "rate-limited@example.test" },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(rateLimited.response.status, 429);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM public_inquiries").get().count, countBeforeRateLimit);

  const customerPassword = "customer-password-12";
  const registration = await call("/api/auth/register", {
    method: "POST",
    body: { email: "customer@example.test", password: customerPassword, name: "Test Customer", phone: "0999000000" },
  });
  assert.equal(registration.response.status, 201);
  csrfToken = registration.body.csrfToken;
  const customerId = registration.body.user.id;

  delete process.env.GOOGLE_CLIENT_SECRET;
  const googleCredentialStatus = await call("/api/auth/google/status");
  assert.equal(googleCredentialStatus.body.enabled, true);
  assert.equal(googleCredentialStatus.body.clientId, "test-google-client-id");
  googleIdentity = {
    sub: "google-customer-subject",
    email: "customer@example.test",
    email_verified: true,
    name: "Test Customer",
    nonce: googleCredentialStatus.body.nonce,
  };
  const clientIdOnlyLogin = await call("/api/auth/google/credential", {
    method: "POST",
    body: { credential: "mock-google-id-token" },
  });
  assert.equal(clientIdOnlyLogin.response.status, 200);
  assert.equal(clientIdOnlyLogin.body.user.id, customerId);
  csrfToken = clientIdOnlyLogin.body.csrfToken;
  assert.equal((await call("/api/customers")).response.status, 403);
  assert.equal((await call("/api/sales")).response.status, 403);
  assert.equal((await call("/api/admin/analytics")).response.status, 403);

  await call("/api/auth/google/status");
  const missingGoogleCredential = await call("/api/auth/google/credential", { method: "POST" });
  assert.equal(missingGoogleCredential.response.status, 400);

  await call("/api/auth/google/status");
  googleIdentity.nonce = "incorrect-nonce";
  const invalidNonceLogin = await call("/api/auth/google/credential", {
    method: "POST",
    body: { credential: "mock-google-id-token" },
  });
  assert.equal(invalidNonceLogin.response.status, 401);
  process.env.GOOGLE_CLIENT_SECRET = googleClientSecret;

  const unverifiedPrimaryRegistration = await call("/api/auth/register", {
    method: "POST",
    body: { email: "gomesshumba97@gmail.com", password: "unverified-primary-password", name: "Primary Admin" },
  });
  assert.equal(unverifiedPrimaryRegistration.response.status, 201);
  assert.equal(unverifiedPrimaryRegistration.body.user.role, "customer");
  csrfToken = unverifiedPrimaryRegistration.body.csrfToken;
  assert.equal((await call("/api/admin/dashboard")).response.status, 403);

  const primaryAdminStatus = await call("/api/auth/google/status");
  googleIdentity = {
    sub: "google-primary-admin-subject",
    email: "gomesshumba97@gmail.com",
    email_verified: true,
    name: "Primary Admin",
    nonce: primaryAdminStatus.body.nonce,
  };
  const primaryAdminLogin = await call("/api/auth/google/credential", {
    method: "POST",
    body: { credential: "mock-google-id-token" },
  });
  assert.equal(primaryAdminLogin.response.status, 200);
  assert.equal(primaryAdminLogin.body.user.role, "admin");
  assert.equal(db.prepare("SELECT role FROM users WHERE email_digest = ?").get(digest("gomesshumba97@gmail.com")).role, "admin");
  assert.equal((await call("/api/admin/dashboard")).response.status, 200);
  const trafficReport = await call(`/api/admin/analytics?from=${today}&to=${today}`);
  assert.equal(trafficReport.response.status, 200);
  assert.equal(trafficReport.body.illustrative, undefined);
  assert.equal(trafficReport.body.planningTargets, undefined);
  assert.equal(trafficReport.body.traffic.status, "partial");
  assert.equal(trafficReport.body.traffic.pageViews, 4);
  assert.equal(trafficReport.body.traffic.uniqueVisitors, 2);
  assert.equal(trafficReport.body.traffic.liveVisitors, 2);
  assert.equal(trafficReport.body.traffic.liveVisitorsStatus, "collected");
  assert.equal(trafficReport.body.traffic.daily[0].pageViews, 4);
  assert.equal(trafficReport.body.traffic.daily[0].uniqueVisitors, 2);
  assert.equal(trafficReport.body.traffic.sources.reduce((sum, row) => sum + row.pageViews, 0), 4);
  assert.equal(trafficReport.body.traffic.devices.reduce((sum, row) => sum + row.pageViews, 0), 4);
  assert.equal(trafficReport.body.traffic.pages.reduce((sum, row) => sum + row.pageViews, 0), 4);
  assert.equal(trafficReport.body.traffic.marketInquiries.count, 1);
  assert.deepEqual(trafficReport.body.traffic.marketInquiries.items, [{
    productId: "laptop-1",
    productName: "Dell Latitude 5430",
    listedPriceMwk: 1650000,
    inquiryClicks: 1,
  }]);
  assert.deepEqual(trafficReport.body.traffic.sources.map((row) => row.source).sort(), ["direct", "search", "social"]);
  assert.deepEqual(trafficReport.body.traffic.devices.map((row) => row.device).sort(), ["desktop", "mobile", "tablet"]);
  assert.deepEqual(trafficReport.body.traffic.countries.values, []);
  assert.equal(JSON.stringify(trafficReport.body).includes(visitorA), false);
  assert.equal(trafficReport.body.traffic.pages.some((page) => page.path === "/customers/:id/:id"), true);
  assert.equal(JSON.stringify(trafficReport.body).includes("jane@example.test"), false);
  const priorDay = new Date(`${today}T00:00:00.000Z`);
  priorDay.setUTCDate(priorDay.getUTCDate() - 1);
  const priorDayString = priorDay.toISOString().slice(0, 10);
  const priorDayReport = await call(`/api/admin/analytics?from=${priorDayString}&to=${priorDayString}`);
  assert.equal(priorDayReport.body.traffic.pageViews, 0);
  assert.equal(priorDayReport.body.traffic.status, "not_collected");
  const invalidRange = await call("/api/admin/analytics?from=2026-02-31&to=2026-03-01");
  assert.equal(invalidRange.response.status, 400);
  const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const futureRange = await call(`/api/admin/analytics?from=${futureDate}&to=${futureDate}`);
  assert.equal(futureRange.response.status, 400);
  csrfToken = primaryAdminLogin.body.csrfToken;
  const customerList = await call("/api/customers");
  assert.ok(customerList.body.customers.some((customer) => customer.email === "customer@example.test"));

  async function startGoogleSignIn(profile) {
    const response = await call("/api/auth/google/start", { redirect: "manual" });
    assert.equal(response.response.status, 302);
    const authorizationUrl = new URL(response.response.headers.get("location"));
    assert.equal(authorizationUrl.hostname, "accounts.google.com");
    assert.equal(authorizationUrl.searchParams.get("redirect_uri"), "https://bytezone.example/api/auth/google/callback");
    googleIdentity = { ...profile, nonce: authorizationUrl.searchParams.get("nonce") };
    return authorizationUrl.searchParams.get("state");
  }

  async function completeGoogleSignIn(profile, overrideNonce) {
    const state = await startGoogleSignIn(profile);
    if (overrideNonce !== undefined) googleIdentity.nonce = overrideNonce;
    const response = await call(`/api/auth/google/callback?code=mock-google-code&state=${encodeURIComponent(state)}`, { redirect: "manual" });
    if (response.response.status === 302) csrfToken = cookies.get("bzcsrf");
    return response;
  }

  await startGoogleSignIn({});
  const rejectedState = await call("/api/auth/google/callback?code=mock-google-code&state=wrong", { redirect: "manual" });
  assert.equal(rejectedState.response.status, 400);

  const unverifiedGoogleLogin = await completeGoogleSignIn({
    sub: "google-unverified-subject",
    email: "customer@example.test",
    email_verified: false,
    name: "Test Customer",
  });
  assert.equal(unverifiedGoogleLogin.response.status, 401);

  const mismatchedNonceLogin = await completeGoogleSignIn({
    sub: "google-nonce-mismatch-subject",
    email: "customer@example.test",
    email_verified: true,
    name: "Test Customer",
  }, "incorrect-nonce");
  assert.equal(mismatchedNonceLogin.response.status, 401);

  const linkedGoogleLogin = await completeGoogleSignIn({
    sub: "google-customer-subject",
    email: "customer@example.test",
    email_verified: true,
    name: "Test Customer",
  });
  assert.equal(linkedGoogleLogin.response.status, 302);
  assert.equal(linkedGoogleLogin.response.headers.get("location"), "https://bytezone.example/ops");
  assert.equal((await call("/api/me")).body.user.id, customerId);
  assert.ok(db.prepare("SELECT google_sub_digest FROM users WHERE id = ?").get(customerId).google_sub_digest);

  const storedUser = db.prepare("SELECT encrypted_profile FROM users WHERE id = ?").get(customerId);
  assert.equal(storedUser.encrypted_profile.includes("customer@example.test"), false);
  assert.equal(decryptJson(storedUser.encrypted_profile).email, "customer@example.test");
  const inquiry = await call("/api/pos-inquiries", {
    method: "POST",
    body: { contact: "customer@example.test / 0999000000", message: "Please call about POS." },
  });
  assert.equal(inquiry.response.status, 201);

  const devices = await call("/api/devices");
  assert.equal(devices.response.status, 200);
  assert.deepEqual(devices.body.devices.map((device) => device.rate_mwk).sort((a, b) => a - b), [4000, 5999, 6700, 15000]);
  assert.equal((await call("/api/inventory")).response.status, 403);
  assert.deepEqual((await call("/api/biometrics/status")).body, { enrolled: false, scannerAvailable: false });
  assert.equal((await call("/api/biometrics/enroll", {
    method: "POST",
    body: { password: customerPassword },
  })).response.status, 503);

  const expectedReturnAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const rental = await call("/api/rentals", {
    method: "POST",
    body: { deviceId: "laptop-default", expectedReturnAt, depositMwk: 1000, password: customerPassword },
  });
  assert.equal(rental.response.status, 201);
  const customerRentals = await call("/api/rentals");
  assert.equal(customerRentals.body.rentals[0].status, "active");

  const proof = new FormData();
  proof.set("url", "https://example.test/private-page");
  proof.set("ownershipProof", "I am the person depicted and am requesting removal.");
  proof.set("proof", new Blob(["ownership proof"], { type: "text/plain" }), "proof.txt");
  const ticket = await call("/api/tickets", { method: "POST", form: proof });
  assert.equal(ticket.response.status, 201);
  assert.equal((await call("/api/tickets/mine")).body.tickets.length, 1);
  assert.equal((await call("/api/tickets")).response.status, 403);
  const savedTicket = db.prepare("SELECT encrypted_details FROM takedown_tickets WHERE id = ?").get(ticket.body.ticket.id);
  assert.equal(savedTicket.encrypted_details.includes("example.test"), false);
  const ticketDetails = decryptJson(savedTicket.encrypted_details);
  const encryptedFile = fs.readFileSync(path.join(temporaryDirectory, "vault", `${ticketDetails.proofFileId}.vault`));
  assert.equal(encryptedFile.includes(Buffer.from("ownership proof")), false);

  const adminPassword = "admin-password-12";
  const admin = await createUser({ email: "admin@example.test", password: adminPassword, name: "Test Admin", role: "admin" });
  const adminLogin = await call("/api/auth/login", {
    method: "POST",
    body: { email: admin.profile.email, password: adminPassword },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(adminLogin.response.status, 200);
  csrfToken = adminLogin.body.csrfToken;
  assert.equal((await call("/api/customers")).body.customers[0].email, "customer@example.test");
  const customerForEdit = (await call("/api/customers")).body.customers.find((item) => item.email === "customer@example.test");
  const updatedCustomer = await call(`/api/customers/${customerForEdit.id}`, { method: "PATCH", body: { phone: "0999000001" } });
  assert.equal(updatedCustomer.body.customer.phone, "0999000001");

  const inquiries = await call("/api/pos-inquiries");
  assert.equal(inquiries.body.inquiries[0].contact, "customer@example.test / 0999000000");
  const pricing = await call("/api/devices/laptop-default", { method: "PATCH", body: { rateMwk: 7000 } });
  assert.equal(pricing.response.status, 200);
  assert.equal(pricing.body.device.rate_mwk, 7000);
  await call("/api/devices/laptop-default", { method: "PATCH", body: { rateMwk: 6700 } });

  const adminTickets = await call("/api/tickets");
  assert.equal(adminTickets.body.tickets[0].url, "https://example.test/private-page");
  assert.equal(adminTickets.body.tickets[0].customer.email, "customer@example.test");
  const approvedTicket = await call(`/api/tickets/${ticket.body.ticket.id}`, { method: "PATCH", body: { status: "Approved" } });
  assert.equal(approvedTicket.body.ticket.status, "Approved");
  const rejectedTicket = await call(`/api/tickets/${ticket.body.ticket.id}`, { method: "PATCH", body: { status: "Rejected" } });
  assert.equal(rejectedTicket.body.ticket.status, "Rejected");
  const updatedTicket = await call(`/api/tickets/${ticket.body.ticket.id}`, { method: "PATCH", body: { status: "In Review" } });
  assert.equal(updatedTicket.body.ticket.status, "In Review");

  const returned = await call(`/api/rentals/${rental.body.rental.id}/return`, {
    method: "POST",
    body: { password: adminPassword, useBiometric: true, depositDisposition: "applied" },
  });
  assert.equal(returned.response.status, 200);
  assert.equal(returned.body.totalMwk, 6700);
  assert.equal(returned.body.paidMwk, 1000);
  assert.equal(returned.body.balanceMwk, 5700);

  const secondRental = await call("/api/rentals", {
    method: "POST",
    body: {
      customerEmail: "customer@example.test",
      deviceId: "laptop-default",
      expectedReturnAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      depositMwk: 10000,
      password: adminPassword,
    },
  });
  assert.equal(secondRental.response.status, 201);
  const secondReturn = await call(`/api/rentals/${secondRental.body.rental.id}/return`, {
    method: "POST",
    body: { password: adminPassword, depositDisposition: "applied" },
  });
  assert.equal(secondReturn.body.depositRefundMwk, 3300);
  assert.equal(secondReturn.body.balanceMwk, 0);

  const product = await call("/api/inventory", {
    method: "POST",
    body: { name: "Test drink", barcode: "123456789", priceMwk: 1500, quantity: 3 },
  });
  assert.equal(product.response.status, 201);
  const sale = await call("/api/sales", {
    method: "POST",
    body: { items: [{ id: product.body.item.id, quantity: 2 }], paymentMethod: "cash", password: adminPassword },
  });
  assert.equal(sale.response.status, 201);
  assert.equal(sale.body.receipt.totalMwk, 3000);
  const report = await call("/api/sales/report");
  assert.equal(report.response.status, 200);
  assert.equal(report.body.totalMwk, 3000);
  const salesHistory = await call("/api/sales");
  assert.equal(salesHistory.body.sales.length, 1);
  assert.equal(salesHistory.body.sales[0].staffName, "Test Admin");
  const dashboardStats = await call("/api/admin/dashboard");
  assert.equal(dashboardStats.body.activeRentals, 0);
  assert.equal((await call("/api/rentals")).body.rentals.length, 2);
  assert.equal(dashboardStats.body.saleCount, 1);
  assert.equal(dashboardStats.body.salesTotalMwk, 3000);
  const businessReport = await call(`/api/admin/analytics?from=${today}&to=${today}`);
  assert.equal(businessReport.body.business.posSales.count, 1);
  assert.equal(businessReport.body.business.posSales.revenueMwk, 3000);
  assert.equal(businessReport.body.business.posSales.averageSaleMwk, 3000);
  assert.equal(businessReport.body.business.posSales.productsSold, 2);
  assert.equal(businessReport.body.business.rentalPayments.revenueMwk, 7700);
  assert.equal(businessReport.body.business.combinedCollectedMwk, 10700);
  assert.equal(businessReport.body.business.customerRegistrations, 1);
  assert.equal(businessReport.body.business.daily[0].customerRegistrations, 1);
  assert.equal(businessReport.body.business.daily[0].posSalesCount, 1);
  assert.equal(businessReport.body.business.repeatRentalCustomers, 1);
  assert.equal(businessReport.body.activity.some((item) => item.title === "POS sales recorded"), true);
  assert.equal(JSON.stringify(businessReport.body).includes("customer@example.test"), false);
  await migrate();
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sales").get().count, 1);

  for (let index = 0; index < 53; index += 1) {
    const duplicate = await call("/api/analytics/events", {
      method: "POST",
      body: { events: [trackedEvents[0]] },
      requestOrigin: "https://bytezone.example",
    });
    assert.equal(duplicate.response.status, 202);
    assert.equal(duplicate.body.accepted, 0);
  }
  const rateLimitedEvents = await call("/api/analytics/events", {
    method: "POST",
    body: { events: [trackedEvents[0]] },
    requestOrigin: "https://bytezone.example",
  });
  assert.equal(rateLimitedEvents.response.status, 429);
  const futureRetentionCheck = new Date(Date.now() + (retentionDays + 1) * 24 * 60 * 60 * 1000);
  assert.equal(cleanupExpiredAnalytics(futureRetentionCheck), 5);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM website_analytics_events").get().count, 0);
  assert.ok(db.prepare("SELECT value FROM website_analytics_metadata WHERE key = 'collection_started_at'").get());
  const inventory = await call("/api/inventory");
  assert.equal(inventory.body.items[0].quantity, 1);

  const newGoogleLogin = await completeGoogleSignIn({
    sub: "google-new-customer-subject",
    email: "google-only@example.test",
    email_verified: true,
    name: "Google Customer",
  });
  assert.equal(newGoogleLogin.response.status, 302);
  const googleCustomer = (await call("/api/me")).body.user;
  assert.equal(googleCustomer.role, "customer");
  assert.equal(googleCustomer.profile.email, "google-only@example.test");
  assert.equal((await call("/api/rentals")).body.rentals.length, 0);
  assert.equal((await call("/api/tickets/mine")).body.tickets.length, 0);
  assert.equal((await call("/api/tickets")).response.status, 403);
  assert.equal((await call("/api/customers")).response.status, 403);
  assert.equal((await call("/api/sales")).response.status, 403);
});
