(() => {
  "use strict";

  const loginGate = document.getElementById("loginGate");
  const dashboard = document.getElementById("dashboard");
  const loginForm = document.getElementById("loginForm");
  const emailInput = document.getElementById("adminEmail");
  const passwordInput = document.getElementById("adminPassword");
  const loginError = document.getElementById("loginError");
  const charts = {};
  const apiBaseUrl = window.location.port === "5500"
    ? window.location.protocol + "//" + window.location.hostname + ":3000"
    : "";
  const sectionHeadings = {
    overview: ["Business Overview", "Recorded performance and operational analytics from ByteZoneConnect."],
    traffic: ["Website Traffic", "Page views, visitors, sources, pages, devices and audience planning mix."],
    sales: ["Sales and Revenue", "Revenue overview for POS sales and rental payments."],
    products: ["Products", "Product units and revenue performance."],
    customers: ["Customer Growth", "Customer registrations and repeat rental-customer counts."],
    activity: ["Recent Activity", "Latest business activity."],
    social: ["Social App Revenue", "Social revenue is unavailable until a verified source is connected."],
    settings: ["Themes and Settings", "Personalize the dashboard and manage local planning targets."],
  };
  const palette = ["#0a1633", "#4169a1", "#e8b84b", "#21a366", "#a9b5c5"];
  const refreshIntervalMs = 15000;
  let report = null;
  let dashboardSummary = null;
  let csrfToken = "";
  let mode = "real";
  let modeSelectionVersion = 0;
  let hasAdminSession = false;
  let adminDisplayName = "Administrator";
  let selectedDays = "30";
  let activeSection = "overview";
  let revenueInterval = "daily";
  let refreshTimer = null;
  let demoRefreshTimer = null;
  let demoLiveTimer = null;
  let demoMoneyTimer = null;
  let demoMidnightTimer = null;
  let demoMoneyAmount = 3312764;
  let demoMoneyDate = "";
  let demoMoneyIncrementIndex = 0;
  let countryRotationIndex = 0;
  let countryRotationTimer = null;
  let refreshInProgress = false;
  let lastSnapshot = "";
  let settings = window.ByteZoneAnalyticsHelpers.defaultSettings();
  let toastTimer;

  function money(amount) {
    if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) return "Unavailable";
    return "MWK " + Number(amount || 0).toLocaleString("en-US");
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[character]);
  }

  async function request(path, options = {}) {
    const headers = new Headers(options.headers || {});
    const method = (options.method || "GET").toUpperCase();
    if (options.body) headers.set("Content-Type", "application/json");
    if (!["GET", "HEAD"].includes(method)) headers.set("X-CSRF-Token", csrfToken);
    const response = await fetch(apiBaseUrl + path, {
      credentials: "include",
      ...options,
      headers,
    });
    if (response.status === 204) return null;
    if (!response.headers.get("content-type")?.includes("application/json")) {
      throw new Error("The analytics service returned an invalid response. Confirm the ByteZone server is running.");
    }
    const body = await response.json();
    if (!response.ok) {
      const error = new Error(body.error || "The analytics request failed.");
      error.status = response.status;
      throw error;
    }
    return body;
  }

  async function initializeCsrf() {
    const response = await fetch(apiBaseUrl + "/api/csrf", { credentials: "include" });
    if (!response.ok) throw new Error("Unable to reach the ByteZone server.");
    const body = await response.json();
    if (!body.csrfToken) throw new Error("The server did not provide request verification.");
    csrfToken = body.csrfToken;
  }

  function rangeQuery() {
    const to = new Date().toISOString().slice(0, 10);
    const from = new Date(`${to}T00:00:00.000Z`);
    from.setUTCDate(from.getUTCDate() - Number(selectedDays) + 1);
    return `from=${from.toISOString().slice(0, 10)}&to=${to}`;
  }

  async function fetchReport() {
    const requestVersion = modeSelectionVersion;
    const [analytics, summary] = await Promise.all([
      request(`/api/admin/analytics?${rangeQuery()}`),
      request("/api/admin/dashboard"),
    ]);
    if (requestVersion !== modeSelectionVersion) return null;
    report = analytics;
    dashboardSummary = summary;
    lastSnapshot = JSON.stringify([report, dashboardSummary]);
    document.getElementById("lastUpdated").textContent = new Date().toLocaleString();
    setLiveStatus(`Updated · refreshes every ${refreshIntervalMs / 1000} seconds`, false);
    return report;
  }

  function localDayKey(date = new Date()) {
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
  }

  function demoRandomInteger(minimum, maximum) {
    return Math.floor(Math.random() * (maximum - minimum + 1)) + minimum;
  }

  function createDemoSummary(demoReport) {
    return {
      activeRentals: demoRandomInteger(20, 900),
      openTickets: demoRandomInteger(1, 100),
      saleCount: demoReport.business.posSales.count,
      salesTotalMwk: demoReport.business.posSales.revenueMwk,
      customers: demoReport.business.customerRegistrations,
    };
  }

  function updateModeControls() {
    const modeToggle = document.getElementById("analyticsModeToggle");
    modeToggle.setAttribute("aria-label", mode === "demo" ? "Switch to real analytics" : "Switch to demo analytics");
    modeToggle.setAttribute("aria-pressed", String(mode === "demo"));
    document.getElementById("demoAnalyticsFooter").hidden = mode !== "demo";
    document.getElementById("adminName").textContent =
      mode === "demo" && !hasAdminSession ? "Demo preview" : adminDisplayName;
    document.getElementById("logoutButton").hidden = !hasAdminSession;
    document.querySelectorAll(".nav-item[data-action='logout']").forEach((button) => {
      button.hidden = !hasAdminSession;
    });
  }

  function stopDemoTimers() {
    window.clearInterval(demoRefreshTimer);
    window.clearTimeout(demoLiveTimer);
    window.clearInterval(demoMoneyTimer);
    window.clearTimeout(demoMidnightTimer);
    demoRefreshTimer = null;
    demoLiveTimer = null;
    demoMoneyTimer = null;
    demoMidnightTimer = null;
  }

  function refreshDemoReport() {
    if (mode !== "demo") return;
    const today = localDayKey();
    if (demoMoneyDate !== today) {
      demoMoneyDate = today;
      demoMoneyAmount = 3312764;
      demoMoneyIncrementIndex = 0;
    }
    report = window.ByteZoneAnalyticsHelpers.createDemoReport(Number(selectedDays));
    report.business.todaysMoneyCollectedMwk = demoMoneyAmount;
    dashboardSummary = createDemoSummary(report);
    lastSnapshot = JSON.stringify([report, dashboardSummary]);
    document.getElementById("lastUpdated").textContent = new Date().toLocaleString();
    setLiveStatus("Presentation values · refreshes every 5 minutes", false);
    renderDashboard();
  }

  function advanceDemoMoney() {
    if (mode !== "demo" || !report) return;
    const today = localDayKey();
    if (demoMoneyDate !== today) {
      demoMoneyDate = today;
      demoMoneyAmount = 3312764;
      demoMoneyIncrementIndex = 0;
    } else {
      const increments = [0.05, 0.02, 0.02, 0.12, 0.07];
      demoMoneyAmount = Math.min(
        999999999,
        Math.round(demoMoneyAmount * (1 + increments[demoMoneyIncrementIndex % increments.length]))
      );
      demoMoneyIncrementIndex += 1;
    }
    report.business.todaysMoneyCollectedMwk = demoMoneyAmount;
    document.querySelectorAll("[data-today-money-value]").forEach((element) => {
      element.textContent = money(demoMoneyAmount);
    });
  }

  function scheduleDemoMidnightReset() {
    window.clearTimeout(demoMidnightTimer);
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    demoMidnightTimer = window.setTimeout(() => {
      demoMoneyDate = localDayKey();
      demoMoneyAmount = 3312764;
      demoMoneyIncrementIndex = 0;
      if (report) {
        report.business.todaysMoneyCollectedMwk = demoMoneyAmount;
        document.querySelectorAll("[data-today-money-value]").forEach((element) => {
          element.textContent = money(demoMoneyAmount);
        });
      }
      scheduleDemoMidnightReset();
    }, midnight.getTime() - now.getTime());
  }

  function scheduleDemoLiveMetrics() {
    window.clearTimeout(demoLiveTimer);
    demoLiveTimer = window.setTimeout(() => {
      if (mode !== "demo" || !report) return;
      report.traffic.liveVisitors = [0, 6].includes(new Date().getDay())
        ? 20000
        : demoRandomInteger(1000, 20000);
      report.traffic.uniqueVisitors = demoRandomInteger(3, 15);
      report.traffic.pageViews = demoRandomInteger(report.traffic.uniqueVisitors, 7000);
      const liveValue = document.getElementById("liveVisitorCardValue");
      if (liveValue) liveValue.textContent = report.traffic.liveVisitors.toLocaleString("en-US");
      document.querySelectorAll("[data-demo-traffic='uniqueVisitors']").forEach((element) => {
        element.textContent = report.traffic.uniqueVisitors.toLocaleString("en-US");
      });
      document.querySelectorAll("[data-demo-traffic='pageViews']").forEach((element) => {
        element.textContent = report.traffic.pageViews.toLocaleString("en-US");
      });
      scheduleDemoLiveMetrics();
    }, demoRandomInteger(5000, 10000));
  }

  function startDemoTimers() {
    stopDemoTimers();
    demoRefreshTimer = window.setInterval(refreshDemoReport, 5 * 60 * 1000);
    demoMoneyTimer = window.setInterval(advanceDemoMoney, 5000);
    scheduleDemoMidnightReset();
    scheduleDemoLiveMetrics();
  }

  async function setAnalyticsMode(nextMode) {
    modeSelectionVersion += 1;
    if (nextMode === "demo") {
      mode = "demo";
      stopRefresh();
      dashboard.hidden = false;
      loginGate.hidden = true;
      updateModeControls();
      refreshDemoReport();
      startCountryMixRotation();
      startDemoTimers();
      return;
    }
    if (!hasAdminSession) {
      mode = "real";
      updateModeControls();
      showLogin("Sign in with an administrator account to load real analytics.");
      return;
    }
    stopDemoTimers();
    mode = "real";
    const requestVersion = modeSelectionVersion;
    updateModeControls();
    loginGate.hidden = true;
    dashboard.hidden = false;
    renderLoadingState();
    try {
      await fetchReport();
      if (requestVersion !== modeSelectionVersion || mode !== "real") return;
      renderDashboard();
      startCountryMixRotation();
      startRefresh();
    } catch (error) {
      if (requestVersion !== modeSelectionVersion || mode !== "real") return;
      setLiveStatus(error.message, true);
      if (error.status === 401) showLogin("Your session expired. Sign in again.");
      else showToast("Real analytics could not be refreshed: " + error.message);
    }
  }

  function countLabel(value, status) {
    return window.ByteZoneAnalyticsHelpers.formatTrafficCount(value, status);
  }

  function periodGrowth(values, field) {
    if (values.length < 14) return null;
    const previous = values.slice(-14, -7).reduce((sum, item) => sum + Number(item[field] || 0), 0);
    const current = values.slice(-7).reduce((sum, item) => sum + Number(item[field] || 0), 0);
    if (previous <= 0) return null;
    return Math.round(((current - previous) / previous) * 100);
  }

  function getTrafficMessage(status) {
    if (status === "not_collected") {
      return "No opted-in website visits yet. Traffic figures update when visitors allow anonymous analytics.";
    }
    return window.ByteZoneAnalyticsHelpers.trafficStatusMessage(status);
  }

  function renderDashboard() {
    if (!report) return;
    document.getElementById("dashboardGrid").setAttribute("aria-busy", "false");
    const traffic = report.traffic;
    const business = report.business;
    const trafficNotice = getTrafficMessage(traffic.status);
    const rangeCount = (value) => countLabel(value, traffic.status);
    const actualToday = business.daily.find((item) => item.date === report.range.to);
    const actualMoneyToday = mode === "demo"
      ? business.todaysMoneyCollectedMwk
      : actualToday ? actualToday.posSalesMwk + actualToday.rentalPaymentsMwk : null;
    const totalRevenueMwk = business.posSales.revenueMwk + business.rentalPayments.revenueMwk;
    const planningTargets = window.ByteZoneAnalyticsHelpers.derivedTrafficTargets(settings.targets);
    const devicePlanningText = window.ByteZoneAnalyticsHelpers.devicePlanningTargets()
      .map((item) => item.name + " " + item.share + "%").join(" · ");
    const visitorGrowth = traffic.status === "collected" ? periodGrowth(traffic.daily, "uniqueVisitors") : null;
    const salesGrowth = periodGrowth(business.daily, "posSalesCount");
    const revenueDaily = business.daily.map((item) => ({
      revenueMwk: item.posSalesMwk + item.rentalPaymentsMwk,
    }));
    const revenueGrowth = periodGrowth(revenueDaily, "revenueMwk");
    const customerGrowth = periodGrowth(business.daily, "customerRegistrations");
    const kpis = [
      ["Website Visitors", rangeCount(traffic.uniqueVisitors), mode === "demo" ? "Presentation-only unique visitors" : "Recorded unique visitors", "traffic", "visitors", visitorGrowth],
      ["Total Sales", business.posSales.count.toLocaleString("en-US"), mode === "demo" ? "Presentation-only transactions" : "Recorded POS transactions", "sales", "cart", salesGrowth],
      ["Total Revenue", money(totalRevenueMwk), mode === "demo" ? "POS + rental presentation values" : "POS sales + confirmed rental payments", "sales", "revenue", revenueGrowth],
      ["Customers", business.customerRegistrations.toLocaleString("en-US"), mode === "demo" ? "Presentation-only customer accounts" : "Customer accounts · selected period", "customers", "customers", customerGrowth],
    ].map(([label, value, detail, section, iconName, growth]) => {
      const iconPaths = {
        visitors: '<circle cx="9" cy="8" r="3"/><path d="M3.5 20v-1.5a5.5 5.5 0 0 1 11 0V20zM16 5.5a3 3 0 0 1 0 5.8M17 14a5 5 0 0 1 3.5 4.8V20h-3"/>',
        cart: '<path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.4a2 2 0 0 0 1.9-1.5L21 8H6"/><circle cx="10" cy="20" r="1"/><circle cx="18" cy="20" r="1"/>',
        revenue: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5c-.7-.7-1.8-1-3.1-1-1.7 0-2.9.8-2.9 2s1 1.8 2.8 2.2 2.9 1 2.9 2.2-1.2 2.1-3.1 2.1c-1.3 0-2.5-.4-3.3-1.2M12 5.5v13"/>',
        customers: '<circle cx="9" cy="8" r="3"/><path d="M3.5 20v-1.5a5.5 5.5 0 0 1 11 0V20z"/><path d="M16 5.5a3 3 0 0 1 0 5.8M17 14a5 5 0 0 1 3.5 4.8V20h-3"/>',
      };
      const growthMarkup = growth === null
        ? '<span class="trend-caption">' + escapeHtml(detail) + ' · comparison unavailable</span>'
        : '<span class="trend-badge' + (growth < 0 ? " negative" : "") + '">' +
          (growth > 0 ? "+" : "") + growth + '%</span><span class="trend-caption">vs previous 7 days</span>';
      const trafficMetric = label === "Website Visitors" ? ' data-demo-traffic="uniqueVisitors"' : "";
      return '<article class="card kpi-card analytics-card-clickable searchable" data-sections="overview,' + section + '" data-search="' + label.toLowerCase() + '" tabindex="0" role="button" aria-label="Open ' + escapeHtml(label) + ' full view">' +
        '<div class="kpi-top"><span class="kpi-label">' + label + '</span><span class="kpi-icon" aria-hidden="true"><svg viewBox="0 0 24 24">' + iconPaths[iconName] + '</svg></span></div>' +
        '<div class="kpi-value analytics-kpi"' + trafficMetric + '>' + escapeHtml(value) + '</div><div class="kpi-bottom">' + growthMarkup + '</div></article>';
    }).join("");

    const trafficChart = ["not_collected", "expired"].includes(traffic.status)
      ? '<p class="analytics-empty" role="status">' + escapeHtml(trafficNotice || "No page views were recorded in this period.") + "</p>"
      : '<div class="chart-area"><canvas id="trafficTrend" aria-label="Daily page views and unique visitors"></canvas></div>';
    const sourceChart = traffic.sources.length
      ? '<div class="chart-area donut-area"><canvas id="trafficSources" aria-label="Traffic sources"></canvas></div>'
      : '<p class="analytics-empty" role="status">No traffic-source breakdown is available for this period yet.</p>';
    const deviceChart = traffic.devices.length
      ? '<div class="chart-area donut-area"><canvas id="trafficDevices" aria-label="Visitor devices"></canvas></div>'
      : '<p class="analytics-empty" role="status">No visitor-device breakdown is available for this period yet.</p>';
    const pageRows = traffic.pages.map((item) =>
      "<tr><td>" + escapeHtml(item.path) + "</td><td>" + item.pageViews.toLocaleString("en-US") + "</td><td>" + item.uniqueVisitors.toLocaleString("en-US") + "</td></tr>"
    ).join("") || '<tr><td colspan="3">' + escapeHtml(trafficNotice || "No popular pages recorded in this period.") + "</td></tr>";
    const marketInquiries = traffic.marketInquiries || { count: 0, items: [] };
    const marketInquiryRows = marketInquiries.items.map((item) =>
      "<tr><td>" + escapeHtml(item.productName) + "</td><td>" + money(item.listedPriceMwk) + "</td><td>" + item.inquiryClicks.toLocaleString("en-US") + "</td></tr>"
    ).join("") || '<tr><td colspan="3">No marketplace WhatsApp inquiries recorded in this period.</td></tr>';
    const productRows = business.posSales.products.map((item) =>
      "<tr><td>" + escapeHtml(item.name) + "</td><td>" + item.unitsSold.toLocaleString("en-US") + "</td>" +
      (mode === "demo" ? "<td>" + money(item.unitPriceMwk) + "</td>" : "") +
      "<td>" + money(item.revenueMwk) + "</td></tr>"
    ).join("") || '<tr><td colspan="' + (mode === "demo" ? "4" : "3") + '">No product sales recorded in this period.</td></tr>';
    const topProductRows = business.posSales.products.slice(0, 5).map((item, index) => {
      const percent = business.posSales.productsSold
        ? Math.round((item.unitsSold / business.posSales.productsSold) * 100)
        : 0;
      const color = ["", "green", "gold", "purple", "orange"][index % 5];
      return '<div class="progress-row"><div class="progress-label"><span>' + escapeHtml(item.name) + '</span><strong>' +
        percent + '%</strong></div><div class="progress-track"><div class="progress-fill ' + color + '" style="width:' + percent + '%"></div></div></div>';
    }).join("") || '<p class="analytics-empty">No product sales recorded in this period.</p>';
    const activityRows = report.activity.map((item) =>
      '<div class="feed-row"><span class="feed-icon" aria-hidden="true">•</span><span class="feed-copy"><strong>' + escapeHtml(item.title) +
      "</strong><span>" + escapeHtml(item.detail) + '</span></span><span class="feed-time">' + escapeHtml(item.date) + "</span></div>"
    ).join("") || '<p class="analytics-empty">No business activity recorded in this period.</p>';
    const audienceMix = mode === "demo"
      ? '<div class="country-target-list" data-country-mix="dashboard"></div>'
      : '<p class="analytics-empty" role="status">Unavailable · no trusted country data source is connected.</p>';
    const socialRevenueRows = mode === "demo"
      ? business.socialAppRevenue.map((item) =>
        "<tr><td>" + escapeHtml(item.app) + "</td><td>" + money(item.revenueMwk) + "</td></tr>"
      ).join("") + "<tr><td>Microsoft</td><td>$" + business.microsoftRevenueUsd.toLocaleString("en-US") + "</td></tr>"
      : "";
    const businessChart = '<div class="chart-tabs" role="group" aria-label="Revenue trend interval">' +
      ["daily", "weekly", "monthly"].map((interval) =>
        '<button class="chart-tab' + (interval === revenueInterval ? " active" : "") + '" type="button" data-revenue-interval="' + interval + '" aria-pressed="' + (interval === revenueInterval) + '">' + interval[0].toUpperCase() + interval.slice(1) + "</button>"
      ).join("") + '</div><div class="chart-area"><canvas id="revenueTrend" aria-label="Daily recorded POS sales and rental payments"></canvas></div>';
    const revenueMixChart = business.posSales.revenueMwk || business.rentalPayments.revenueMwk
      ? '<div class="chart-area donut-area"><canvas id="revenueMix" aria-label="Recorded revenue by source"></canvas></div>'
      : '<p class="analytics-empty">No recorded revenue in this period yet.</p>';
    const repeatRentals = business.repeatRentalCustomers.toLocaleString("en-US");

    document.getElementById("dashboardGrid").innerHTML =
      '<div class="kpi-grid">' + kpis + "</div>" +
      '<article class="card chart-card large searchable" data-sections="overview,traffic" data-search="website traffic visitors page views daily trend"><div class="card-heading"><div><h2>Website Traffic</h2><p>Daily page views and unique visitors</p></div></div>' + trafficChart + "</article>" +
      '<article class="card metric-card small analytics-card-clickable searchable" data-live-metric="liveVisitors" data-sections="overview,traffic" data-search="live visitors active" tabindex="0" role="button" aria-label="Open Live Visitors full view"><h2>Live Visitors</h2><p class="subheading">Unique visitors active on the current display</p><div class="stat-primary"><strong id="liveVisitorCardValue">' + countLabel(traffic.liveVisitors, traffic.liveVisitorsStatus) + "</strong></div>" +
        (mode === "demo" ? '<div class="stat-pair"><div class="stat-tile"><strong data-demo-traffic="pageViews">' + traffic.pageViews.toLocaleString("en-US") + '</strong><span>Page views</span></div><div class="stat-tile"><strong data-demo-traffic="uniqueVisitors">' + traffic.uniqueVisitors.toLocaleString("en-US") + '</strong><span>Unique visitors</span></div></div>' : "") + "</article>" +
      '<article class="card chart-card half searchable" data-sections="overview,traffic" data-search="traffic sources referral search social direct"><div class="card-heading"><div><h2>Traffic Sources</h2><p>Visitor source mix</p></div></div>' + sourceChart + "</article>" +
      '<article class="card metric-card half searchable" data-sections="overview,traffic" data-search="popular pages page views"><h2>Popular Pages</h2><p class="subheading">Page views and unique visitors</p><div class="table-wrap"><table><thead><tr><th>Page</th><th>Views</th><th>Visitors</th></tr></thead><tbody>' + pageRows + "</tbody></table></div></article>" +
      '<article class="card chart-card half searchable" data-sections="overview,traffic" data-search="visitor devices mobile tablet desktop"><div class="card-heading"><div><h2>Visitor Devices</h2><p>Device category mix</p></div></div>' + deviceChart + '<p class="planning-note">Device planning mix · ' + escapeHtml(devicePlanningText) + '</p></article>' +
      '<article class="card metric-card half searchable" data-sections="overview,traffic" data-search="audience country"><h2>' + (mode === "demo" ? "Audience Planning Mix" : "Audience by Country") + '</h2><p class="subheading">' + (mode === "demo" ? "Presentation-only country shares · 70% core audience" : "Observed audience geography") + '</p>' + audienceMix + "</article>" +
      '<article class="card metric-card wide searchable" data-sections="overview,traffic,products" data-search="marketplace WhatsApp buy inquiry clicks listed price not completed sale"><h2>Marketplace WhatsApp inquiries</h2><p class="subheading">' + marketInquiries.count.toLocaleString("en-US") + (mode === "demo" ? ' presentation Buy-button clicks' : ' Buy-button clicks') + ' · inquiries only, not completed purchases or sales.</p><div class="table-wrap"><table><thead><tr><th>Product</th><th>Listed price</th><th>WhatsApp inquiries</th></tr></thead><tbody>' + marketInquiryRows + "</tbody></table></div></article>" +
      '<article class="card chart-card large searchable" data-sections="overview,sales"><div class="card-heading"><div><h2>Revenue Trend</h2><p>' + (mode === "demo" ? "Demo presentation values" : "Recorded POS sales and confirmed rental payments") + ' · MWK</p></div></div>' + businessChart + "</article>" +
      '<article class="card chart-card half searchable" data-sections="overview,sales" data-search="revenue mix POS sales rental payments"><div class="card-heading"><div><h2>Revenue by Source</h2><p>POS and rental mix</p></div></div>' + revenueMixChart + "</article>" +
      '<article class="card metric-card half searchable" data-sections="overview,products,sales" data-search="products units sold top product mix"><div class="card-heading"><div><h2>Top Products</h2><p>' + (mode === "demo" ? "Share of presentation units sold" : "Share of recorded units sold") + '</p></div></div>' + topProductRows + "</article>" +
      '<article class="card metric-card small searchable" data-sections="overview,sales" data-search="business revenue average sale rental payment"><h2>Business Totals</h2><p class="subheading">Revenue and payment summary</p>' +
        '<div class="stat-pair"><div class="stat-tile"><strong>' + money(business.posSales.revenueMwk) + '</strong><span>POS sales · ' + business.posSales.count.toLocaleString("en-US") + " records</span></div>" +
        '<div class="stat-tile"><strong>' + money(business.rentalPayments.revenueMwk) + '</strong><span>Rental payments · ' + business.rentalPayments.count.toLocaleString("en-US") + " confirmed</span></div></div>" +
        '<div class="stat-primary"><strong>' + money(Math.round(business.posSales.averageSaleMwk)) + '</strong><span>Average POS sale</span></div>' +
        '<div class="status-caption">Combined money collected: ' + money(business.combinedCollectedMwk) + ".</div>" +
        (mode === "demo" ? '<div class="stat-pair"><div class="stat-tile"><strong data-today-money-value>' + money(actualMoneyToday) + '</strong><span>Today&#39;s money collected</span></div><div class="stat-tile"><strong>$' + business.microsoftRevenueUsd.toLocaleString("en-US") + '</strong><span>Microsoft revenue · USD</span></div></div>' : "") +
        "</article>" +
      '<article class="card metric-card wide searchable" data-sections="overview,products,sales" data-search="best selling products units sold revenue"><h2>Products</h2><p class="subheading">' + business.posSales.productsSold.toLocaleString("en-US") + " units sold</p><div class=\"table-wrap\"><table><thead><tr><th>Product</th><th>Units Sold</th>" + (mode === "demo" ? "<th>Unit Price</th>" : "") + "<th>" + (mode === "demo" ? "Total Revenue" : "Recorded Revenue") + "</th></tr></thead><tbody>" + productRows + "</tbody></table></div></article>" +
      '<article class="card metric-card searchable" data-sections="overview,customers" data-search="customer registrations repeat rental customers"><h2>Customer Growth</h2><p class="subheading">Customer accounts and repeat rentals</p><div class="stat-primary"><strong>' + business.customerRegistrations.toLocaleString("en-US") + "</strong><span>registrations</span></div>" +
        '<div class="stat-tile"><strong>' + repeatRentals + "</strong><span>Repeat rental customers</span></div></article>" +
      '<article class="card chart-card half searchable" data-sections="overview,customers" data-search="daily customer registration growth trend"><div class="card-heading"><div><h2>Customer Registrations</h2><p>New customer accounts by day</p></div></div><div class="chart-area"><canvas id="customerTrend" aria-label="Daily customer registrations"></canvas></div></article>' +
      '<article class="card metric-card wide searchable" data-sections="overview,social" data-search="social app revenue Facebook Instagram WhatsApp TikTok X Twitter YouTube"><h2>Social App Revenue</h2><p class="subheading">' + (mode === "demo" ? "Presentation values · MWK per social app; Microsoft shown in USD" : "Reported values from connected social commerce sources") + '</p>' +
        (mode === "demo" ? '<div class="table-wrap"><table><thead><tr><th>Platform</th><th>Revenue</th></tr></thead><tbody>' + socialRevenueRows + "</tbody></table></div>" : '<p class="analytics-empty" role="status">Unavailable · no verified social revenue integration is connected.</p>') + "</article>" +
      '<article class="card metric-card full searchable" data-sections="overview" data-search="quick statistics active rentals open requests customer accounts"><h2>Quick Statistics</h2><p class="subheading">' + (mode === "demo" ? "Presentation values" : "Current values from the ByteZone operations database") + '</p><div class="stat-pair">' +
        '<div class="stat-tile"><strong>' + (dashboardSummary ? dashboardSummary.activeRentals.toLocaleString("en-US") : "Unavailable") + '</strong><span>Active rentals</span></div>' +
        '<div class="stat-tile"><strong>' + (dashboardSummary ? dashboardSummary.openTickets.toLocaleString("en-US") : "Unavailable") + '</strong><span>Open requests</span></div>' +
        '<div class="stat-tile"><strong>' + business.customerRegistrations.toLocaleString("en-US") + '</strong><span>New customer accounts · selected period</span></div></div></article>' +
      '<article class="card metric-card wide searchable" data-sections="overview,activity" data-search="recent business activity"><h2>Recent Activity</h2><p class="subheading">Latest business activity</p><div class="feed">' + activityRows + "</div></article>" +
      '<article class="card metric-card full searchable" data-sections="overview,traffic,sales,customers" data-search="planning targets goals page views unique visitors POS revenue rentals registrations growth"><div class="card-heading"><div><h2>Planning targets</h2><p>Local planning assumptions for the selected period.</p></div></div>' +
        '<div class="target-period-grid">' +
          '<div class="target-period"><strong>Daily target</strong><span>' + planningTargets.dailyPageViews.toLocaleString("en-US") + ' page views</span><span>' + planningTargets.dailyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
          '<div class="target-period"><strong>Weekly target</strong><span>' + planningTargets.weeklyPageViews.toLocaleString("en-US") + ' page views</span><span>' + planningTargets.weeklyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
          '<div class="target-period"><strong>30-day target</strong><span>' + planningTargets.monthlyPageViews.toLocaleString("en-US") + ' page views</span><span>' + planningTargets.monthlyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
        '</div><div class="target-business-grid">' +
          '<div class="target-stat"><span>Today&#39;s money collected</span><strong data-today-money-value>' + money(actualMoneyToday) + '</strong><span>' + (mode === "demo" ? "Presentation value · resets daily." : "Recorded POS and confirmed rental payments.") + '</span></div>' +
          '<div class="target-stat"><span>Monthly POS sales target range</span><strong>' + money(settings.targets.monthlyPosRevenueMinMwk) + ' – ' + money(settings.targets.monthlyPosRevenueMaxMwk) + '</strong></div>' +
          '<div class="target-stat"><span>Monthly rental payment target</span><strong>' + money(settings.targets.monthlyRentalPaymentsMwk) + '</strong></div>' +
              '<div class="target-stat"><span>Monthly customer registration target</span><strong>' + settings.targets.monthlyCustomerRegistrations.toLocaleString("en-US") + '</strong></div>' +
        '</div><p class="planning-note">Targets are local planning assumptions, not recorded performance.</p></article>';

    renderCharts();
    renderSettings();
    renderCountryMix();
    applySection(activeSection);
    applySearch(document.getElementById("dashboardSearch").value);
    document.querySelectorAll("[data-revenue-interval]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.revenueInterval === revenueInterval));
    });
    bindAnalyticsCards();
  }

  function renderCountryMix() {
    const countries = window.ByteZoneAnalyticsHelpers.countryPlanningTargets(countryRotationIndex);
    document.querySelectorAll("[data-country-mix]").forEach((container) => {
      container.innerHTML = countries.map((country) =>
        '<div class="country-target-row"><span>' + escapeHtml(country.name) + '</span><strong>' + country.share + "%</strong></div>"
      ).join("");
    });
  }

  function scheduleCountryMixRotation() {
    countryRotationTimer = window.setTimeout(() => {
      countryRotationIndex += 5;
      renderCountryMix();
      scheduleCountryMixRotation();
    }, 17500);
  }

  function startCountryMixRotation() {
    window.clearTimeout(countryRotationTimer);
    countryRotationIndex = 0;
    renderCountryMix();
    scheduleCountryMixRotation();
  }

  function bindAnalyticsCards() {
    const cards = document.querySelectorAll("#dashboardGrid .card, #settingsGrid .card");
    let kpiIndex = 0;
    cards.forEach((card) => {
      if (!card.classList.contains("analytics-card-clickable")) {
        card.classList.add("analytics-card-clickable");
      }
      if (card.classList.contains("kpi-card")) {
        card.classList.add(`analytics-card-tone-${kpiIndex % 4}`);
        kpiIndex += 1;
      }
      if (!card.hasAttribute("tabindex")) card.setAttribute("tabindex", "0");
      if (!card.hasAttribute("role")) card.setAttribute("role", "button");
      if (!card.hasAttribute("aria-label")) card.setAttribute("aria-label", "Open card full view");
      if (card.dataset.fullViewBound === "true") return;
      card.dataset.fullViewBound = "true";
      card.addEventListener("click", (event) => {
        if (event.target.closest("button,a,input,select,textarea,form,label")) return;
        openAnalyticsCard(card);
      });
      card.addEventListener("keydown", (event) => {
        if (event.target !== card) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openAnalyticsCard(card);
        }
      });
    });
  }

  function openAnalyticsCard(card) {
    const modal = document.getElementById("analyticsCardModal");
    const content = document.getElementById("analyticsCardModalContent");
    const clone = card.cloneNode(true);
    clone.removeAttribute("role");
    clone.removeAttribute("tabindex");
    clone.removeAttribute("aria-label");
    clone.dataset.fullViewBound = "true";
    clone.classList.add("analytics-card-modal-card");
    clone.classList.toggle("analytics-dark", dashboard.classList.contains("analytics-dark"));
    const cardBackground = window.getComputedStyle(card).backgroundColor;
    clone.style.background = cardBackground === "rgba(0, 0, 0, 0)" ? "#173f92" : cardBackground;

    const originalCanvases = [...card.querySelectorAll("canvas")];
    const cloneCanvases = [...clone.querySelectorAll("canvas")];
    originalCanvases.forEach((canvas, index) => {
      const clonedCanvas = cloneCanvases[index];
      if (!clonedCanvas) return;
      try {
        const image = document.createElement("img");
        image.src = canvas.toDataURL("image/png");
        image.alt = canvas.getAttribute("aria-label") || "Analytics chart";
        image.style.width = "100%";
        image.style.height = "100%";
        image.style.objectFit = "contain";
        clonedCanvas.replaceWith(image);
      } catch {
        clonedCanvas.replaceWith(document.createTextNode("Chart preview unavailable."));
      }
    });

    content.replaceChildren(clone);
    modal.hidden = false;
    modal.classList.add("visible");
    document.body.style.overflow = "hidden";
    document.getElementById("analyticsCardModalClose").focus();
  }

  function closeAnalyticsCard() {
    const modal = document.getElementById("analyticsCardModal");
    modal.classList.remove("visible");
    modal.hidden = true;
    document.body.style.overflow = "";
  }

  function renderCharts() {
    Object.keys(charts).forEach((key) => {
      charts[key].destroy();
      delete charts[key];
    });
    if (typeof Chart === "undefined") {
      document.querySelectorAll("#dashboardGrid .chart-area").forEach((area) => {
        area.innerHTML = '<p class="analytics-empty" role="status">Charts could not load. Check your connection and refresh.</p>';
      });
      return;
    }
    Chart.defaults.color = dashboard.classList.contains("analytics-dark") ? "#c7d2e2" : "#596579";
    Chart.defaults.font.family = '"Inter", "Segoe UI", Arial, sans-serif';
    const createDoughnut = (canvasId, labels, values, formatAsMoney = false) => {
      const canvas = document.getElementById(canvasId);
      if (!canvas || !values.length) return;
      const colors = labels.map((label, index) => palette[index % palette.length]);
      charts[canvasId] = new Chart(canvas, {
        type: "doughnut",
        data: { labels, datasets: [{ data: values, backgroundColor: colors, borderColor: "#fff", borderWidth: 3 }] },
        options: {
          maintainAspectRatio: false,
          cutout: "66%",
          plugins: {
            legend: { position: "bottom", labels: { boxWidth: 9, font: { size: 10 } } },
            tooltip: {
              callbacks: {
                label(context) {
                  const label = context.label ? context.label + ": " : "";
                  return label + (formatAsMoney ? money(context.parsed) : Number(context.parsed).toLocaleString("en-US"));
                },
              },
            },
          },
        },
      });
    };
    const trafficCanvas = document.getElementById("trafficTrend");
    if (trafficCanvas) {
      charts.traffic = new Chart(trafficCanvas, {
        type: "line",
        data: { labels: report.traffic.daily.map((item) => item.date), datasets: [
          { label: "Page views", data: report.traffic.daily.map((item) => item.pageViews), borderColor: "#315a9a", backgroundColor: "rgba(49,90,154,.10)", fill: true, tension: .3 },
          { label: "Unique visitors", data: report.traffic.daily.map((item) => item.uniqueVisitors), borderColor: "#21a366", backgroundColor: "transparent", tension: .3 },
        ] },
        options: { maintainAspectRatio: false, interaction: { intersect: false, mode: "index" }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true, ticks: { precision: 0 } } } },
      });
    }
    const customerCanvas = document.getElementById("customerTrend");
    if (customerCanvas) {
      charts.customers = new Chart(customerCanvas, {
        type: "line",
        data: { labels: report.business.daily.map((item) => item.date), datasets: [
          { label: "New customer accounts", data: report.business.daily.map((item) => item.customerRegistrations), borderColor: "#21a366", backgroundColor: "rgba(33,163,102,.10)", fill: true, tension: .3 },
        ] },
        options: { maintainAspectRatio: false, interaction: { intersect: false, mode: "index" }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true, ticks: { precision: 0 } } } },
      });
    }
    createDoughnut("trafficSources", report.traffic.sources.map((item) => item.source), report.traffic.sources.map((item) => item.pageViews));
    createDoughnut("trafficDevices", report.traffic.devices.map((item) => item.device), report.traffic.devices.map((item) => item.pageViews));
    createDoughnut(
      "revenueMix",
      ["POS sales", "Rental payments"],
      [report.business.posSales.revenueMwk, report.business.rentalPayments.revenueMwk],
      true
    );
    const revenueCanvas = document.getElementById("revenueTrend");
    if (revenueCanvas) {
      const points = aggregateRevenue(report.business.daily, revenueInterval);
      charts.revenue = new Chart(revenueCanvas, {
        type: "line",
        data: { labels: points.map((item) => item.label), datasets: [
          { label: "POS sales", data: points.map((item) => item.posSalesMwk), borderColor: "#2f80ed", backgroundColor: "rgba(47,128,237,.14)", fill: true, tension: .35, pointRadius: 2 },
          { label: "Rental payments", data: points.map((item) => item.rentalPaymentsMwk), borderColor: "#17a673", backgroundColor: "rgba(23,166,115,.08)", fill: true, tension: .35, pointRadius: 2 },
        ] },
        options: {
          maintainAspectRatio: false,
          interaction: { intersect: false, mode: "index" },
          plugins: {
            tooltip: {
              callbacks: {
                label(context) {
                  return context.dataset.label + ": " + money(context.parsed.y);
                },
              },
            },
          },
          scales: {
            x: { grid: { color: dashboard.classList.contains("analytics-dark") ? "rgba(200,215,235,.08)" : "rgba(60,80,110,.08)" }, ticks: { maxTicksLimit: 8 } },
            y: { beginAtZero: true, grid: { color: dashboard.classList.contains("analytics-dark") ? "rgba(200,215,235,.08)" : "rgba(60,80,110,.08)" }, ticks: { callback: (value) => money(value) } },
          },
        },
      });
    }
  }

  function aggregateRevenue(rows, interval) {
    const grouped = new Map();
    rows.forEach((row) => {
      const day = new Date(`${row.date}T00:00:00.000Z`);
      let key = row.date;
      if (interval === "weekly") {
        day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
        key = day.toISOString().slice(0, 10);
      } else if (interval === "monthly") {
        key = row.date.slice(0, 7);
      }
      const values = grouped.get(key) || { label: key, posSalesMwk: 0, rentalPaymentsMwk: 0 };
      values.posSalesMwk += row.posSalesMwk;
      values.rentalPaymentsMwk += row.rentalPaymentsMwk;
      grouped.set(key, values);
    });
    return [...grouped.values()];
  }

  function renderSettings() {
    const settingsGrid = document.getElementById("settingsGrid");
    if (settingsGrid.dataset.rendered === "true") return;
    const appearance = settings.appearance;
    const targets = settings.targets;
    const traffic = window.ByteZoneAnalyticsHelpers.derivedTrafficTargets(targets);
    const select = (name, label, value, options) =>
      '<label class="setting-field">' + label + '<select name="' + name + '">' +
      options.map(([option, text]) => '<option value="' + option + '"' + (value === option ? " selected" : "") + ">" + text + "</option>").join("") +
      "</select></label>";
    const number = (name, label, value) =>
      '<label class="setting-field">' + label + '<input type="number" name="' + name + '" min="0" max="1000000000000" step="1" required value="' + escapeHtml(value) + '"></label>';

    settingsGrid.innerHTML =
      '<section class="card settings-card searchable" data-sections="settings" data-search="appearance theme font dark light compact accent"><h2>Appearance</h2><p>Saved only in this browser. These preferences do not change other administrators’ dashboards.</p>' +
        '<form id="settingsForm"><div class="settings-fields">' +
          select("theme", "Display mode", appearance.theme, [["system","Use device setting"],["light","Light"],["dark","Dark"]]) +
          select("font", "Font", appearance.font, [["inter","Inter"],["system","System"],["arial","Arial"]]) +
          select("density", "Dashboard spacing", appearance.density, [["comfortable","Comfortable"],["compact","Compact"]]) +
          select("accent", "Color theme", appearance.accent, [
            ["blue","ByteZone navy"],["teal","Teal"],["violet","Violet"],["sky-blue","Sky Blue"],
            ["light-green","Light Green"],["sunset","Sunset"],["rose-gold","Rose Gold"],["royal-purple","Royal Purple"],
          ]) +
        '</div><div class="settings-actions"><button class="settings-button primary" type="submit">Save settings</button><button class="settings-button" id="resetSettings" type="button">Reset all settings</button></div></form>' +
      '</section>' +
      '<section class="card settings-card searchable" data-sections="settings" data-search="targets goals page views visitors revenue MWK rentals customers"><h2>Business planning targets</h2><p>Targets are saved locally and kept separate from recorded business and traffic reports.</p>' +
        '<form id="targetsForm"><div class="settings-fields">' +
          number("dailyPageViews","Daily page views",targets.dailyPageViews) +
          number("dailyUniqueVisitors","Daily unique visitors",targets.dailyUniqueVisitors) +
          number("monthlyPosRevenueMinMwk","Monthly POS target floor · MWK",targets.monthlyPosRevenueMinMwk) +
          number("monthlyPosRevenueMaxMwk","Monthly POS target ceiling · MWK",targets.monthlyPosRevenueMaxMwk) +
          number("monthlyRentalPaymentsMwk","Monthly rental payments · MWK",targets.monthlyRentalPaymentsMwk) +
          number("monthlyCustomerRegistrations","Monthly customer registrations",targets.monthlyCustomerRegistrations) +
        '</div><div class="target-period-grid settings-target-preview">' +
          '<div class="target-period"><strong>Daily</strong><span>' + traffic.dailyPageViews.toLocaleString("en-US") + ' views · ' + traffic.dailyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
          '<div class="target-period"><strong>Weekly</strong><span>' + traffic.weeklyPageViews.toLocaleString("en-US") + ' views · ' + traffic.weeklyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
          '<div class="target-period"><strong>30 days</strong><span>' + traffic.monthlyPageViews.toLocaleString("en-US") + ' views · ' + traffic.monthlyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
        '</div><div class="settings-actions"><button class="settings-button primary" type="submit">Save targets</button></div></form>' +
        '<p class="planning-note">Weekly and 30-day page-view goals derive from the daily goal (×7 and ×30). Unique-visitor goals account for repeat visitors (×6 and ×24).</p>' +
      '</section>' +
      '<section class="card settings-card searchable" data-sections="settings" data-search="audience planning mix country Malawi South Africa Zambia Rwanda Botswana"><h2>Top 10 Audience Planning Mix</h2><p>Planning assumptions only, not observed visitor geography. The five selected countries total 70%; five others rotate every 17.5 seconds.</p><div class="country-target-list" data-country-mix="list"></div></section>' +
      '<section class="card settings-card searchable" data-sections="settings" data-search="traffic reporting live visitors popular pages devices source"><h2>Analytics reporting</h2><p>Customize the display and planning assumptions for this dashboard.</p>' +
        '<p>The rotating country mix below is a planning assumption, not observed geography. Page, source, and device reports above use collected traffic events.</p>' +
        '<p>Device planning mix: ' + escapeHtml(window.ByteZoneAnalyticsHelpers.devicePlanningTargets().map((item) => item.name + " " + item.share + "%").join(" · ")) + '.</p>' +
        '<p>Growth comparisons are calculated from recorded daily data and shown as unavailable when there is not enough history.</p></section>';

    document.getElementById("settingsForm").addEventListener("submit", (event) => {
      event.preventDefault();
      const formData = new FormData(event.currentTarget);
      settings = {
        ...settings,
        appearance: {
          theme: formData.get("theme"),
          font: formData.get("font"),
          density: formData.get("density"),
          accent: formData.get("accent"),
        },
      };
      saveSettings("Dashboard appearance saved.");
    });
    document.getElementById("targetsForm").addEventListener("submit", (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      if (!form.reportValidity()) return;
      const formData = new FormData(form);
      const nextTargets = {};
      for (const key of Object.keys(settings.targets)) {
        const value = Number(formData.get(key));
        if (!Number.isSafeInteger(value) || value < 0 || value > 1000000000000) {
          showToast("Enter whole-number targets within the allowed range.");
          return;
        }
        nextTargets[key] = value;
      }
      if (nextTargets.monthlyPosRevenueMaxMwk < nextTargets.monthlyPosRevenueMinMwk) {
        showToast("The monthly POS ceiling must be at least the target floor.");
        return;
      }
      if (nextTargets.dailyUniqueVisitors > nextTargets.dailyPageViews) {
        showToast("Daily unique visitors should not exceed the daily page-view target.");
        return;
      }
      settings = { ...settings, targets: nextTargets };
      saveSettings("Planning targets saved.");
    });
    document.getElementById("resetSettings").addEventListener("click", () => {
      settings = window.ByteZoneAnalyticsHelpers.defaultSettings();
      saveSettings("Dashboard settings reset to defaults.");
    });
    settingsGrid.dataset.rendered = "true";
    bindAnalyticsCards();
  }

  function saveSettings(message) {
    try {
      window.localStorage.setItem("bytezone-analytics-settings-v1", JSON.stringify(settings));
    } catch (error) {
      showToast("Settings could not be saved in this browser: " + error.message);
      return;
    }
    applyPreferences();
    document.getElementById("settingsGrid").dataset.rendered = "false";
    renderDashboard();
    showToast(message);
  }

  function applyPreferences() {
    const appearance = settings.appearance;
    const accents = {
      blue: { navy: "#0a1633", gold: "#e8b84b" },
      teal: { navy: "#0b3440", gold: "#63d8c5" },
      violet: { navy: "#2b1d4b", gold: "#c5a5ff" },
      "sky-blue": { navy: "#155e9e", gold: "#7dd3fc" },
      "light-green": { navy: "#285c3a", gold: "#a3e635" },
      sunset: { navy: "#7c2d12", gold: "#fdba74" },
      "rose-gold": { navy: "#7f1d3f", gold: "#f4a8b7" },
      "royal-purple": { navy: "#4c1d95", gold: "#c4b5fd" },
    };
    const accent = accents[appearance.accent] || accents.blue;
    const isDark = appearance.theme === "dark" ||
      (appearance.theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
    dashboard.dataset.font = appearance.font;
    dashboard.dataset.density = appearance.density;
    dashboard.style.setProperty("--navy", accent.navy);
    dashboard.style.setProperty("--gold", accent.gold);
    dashboard.classList.toggle("analytics-dark", isDark);
    const themeButton = document.getElementById("themeToggleButton");
    if (themeButton) {
      themeButton.setAttribute("aria-label", isDark ? "Switch to light mode" : "Switch to dark mode");
      themeButton.title = isDark ? "Switch to light mode" : "Switch to dark mode";
      themeButton.innerHTML = isDark
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 15.5A8.5 8.5 0 0 1 8.5 3.5 8.5 8.5 0 1 0 20.5 15.5Z"/></svg>';
    }
  }

  function loadSettings() {
    try {
      settings = window.ByteZoneAnalyticsHelpers.parseSettings(
        window.localStorage.getItem("bytezone-analytics-settings-v1")
      );
    } catch (error) {
      settings = window.ByteZoneAnalyticsHelpers.defaultSettings();
      showToast("Saved settings could not be read; default preferences are in use.");
    }
    applyPreferences();
  }

  function applySection(section) {
    activeSection = section;
    document.querySelectorAll(".nav-item").forEach((button) => {
      const active = button.dataset.section === section;
      button.classList.toggle("active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    document.getElementById("pageTitle").textContent = sectionHeadings[section][0];
    document.getElementById("pageSubtitle").textContent = mode === "demo" && section === "overview"
      ? "Presentation values refresh automatically; switch to Real for authenticated reports."
      : sectionHeadings[section][1];
    document.getElementById("dashboardGrid").hidden = section === "settings";
    document.getElementById("settingsGrid").hidden = section !== "settings";
    document.getElementById("sidebar").classList.remove("mobile-open");
    document.getElementById("mobileScrim").classList.remove("visible");
    applySearch(document.getElementById("dashboardSearch").value);
  }

  function applySearch(query) {
    const search = query.trim().toLowerCase();
    document.querySelectorAll("#dashboardGrid .searchable[data-sections],#settingsGrid .searchable[data-sections]").forEach((item) => {
      const inSection = item.dataset.sections.split(",").includes(activeSection);
      const matches = !search || (item.dataset.search + " " + item.textContent).toLowerCase().includes(search);
      item.hidden = !inSection || !matches;
    });
  }

  function setLiveStatus(message, failed) {
    const indicator = document.getElementById("liveIndicator");
    indicator.classList.toggle("stale", failed);
    document.getElementById("liveStatusText").textContent = message;
  }

  function showToast(message) {
    const toast = document.getElementById("toast");
    toast.textContent = message;
    toast.classList.add("visible");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("visible"), 3200);
  }

  function startRefresh() {
    stopRefresh();
    refreshTimer = window.setInterval(() => refreshReport(), refreshIntervalMs);
  }

  function stopRefresh() {
    window.clearInterval(refreshTimer);
    refreshTimer = null;
  }

  function refreshReport() {
    if (mode === "demo") {
      refreshDemoReport();
      return;
    }
    if (!report || dashboard.hidden || refreshInProgress) return;
    refreshInProgress = true;
    const previousSnapshot = lastSnapshot;
    const requestVersion = modeSelectionVersion;
    fetchReport().then(() => {
      if (requestVersion !== modeSelectionVersion || mode !== "real") return;
      if (lastSnapshot !== previousSnapshot) {
        renderDashboard();
        const grid = document.getElementById("dashboardGrid");
        grid.classList.add("analytics-refreshing");
        window.setTimeout(() => grid.classList.remove("analytics-refreshing"), 260);
      }
    }).catch((error) => {
      if (requestVersion !== modeSelectionVersion || mode !== "real") return;
      setLiveStatus(error.message, true);
      if (error.status === 401) showLogin("Your session expired. Sign in again.");
    }).finally(() => {
      refreshInProgress = false;
    });
  }

  function showLogin(message = "") {
    stopRefresh();
    stopDemoTimers();
    window.clearTimeout(countryRotationTimer);
    countryRotationTimer = null;
    mode = "real";
    hasAdminSession = false;
    updateModeControls();
    dashboard.hidden = true;
    loginGate.hidden = false;
    loginError.textContent = message;
    if (!message) emailInput.focus();
  }

  function renderLoadingState() {
    document.getElementById("dashboardGrid").setAttribute("aria-busy", "true");
    document.getElementById("dashboardGrid").innerHTML =
      '<div class="kpi-grid" aria-label="Loading analytics">' +
        '<div class="card kpi-card skeleton-card"><span class="skeleton skeleton-title"></span><span class="skeleton skeleton-value"></span><span class="skeleton skeleton-caption"></span></div>'.repeat(4) +
      '</div><div class="card chart-card large"><span class="skeleton skeleton-title"></span><span class="skeleton skeleton-chart"></span></div>' +
      '<div class="card metric-card small"><span class="skeleton skeleton-title"></span><span class="skeleton skeleton-chart"></span></div>';
  }

  async function handleLogin(event) {
    event.preventDefault();
    const loginVersion = modeSelectionVersion;
    loginError.textContent = "";
    const button = document.getElementById("loginButton");
    button.disabled = true;
    try {
      if (!csrfToken) await initializeCsrf();
      const body = await request("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: emailInput.value, password: passwordInput.value }),
      });
      if (body.user?.role !== "admin") throw new Error("This account does not have administrator access.");
      csrfToken = body.csrfToken;
      hasAdminSession = true;
      adminDisplayName = body.user.profile?.name || emailInput.value;
      if (loginVersion !== modeSelectionVersion) {
        updateModeControls();
        return;
      }
      mode = "real";
      updateModeControls();
      loginGate.hidden = true;
      dashboard.hidden = false;
      renderLoadingState();
      await fetchReport();
      if (loginVersion !== modeSelectionVersion || mode !== "real") return;
      renderDashboard();
      startCountryMixRotation();
      startRefresh();
      passwordInput.value = "";
    } catch (error) {
      if (loginVersion !== modeSelectionVersion) return;
      showLogin(error.message);
    } finally {
      button.disabled = false;
    }
  }

  async function logout() {
    try {
      await request("/api/auth/logout", { method: "POST" });
      report = null;
      dashboardSummary = null;
      hasAdminSession = false;
      showLogin("You have been signed out.");
      passwordInput.value = "";
    } catch (error) {
      showToast("Sign out failed: " + error.message);
    }
  }

  function exportCsv() {
    if (!report) return;
    const today = report.business.daily.find((item) => item.date === report.range.to);
    const rows = [
      ["Report mode", mode === "demo" ? "Presentation values only" : "Authenticated live report"],
      ["Metric", "Value"],
      ["Date range", `${report.range.from} to ${report.range.to} (UTC)`],
      ["Page views", countLabel(report.traffic.pageViews, report.traffic.status)],
      ["Unique visitors", countLabel(report.traffic.uniqueVisitors, report.traffic.status)],
      ["Live visitors", countLabel(report.traffic.liveVisitors, report.traffic.liveVisitorsStatus)],
      ["POS sales revenue (MWK)", report.business.posSales.revenueMwk],
      ["Rental payments (MWK)", report.business.rentalPayments.revenueMwk],
      ["Combined money collected (MWK)", report.business.combinedCollectedMwk],
      ["Today's money collected (MWK)", mode === "demo"
        ? report.business.todaysMoneyCollectedMwk
        : today ? today.posSalesMwk + today.rentalPaymentsMwk : "Unavailable"],
      ["Customer registrations", report.business.customerRegistrations],
      ["Repeat rental customers", report.business.repeatRentalCustomers],
      ...(mode === "demo" ? [
        ["Microsoft revenue (USD)", report.business.microsoftRevenueUsd],
        ...report.business.socialAppRevenue.map((item) => [item.app + " revenue (MWK)", item.revenueMwk]),
      ] : []),
      ["Marketplace WhatsApp inquiry clicks", report.traffic.marketInquiries.count],
      ...report.traffic.marketInquiries.items.flatMap((item) => [
        [item.productName + " listed price (MWK)", item.listedPriceMwk],
        [item.productName + " WhatsApp inquiry clicks", item.inquiryClicks],
      ]),
      ...report.business.posSales.products.map((item) => [item.name + " units sold", item.unitsSold]),
      [],
      ["Planning target (not actual)", "Goal"],
      ["Daily page views target", settings.targets.dailyPageViews],
      ["Weekly page views target", settings.targets.dailyPageViews * 7],
      ["30-day page views target", settings.targets.dailyPageViews * 30],
      ["Daily unique visitors target", settings.targets.dailyUniqueVisitors],
      ["Weekly unique visitors target", settings.targets.dailyUniqueVisitors * 6],
      ["30-day unique visitors target", settings.targets.dailyUniqueVisitors * 24],
      ["Monthly POS sales target floor (MWK)", settings.targets.monthlyPosRevenueMinMwk],
      ["Monthly POS sales target ceiling (MWK)", settings.targets.monthlyPosRevenueMaxMwk],
      ["Monthly rental payments target (MWK)", settings.targets.monthlyRentalPaymentsMwk],
      ["Monthly customer registrations target", settings.targets.monthlyCustomerRegistrations],
    ];
    const quote = (value) => '"' + String(value).replace(/"/g, '""') + '"';
    const blob = new Blob([rows.map((row) => row.map(quote).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "bytezone-analytics.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function initialize() {
    const initializationVersion = modeSelectionVersion;
    loadSettings();
    activeSection = "overview";
    dashboard.hidden = true;
    try {
      await initializeCsrf();
      if (initializationVersion !== modeSelectionVersion) return;
      const response = await request("/api/me");
      if (initializationVersion !== modeSelectionVersion) return;
      if (response.user?.role !== "admin") {
        showLogin("This account does not have administrator access.");
        return;
      }
      hasAdminSession = true;
      adminDisplayName = response.user.profile?.name || "Administrator";
      updateModeControls();
      loginGate.hidden = true;
      dashboard.hidden = false;
      renderLoadingState();
      await fetchReport();
      if (initializationVersion !== modeSelectionVersion) return;
      renderDashboard();
      startCountryMixRotation();
      startRefresh();
    } catch (error) {
      if (initializationVersion !== modeSelectionVersion) return;
      showLogin(error.status === 401 ? "" : error.message);
    }
  }

  document.getElementById("analyticsModeToggle").addEventListener("click", () => {
    setAnalyticsMode(mode === "demo" ? "real" : "demo");
  });
  document.getElementById("demoPreviewButton").addEventListener("click", () => setAnalyticsMode("demo"));
  document.getElementById("logoutButton").addEventListener("click", logout);
  document.getElementById("refreshButton").addEventListener("click", () => {
    refreshReport();
  });

  document.getElementById("dateFilter").addEventListener("change", (event) => {
    selectedDays = event.target.value;
    if (!report) return;
    refreshReport();
  });
  loginForm.addEventListener("submit", handleLogin);
  document.getElementById("themeToggleButton").addEventListener("click", () => {
    settings = {
      ...settings,
      appearance: {
        ...settings.appearance,
        theme: dashboard.classList.contains("analytics-dark") ? "light" : "dark",
      },
    };
    saveSettings("Dashboard theme updated.");
  });
  document.getElementById("notificationsButton").addEventListener("click", () => {
    showToast("Notifications are unavailable because no notification feed is connected.");
  });
  document.getElementById("dashboardGrid").addEventListener("click", (event) => {
    const button = event.target.closest("[data-revenue-interval]");
    if (!button) return;
    revenueInterval = button.dataset.revenueInterval;
    renderDashboard();
  });
  document.querySelectorAll(".nav-item[data-action='logout']").forEach((button) => {
    button.addEventListener("click", logout);
  });
  document.querySelectorAll(".nav-item[data-section]").forEach((button) => {
    button.addEventListener("click", () => applySection(button.dataset.section));
  });
  document.getElementById("dashboardSearch").addEventListener("input", (event) => applySearch(event.target.value));
  document.getElementById("collapseButton").addEventListener("click", () => {
    const shell = dashboard;
    shell.classList.toggle("sidebar-collapsed");
    const collapsed = shell.classList.contains("sidebar-collapsed");
    document.getElementById("collapseButton").setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
    document.getElementById("collapseButton").title = collapsed ? "Expand sidebar" : "Collapse sidebar";
  });
  document.getElementById("mobileMenuButton").addEventListener("click", () => {
    document.getElementById("sidebar").classList.add("mobile-open");
    document.getElementById("mobileScrim").classList.add("visible");
  });
  document.getElementById("mobileScrim").addEventListener("click", () => {
    document.getElementById("sidebar").classList.remove("mobile-open");
    document.getElementById("mobileScrim").classList.remove("visible");
  });
  document.getElementById("exportPdf").addEventListener("click", () => {
    window.print();
    showToast("Print view ready. Choose Save as PDF to export.");
  });
  document.getElementById("exportExcel").addEventListener("click", () => {
    exportCsv();
    showToast("Analytics export downloaded.");
  });

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (settings.appearance.theme === "system") {
      applyPreferences();
      if (report) renderDashboard();
    }
  });

  document.getElementById("analyticsCardModalClose").addEventListener("click", closeAnalyticsCard);
  document.getElementById("analyticsCardModal").addEventListener("click", (event) => {
    if (event.target === event.currentTarget) closeAnalyticsCard();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeAnalyticsCard();
  });

  initialize();
})();
