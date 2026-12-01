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
    overview: ["Business Overview", "Recorded business results and collected, privacy-conscious website analytics."],
    traffic: ["Website Traffic", "Anonymous page views, visitors, sources, pages, devices and available country data."],
    sales: ["Sales and Revenue", "Recorded POS sales and confirmed rental payments, reported separately."],
    products: ["Products", "Products and units recorded in point-of-sale transactions."],
    customers: ["Customer Growth", "Customer registrations and repeat rental-customer counts."],
    activity: ["Recent Activity", "De-identified business activity from recorded system events."],
  };
  const palette = ["#0a1633", "#4169a1", "#e8b84b", "#21a366", "#a9b5c5"];
  let csrfToken = "";
  let report = null;
  let selectedDays = "30";
  let activeSection = "overview";
  let refreshTimer = null;
  let refreshInProgress = false;
  let lastSnapshot = "";
  let lastError = "";
  let toastTimer;

  function money(amount) {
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
    const recordedReport = await request(`/api/admin/analytics?${rangeQuery()}`);
    report = {
      ...recordedReport,
      illustrative: window.ByteZoneAnalyticsHelpers.createIllustrativeSnapshot({
        from: recordedReport.range.from,
        to: recordedReport.range.to,
      }),
    };
    lastSnapshot = JSON.stringify(report);
    document.getElementById("lastUpdated").textContent = new Date().toLocaleString();
    setLiveStatus("Updated · refreshes every 30 seconds", false);
    return report;
  }

  function countLabel(value, status) {
    return window.ByteZoneAnalyticsHelpers.formatTrafficCount(value, status);
  }

  function getTrafficMessage(status) {
    return window.ByteZoneAnalyticsHelpers.trafficStatusMessage(status);
  }

  function renderDashboard() {
    if (!report) return;
    const traffic = report.traffic;
    const business = report.business;
    const trafficNotice = getTrafficMessage(traffic.status);
    const rangeCount = (value) => countLabel(value, traffic.status);
    const illustrative = report.illustrative;
    const illustrativeRange = illustrative.selected;
    const periodRows = [
      ["Today", illustrative.periods.day],
      ["7 days", illustrative.periods.week],
      ["30 days", illustrative.periods.month],
    ].map(([label, period]) =>
      '<div class="model-period"><div class="model-period-heading"><strong>' + label + '</strong><span>vs previous ' + label.toLowerCase() + '</span></div>' +
      '<div class="model-period-metrics"><span>' + period.current.visitors.toLocaleString("en-US") + ' unique visitors</span><span>' + period.current.pageViews.toLocaleString("en-US") + ' page views</span></div>' +
      '<div class="model-period-metrics"><span>' + money(period.current.posRevenueMwk) + ' POS</span><span>' + money(period.current.rentalPaymentsMwk) + ' rentals</span></div>' +
      '<p class="model-growth' + (period.growth.visitors < 0 || period.growth.posRevenueMwk < 0 ? ' negative' : '') + '">' + formatGrowth(period.growth.visitors) + ' visitors · ' + formatGrowth(period.growth.posRevenueMwk) + ' POS</p></div>'
    ).join("");
    const actualToday = business.daily.find((item) => item.date === report.range.to);
    const actualMoneyToday = actualToday ? actualToday.posSalesMwk + actualToday.rentalPaymentsMwk : 0;
    const modeledProductRows = illustrative.products.slice(0, 5).map((item) =>
      "<tr><td>" + escapeHtml(item.name) + "</td><td>" + item.unitsSold.toLocaleString("en-US") + "</td><td>" + money(item.revenueMwk) + "</td></tr>"
    ).join("") || '<tr><td colspan="3">No modeled product activity for this range.</td></tr>';
    const formatMix = (items) => items.map((item) =>
      item.name.charAt(0).toUpperCase() + item.name.slice(1) + " " +
      Math.round((item.count / Math.max(1, illustrativeRange.pageViews)) * 100) + "%"
    ).join(" · ");
    const kpis = [
      ["Page views", rangeCount(traffic.pageViews), "Recorded anonymous page views", "traffic"],
      ["Unique visitors", rangeCount(traffic.uniqueVisitors), "Distinct random first-party visitor IDs", "traffic"],
      ["Live visitors", countLabel(traffic.liveVisitors, traffic.liveVisitorsStatus), "Unique visitors active in the last five minutes", "traffic"],
      ["POS sales revenue", money(business.posSales.revenueMwk), "Recorded sales; not processor-verified", "sales"],
      ["Rental payments", money(business.rentalPayments.revenueMwk), "Confirmed payments collected", "sales"],
      ["Customer registrations", business.customerRegistrations.toLocaleString("en-US"), "Customer accounts created in the selected period", "customers"],
    ].map(([label, value, detail, section]) =>
      '<article class="card kpi-card searchable" data-sections="overview,' + section + '" data-search="' + label.toLowerCase() + '">' +
        '<div class="kpi-top"><span class="kpi-label">' + label + '</span><span class="kpi-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 20V4m0 16h18"/><path d="m6 15 4-4 3 2 6-7"/></svg></span></div>' +
        '<div class="kpi-value analytics-kpi">' + escapeHtml(value) + '</div><div class="status-caption">' + escapeHtml(detail) + '</div></article>'
    ).join("");

    const trafficChart = traffic.status === "not_collected" || traffic.status === "expired" || traffic.pageViews === 0
      ? '<p class="analytics-empty" role="status">' + escapeHtml(trafficNotice || "No page views were recorded in this period.") + "</p>"
      : '<div class="chart-area"><canvas id="trafficTrend" aria-label="Daily page views and unique visitors"></canvas></div>';
    const sourceChart = traffic.pageViews
      ? '<div class="chart-area donut-area"><canvas id="trafficSources" aria-label="Traffic sources"></canvas></div>'
      : '<p class="analytics-empty" role="status">' + escapeHtml(trafficNotice || "No traffic-source data in this period.") + "</p>";
    const deviceChart = traffic.pageViews
      ? '<div class="chart-area donut-area"><canvas id="trafficDevices" aria-label="Visitor devices"></canvas></div>'
      : '<p class="analytics-empty" role="status">' + escapeHtml(trafficNotice || "No device data in this period.") + "</p>";
    const pageRows = traffic.pages.map((item) =>
      "<tr><td>" + escapeHtml(item.path) + "</td><td>" + item.pageViews.toLocaleString("en-US") + "</td><td>" + item.uniqueVisitors.toLocaleString("en-US") + "</td></tr>"
    ).join("") || '<tr><td colspan="3">' + escapeHtml(trafficNotice || "No popular pages recorded in this period.") + "</td></tr>";
    const productRows = business.posSales.products.map((item) =>
      "<tr><td>" + escapeHtml(item.name) + "</td><td>" + item.unitsSold.toLocaleString("en-US") + "</td><td>" + money(item.revenueMwk) + "</td></tr>"
    ).join("") || '<tr><td colspan="3">No product sales recorded in this period.</td></tr>';
    const activityRows = report.activity.map((item) =>
      '<div class="feed-row"><span class="feed-icon" aria-hidden="true">•</span><span class="feed-copy"><strong>' + escapeHtml(item.title) +
      "</strong><span>" + escapeHtml(item.detail) + '</span></span><span class="feed-time">' + escapeHtml(item.date) + "</span></div>"
    ).join("") || '<p class="analytics-empty">No business activity recorded in this period.</p>';
    const businessChart = business.posSales.revenueMwk || business.rentalPayments.revenueMwk
      ? '<div class="chart-area"><canvas id="revenueTrend" aria-label="Daily recorded POS sales and rental payments"></canvas></div>'
      : '<p class="analytics-empty">No POS sales or rental payments recorded in this period.</p>';
    const repeatRentals = business.repeatRentalCustomers.toLocaleString("en-US");

    document.getElementById("dashboardGrid").innerHTML =
      '<div class="kpi-grid">' + kpis + "</div>" +
      '<article class="card chart-card large searchable" data-sections="overview,traffic" data-search="website traffic visitors page views daily trend"><div class="card-heading"><div><h2>Website Traffic</h2><p>' + escapeHtml(trafficNotice || "Daily page views and unique visitors") + "</p></div></div>" + trafficChart + "</article>" +
      '<article class="card metric-card small searchable" data-sections="overview,traffic" data-search="live visitors active"><h2>Live Visitors</h2><p class="subheading">Unique visitors active in the last five minutes</p><div class="stat-primary"><strong>' + countLabel(traffic.liveVisitors, traffic.liveVisitorsStatus) + "</strong></div>" + (traffic.liveVisitorsStatus === "not_collected" ? '<div class="status-caption">Website traffic has not yet been collected.</div>' : "") + "</article>" +
      '<article class="card chart-card half searchable" data-sections="overview,traffic" data-search="traffic sources referral search social direct"><div class="card-heading"><div><h2>Traffic Sources</h2><p>Normalized categories; no full referrer URLs stored</p></div></div>' + sourceChart + "</article>" +
      '<article class="card metric-card half searchable" data-sections="overview,traffic" data-search="popular pages page views"><h2>Popular Pages</h2><p class="subheading">Normalized paths without query strings</p><div class="table-wrap"><table><thead><tr><th>Page</th><th>Views</th><th>Visitors</th></tr></thead><tbody>' + pageRows + "</tbody></table></div></article>" +
      '<article class="card chart-card half searchable" data-sections="overview,traffic" data-search="visitor devices mobile tablet desktop"><div class="card-heading"><div><h2>Visitor Devices</h2><p>Coarse categories only</p></div></div>' + deviceChart + "</article>" +
      '<article class="card metric-card half searchable" data-sections="overview,traffic" data-search="visitor countries unavailable"><h2>Visitor Countries</h2><p class="subheading">Country-level data is not configured</p><p class="analytics-empty">Unavailable — no trusted country data source is configured.</p></article>' +
      '<article class="card chart-card large searchable" data-sections="overview,sales" data-search="sales revenue rental payments collected"><div class="card-heading"><div><h2>Sales and Money Collected</h2><p>' + escapeHtml(business.posSales.source) + "</p></div></div>" + businessChart + "</article>" +
      '<article class="card metric-card small searchable" data-sections="overview,sales" data-search="business revenue average sale rental payment"><h2>Business Totals</h2><p class="subheading">Separate recorded sources</p>' +
        '<div class="stat-pair"><div class="stat-tile"><strong>' + money(business.posSales.revenueMwk) + '</strong><span>POS sales · ' + business.posSales.count.toLocaleString("en-US") + " records</span></div>" +
        '<div class="stat-tile"><strong>' + money(business.rentalPayments.revenueMwk) + '</strong><span>Rental payments · ' + business.rentalPayments.count.toLocaleString("en-US") + " confirmed</span></div></div>" +
        '<div class="stat-primary"><strong>' + money(Math.round(business.posSales.averageSaleMwk)) + '</strong><span>Average recorded POS sale</span></div>' +
        '<div class="status-caption">Combined money collected: ' + money(business.combinedCollectedMwk) + ". POS sales plus confirmed rental payments; rental charges are not double-counted.</div></article>" +
      '<article class="card metric-card wide searchable" data-sections="overview,products,sales" data-search="best selling products units sold revenue"><h2>Products</h2><p class="subheading">' + business.posSales.productsSold.toLocaleString("en-US") + " units recorded as sold in POS transactions</p><div class=\"table-wrap\"><table><thead><tr><th>Product</th><th>Units Sold</th><th>Recorded Sales</th></tr></thead><tbody>" + productRows + "</tbody></table></div></article>" +
      '<article class="card metric-card searchable" data-sections="overview,customers" data-search="customer registrations repeat rental customers"><h2>Customer Growth</h2><p class="subheading">Customer accounts created in the selected period</p><div class="stat-primary"><strong>' + business.customerRegistrations.toLocaleString("en-US") + "</strong><span>registrations</span></div>" +
        '<div class="stat-tile"><strong>' + repeatRentals + "</strong><span>Customers with multiple rentals in this period</span></div><p class=\"status-caption\">Repeat POS buyers are unavailable because POS sales are not linked to customer accounts.</p></article>" +
      '<article class="card metric-card wide searchable" data-sections="overview,activity" data-search="recent business activity"><h2>Recent Business Activity</h2><p class="subheading">De-identified activity from recorded business records</p><div class="feed">' + activityRows + "</div></article>";

    document.getElementById("dashboardGrid").insertAdjacentHTML("beforeend",
      '<article class="card metric-card full illustrative-card searchable" data-sections="overview,traffic,sales,products,customers" data-search="illustrative modeled estimate daily weekly monthly planning visitors page views sales revenue rentals customers">' +
        '<div class="model-heading"><div><span class="model-tag">ILLUSTRATIVE MODEL · NOT RECORDED DATA</span><h2>Business pulse &amp; planning signals</h2><p>Automatically refreshed scenario figures for ByteZone’s public laptop, server, POS and hourly rental operations. They are generated in the browser, never written to the database, and excluded from exports.</p></div></div>' +
        '<div class="model-periods">' + periodRows + '</div>' +
        '<div class="model-summary-grid">' +
          '<div class="model-summary-tile"><span>Modeled unique visitors · selected range</span><strong>' + illustrativeRange.visitors.toLocaleString("en-US") + '</strong><small>' + illustrativeRange.visitorDays.toLocaleString("en-US") + ' visitor-days · ' + illustrativeRange.pageViews.toLocaleString("en-US") + ' page views</small></div>' +
          '<div class="model-summary-tile"><span>Modeled customer registrations</span><strong>' + illustrativeRange.customerRegistrations.toLocaleString("en-US") + '</strong><small>Scenario estimate, not account records</small></div>' +
          '<div class="model-summary-tile"><span>Modeled POS revenue</span><strong>' + money(illustrativeRange.posRevenueMwk) + '</strong><small>' + illustrativeRange.posSales.toLocaleString("en-US") + ' illustrative sales</small></div>' +
          '<div class="model-summary-tile"><span>Modeled rental payments</span><strong>' + money(illustrativeRange.rentalPaymentsMwk) + '</strong><small>' + illustrativeRange.rentalCount.toLocaleString("en-US") + ' illustrative rentals</small></div>' +
          '<div class="model-summary-tile"><span>Modeled live visitors</span><strong>' + illustrative.liveVisitors.toLocaleString("en-US") + '</strong><small>Refresh-varying scenario only; not measured sessions</small></div>' +
        '</div>' +
        '<div class="model-mix"><span>Estimated traffic sources: ' + escapeHtml(formatMix(illustrative.sources)) + '</span><span>Estimated devices: ' + escapeHtml(formatMix(illustrative.devices)) + '</span></div>' +
        '<div class="model-live-revenue"><div><span class="model-tag">REVENUE PULSE</span><strong>' + money(actualMoneyToday) + '</strong><small>Recorded POS sales + confirmed rental payments today</small></div>' +
          '<div class="model-direction"><span>Illustrative revenue movement scenario</span><div class="model-direction-values"><strong>78% increasing</strong><strong>22% decreasing</strong></div><div class="model-direction-track" aria-hidden="true"><span></span><span></span></div><small>Requested 78/22 scenario split; not a measured live revenue trend or forecast.</small></div></div>' +
      '</article>' +
      '<article class="card chart-card large illustrative-card searchable" data-sections="overview,traffic" data-search="illustrative estimated traffic visitors page views daily trend"><div class="card-heading"><div><span class="model-tag">ILLUSTRATIVE MODEL</span><h2>Modeled visitor activity</h2><p>Scenario visitors and page views by day · not collected website analytics</p></div></div><div class="chart-area"><canvas id="illustrativeTrafficTrend" aria-label="Illustrative daily visitors and page views"></canvas></div></article>' +
      '<article class="card chart-card large illustrative-card searchable" data-sections="overview,sales" data-search="illustrative estimated revenue POS sales rental payments daily trend"><div class="card-heading"><div><span class="model-tag">ILLUSTRATIVE MODEL · MWK</span><h2>Modeled money collected</h2><p>Estimated POS sales and hourly laptop rental payments shown separately</p></div></div><div class="chart-area"><canvas id="illustrativeRevenueTrend" aria-label="Illustrative daily POS sales and rental payments in MWK"></canvas></div></article>' +
      '<article class="card metric-card half illustrative-card searchable" data-sections="overview,products" data-search="illustrative product performance sales laptops servers MWK"><div class="card-heading"><div><span class="model-tag">ILLUSTRATIVE MODEL</span><h2>Modeled product performance</h2><p>Scenario mix uses ByteZone’s publicly listed laptops and server equipment; not inventory or POS records.</p></div></div>' +
        '<div class="table-wrap"><table><thead><tr><th>Product</th><th>Units</th><th>Estimated sales · MWK</th></tr></thead><tbody>' + modeledProductRows + '</tbody></table></div><div class="chart-area model-product-chart"><canvas id="illustrativeProducts" aria-label="Illustrative product sales performance"></canvas></div></article>'
    );

    renderCharts();
    applySection(activeSection);
    applySearch(document.getElementById("dashboardSearch").value);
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
    const createDoughnut = (canvasId, labels, values) => {
      const canvas = document.getElementById(canvasId);
      if (!canvas || !values.length) return;
      charts[canvasId] = new Chart(canvas, {
        type: "doughnut",
        data: { labels, datasets: [{ data: values, backgroundColor: palette, borderColor: "#fff", borderWidth: 3 }] },
        options: { maintainAspectRatio: false, cutout: "66%", plugins: { legend: { position: "bottom", labels: { boxWidth: 9, font: { size: 10 } } } } },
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
    createDoughnut("trafficSources", report.traffic.sources.map((item) => item.source), report.traffic.sources.map((item) => item.pageViews));
    createDoughnut("trafficDevices", report.traffic.devices.map((item) => item.device), report.traffic.devices.map((item) => item.pageViews));
    const revenueCanvas = document.getElementById("revenueTrend");
    if (revenueCanvas) {
      charts.revenue = new Chart(revenueCanvas, {
        type: "bar",
        data: { labels: report.business.daily.map((item) => item.date), datasets: [
          { label: "Recorded POS sales", data: report.business.daily.map((item) => item.posSalesMwk), backgroundColor: "#4169a1" },
          { label: "Rental payments", data: report.business.daily.map((item) => item.rentalPaymentsMwk), backgroundColor: "#e8b84b" },
        ] },
        options: { maintainAspectRatio: false, interaction: { intersect: false, mode: "index" }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true, ticks: { callback: (value) => "MWK " + Number(value).toLocaleString("en-US") } } } },
      });
    }
    const illustrative = report.illustrative;
    const illustrativeTrafficCanvas = document.getElementById("illustrativeTrafficTrend");
    if (illustrativeTrafficCanvas) {
      charts.illustrativeTraffic = new Chart(illustrativeTrafficCanvas, {
        type: "line",
        data: { labels: illustrative.daily.map((item) => item.date), datasets: [
          { label: "Modeled visitors", data: illustrative.daily.map((item) => item.visitors), borderColor: "#21a366", backgroundColor: "rgba(33,163,102,.10)", fill: true, tension: .32 },
          { label: "Modeled page views", data: illustrative.daily.map((item) => item.pageViews), borderColor: "#4169a1", backgroundColor: "transparent", tension: .32 },
        ] },
        options: { maintainAspectRatio: false, interaction: { intersect: false, mode: "index" }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true, ticks: { precision: 0 } } } },
      });
    }
    const illustrativeRevenueCanvas = document.getElementById("illustrativeRevenueTrend");
    if (illustrativeRevenueCanvas) {
      charts.illustrativeRevenue = new Chart(illustrativeRevenueCanvas, {
        type: "bar",
        data: { labels: illustrative.daily.map((item) => item.date), datasets: [
          { label: "Modeled POS sales", data: illustrative.daily.map((item) => item.posRevenueMwk), backgroundColor: "#4169a1" },
          { label: "Modeled rental payments", data: illustrative.daily.map((item) => item.rentalPaymentsMwk), backgroundColor: "#e8b84b" },
        ] },
        options: { maintainAspectRatio: false, interaction: { intersect: false, mode: "index" }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true, ticks: { callback: (value) => "MWK " + Number(value).toLocaleString("en-US") } } } },
      });
    }
    const illustrativeProducts = document.getElementById("illustrativeProducts");
    if (illustrativeProducts && illustrative.products.length) {
      charts.illustrativeProducts = new Chart(illustrativeProducts, {
        type: "bar",
        data: { labels: illustrative.products.slice(0, 5).map((item) => item.name), datasets: [
          { label: "Modeled units sold", data: illustrative.products.slice(0, 5).map((item) => item.unitsSold), backgroundColor: "#e8b84b" },
        ] },
        options: { indexAxis: "y", maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, ticks: { precision: 0 } }, y: { grid: { display: false } } } },
      });
    }
  }

  function formatGrowth(value) {
    if (value === null) return "n/a";
    return (value > 0 ? "+" : "") + value.toLocaleString("en-US") + "%";
  }

  function applySection(section) {
    activeSection = section;
    document.querySelectorAll(".nav-item").forEach((button) => {
      const active = button.dataset.section === section;
      button.classList.toggle("active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    document.getElementById("pageTitle").textContent = sectionHeadings[section][0];
    document.getElementById("pageSubtitle").textContent = sectionHeadings[section][1];
    document.getElementById("sidebar").classList.remove("mobile-open");
    document.getElementById("mobileScrim").classList.remove("visible");
    applySearch(document.getElementById("dashboardSearch").value);
  }

  function applySearch(query) {
    const search = query.trim().toLowerCase();
    document.querySelectorAll("#dashboardGrid .searchable[data-sections]").forEach((item) => {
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
    refreshTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshReport();
    }, 30000);
  }

  function stopRefresh() {
    window.clearInterval(refreshTimer);
    refreshTimer = null;
  }

  async function refreshReport() {
    if (refreshInProgress || !report || dashboard.hidden) return;
    refreshInProgress = true;
    try {
      const previousSnapshot = lastSnapshot;
      await fetchReport();
      if (lastSnapshot !== previousSnapshot) renderDashboard();
      lastError = "";
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        stopRefresh();
        dashboard.hidden = true;
        loginGate.hidden = false;
        loginError.textContent = error.status === 401 ? "Your session expired. Please sign in again." : "Administrator access is required.";
        setLiveStatus("Sign-in required", true);
      } else {
        setLiveStatus("Refresh failed · retrying", true);
        if (error.message !== lastError) {
          showToast("Analytics refresh failed: " + error.message);
          lastError = error.message;
        }
      }
    } finally {
      refreshInProgress = false;
    }
  }

  async function showDashboard(user) {
    if (user.role !== "admin") throw new Error("Administrator access is required.");
    await fetchReport();
    document.getElementById("adminName").textContent = user.profile.name;
    loginGate.hidden = true;
    dashboard.hidden = false;
    renderDashboard();
    startRefresh();
  }

  function exportCsv() {
    if (!report) return;
    const rows = [
      ["Metric", "Value"],
      ["Date range", `${report.range.from} to ${report.range.to} (UTC)`],
      ["Page views", countLabel(report.traffic.pageViews, report.traffic.status)],
      ["Unique visitors", countLabel(report.traffic.uniqueVisitors, report.traffic.status)],
      ["Live visitors", countLabel(report.traffic.liveVisitors, report.traffic.liveVisitorsStatus)],
      ["POS sales revenue (MWK)", report.business.posSales.revenueMwk],
      ["Confirmed rental payments (MWK)", report.business.rentalPayments.revenueMwk],
      ["Combined money collected (MWK)", report.business.combinedCollectedMwk],
      ["Customer registrations", report.business.customerRegistrations],
      ["Repeat rental customers", report.business.repeatRentalCustomers],
      ...report.business.posSales.products.map((item) => [item.name + " units sold", item.unitsSold]),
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
    try {
      await initializeCsrf();
      try {
        const session = await request("/api/me");
        if (session.user.role === "admin") await showDashboard(session.user);
        else loginError.textContent = "Administrator access is required.";
      } catch (error) {
        if (error.status !== 401) throw error;
      }
    } catch (error) {
      loginError.textContent = error.message + " Open Analytics from the website while the ByteZone server is running.";
    }
  }

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    loginError.textContent = "";
    const button = document.getElementById("loginButton");
    button.disabled = true;
    button.textContent = "Signing in…";
    try {
      const result = await request("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: emailInput.value.trim(), password: passwordInput.value }),
      });
      csrfToken = result.csrfToken;
      if (result.user.role !== "admin") {
        await request("/api/auth/logout", { method: "POST" });
        throw new Error("Administrator access is required.");
      }
      await showDashboard(result.user);
      passwordInput.value = "";
    } catch (error) {
      loginError.textContent = error.message;
    } finally {
      button.disabled = false;
      button.textContent = "Sign in";
    }
  });

  document.getElementById("logoutButton").addEventListener("click", async () => {
    try {
      await request("/api/auth/logout", { method: "POST" });
      stopRefresh();
      report = null;
      lastSnapshot = "";
      dashboard.hidden = true;
      loginGate.hidden = false;
      emailInput.value = "";
      passwordInput.value = "";
      loginError.textContent = "";
      emailInput.focus();
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById("dateFilter").addEventListener("change", async (event) => {
    selectedDays = event.target.value;
    if (!report) return;
    try {
      await fetchReport();
      renderDashboard();
    } catch (error) {
      showToast("Analytics date filter failed: " + error.message);
      setLiveStatus("Refresh failed · retrying", true);
    }
  });
  document.querySelectorAll(".nav-item").forEach((button) => button.addEventListener("click", () => applySection(button.dataset.section)));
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

  initialize();
})();
