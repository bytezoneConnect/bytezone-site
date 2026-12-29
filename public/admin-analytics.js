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
    traffic: ["Website Traffic", "Anonymous page views, marketplace inquiry clicks, visitors, sources, pages, devices and available country data."],
    sales: ["Sales and Revenue", "Recorded POS sales and confirmed rental payments, reported separately."],
    products: ["Products", "Products and units recorded in point-of-sale transactions."],
    customers: ["Customer Growth", "Customer registrations and repeat rental-customer counts."],
    activity: ["Recent Activity", "De-identified business activity from recorded system events."],
    settings: ["Themes and Settings", "Personalize this dashboard and manage planning targets stored on this device."],
  };
  const palette = ["#0a1633", "#4169a1", "#e8b84b", "#21a366", "#a9b5c5"];
  const refreshIntervalMs = 5 * 60 * 1000;
  const refreshIntervalLabel = "5 minutes";
  let csrfToken = "";
  let report = null;
  let selectedDays = "30";
  let activeSection = "overview";
  let refreshTimer = null;
  let refreshInProgress = false;
  let lastSnapshot = "";
  let lastError = "";
  let countryRotationIndex = 0;
  let countryRotationTimer = null;
  let settings = window.ByteZoneAnalyticsHelpers.defaultSettings();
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
    report = await request(`/api/admin/analytics?${rangeQuery()}`);
    lastSnapshot = JSON.stringify(report);
    document.getElementById("lastUpdated").textContent = new Date().toLocaleString();
    setLiveStatus(`Updated · refreshes every ${refreshIntervalLabel}`, false);
    return report;
  }

  function countLabel(value, status) {
    if (status === "not_collected") return "0";
    return window.ByteZoneAnalyticsHelpers.formatTrafficCount(value, status);
  }

  function getTrafficMessage(status) {
    if (status === "not_collected") {
      return "No opted-in website visits yet. Traffic figures update when visitors allow anonymous analytics.";
    }
    return window.ByteZoneAnalyticsHelpers.trafficStatusMessage(status);
  }

  function renderDashboard() {
    if (!report) return;
    const traffic = report.traffic;
    const business = report.business;
    const trafficNotice = getTrafficMessage(traffic.status);
    const rangeCount = (value) => countLabel(value, traffic.status);
    const actualToday = business.daily.find((item) => item.date === report.range.to);
    const actualMoneyToday = actualToday ? actualToday.posSalesMwk + actualToday.rentalPaymentsMwk : 0;
    const planningTargets = window.ByteZoneAnalyticsHelpers.derivedTrafficTargets(settings.targets);
    const devicePlanningText = window.ByteZoneAnalyticsHelpers.devicePlanningTargets()
      .map((item) => item.name + " " + item.share + "%").join(" · ");
    const kpis = [
      ["Page views", rangeCount(traffic.pageViews), "Recorded anonymous page views", "traffic"],
      ["Unique visitors", rangeCount(traffic.uniqueVisitors), "Distinct random first-party visitor IDs", "traffic"],
      ["Live visitors", countLabel(traffic.liveVisitors, traffic.liveVisitorsStatus), "Unique visitors active in the last five minutes", "traffic"],
      ["POS sales revenue", money(business.posSales.revenueMwk), "Recorded sales; not processor-verified", "sales"],
      ["Rental payments", money(business.rentalPayments.revenueMwk), "Confirmed payments collected", "sales"],
      ["Customer registrations", business.customerRegistrations.toLocaleString("en-US"), "Customer accounts created in the selected period", "customers"],
      ["Today's money collected", money(actualMoneyToday), "Recorded POS sales + confirmed rental payments today", "sales"],
    ].map(([label, value, detail, section]) =>
      '<article class="card kpi-card searchable" data-sections="overview,' + section + '" data-search="' + label.toLowerCase() + '">' +
        '<div class="kpi-top"><span class="kpi-label">' + label + '</span><span class="kpi-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 20V4m0 16h18"/><path d="m6 15 4-4 3 2 6-7"/></svg></span></div>' +
        '<div class="kpi-value analytics-kpi">' + escapeHtml(value) + '</div><div class="status-caption">' + escapeHtml(detail) + '</div></article>'
    ).join("");

    const trafficChart = traffic.status === "expired"
      ? '<p class="analytics-empty" role="status">' + escapeHtml(trafficNotice || "No page views were recorded in this period.") + "</p>"
      : '<div class="chart-area"><canvas id="trafficTrend" aria-label="Daily page views and unique visitors"></canvas></div>';
    const sourceChart = traffic.pageViews
      ? '<div class="chart-area donut-area"><canvas id="trafficSources" aria-label="Traffic sources"></canvas></div>'
      : '<p class="analytics-empty" role="status">No traffic-source breakdown is available for this period yet.</p>';
    const deviceChart = traffic.pageViews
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
      "<tr><td>" + escapeHtml(item.name) + "</td><td>" + item.unitsSold.toLocaleString("en-US") + "</td><td>" + money(item.revenueMwk) + "</td></tr>"
    ).join("") || '<tr><td colspan="3">No product sales recorded in this period.</td></tr>';
    const activityRows = report.activity.map((item) =>
      '<div class="feed-row"><span class="feed-icon" aria-hidden="true">•</span><span class="feed-copy"><strong>' + escapeHtml(item.title) +
      "</strong><span>" + escapeHtml(item.detail) + '</span></span><span class="feed-time">' + escapeHtml(item.date) + "</span></div>"
    ).join("") || '<p class="analytics-empty">No business activity recorded in this period.</p>';
    const businessChart = '<div class="chart-area"><canvas id="revenueTrend" aria-label="Daily recorded POS sales and rental payments"></canvas></div>';
    const revenueMixChart = business.posSales.revenueMwk || business.rentalPayments.revenueMwk
      ? '<div class="chart-area donut-area"><canvas id="revenueMix" aria-label="Recorded revenue by source"></canvas></div>'
      : '<p class="analytics-empty">No recorded revenue in this period yet.</p>';
    const productMixChart = business.posSales.productsSold
      ? '<div class="chart-area donut-area"><canvas id="productMix" aria-label="Units sold by top product"></canvas></div>'
      : '<p class="analytics-empty">No product sales recorded in this period yet.</p>';
    const repeatRentals = business.repeatRentalCustomers.toLocaleString("en-US");

    document.getElementById("dashboardGrid").innerHTML =
      '<div class="kpi-grid">' + kpis + "</div>" +
      '<article class="card chart-card large searchable" data-sections="overview,traffic" data-search="website traffic visitors page views daily trend"><div class="card-heading"><div><h2>Website Traffic</h2><p>' + escapeHtml(trafficNotice || "Daily page views and unique visitors") + "</p></div></div>" + trafficChart + "</article>" +
      '<article class="card metric-card small searchable" data-sections="overview,traffic" data-search="live visitors active"><h2>Live Visitors</h2><p class="subheading">Unique visitors active in the last five minutes</p><div class="stat-primary"><strong>' + countLabel(traffic.liveVisitors, traffic.liveVisitorsStatus) + "</strong></div>" + (traffic.liveVisitorsStatus === "not_collected" ? '<div class="status-caption">Counts update when visitors allow anonymous analytics.</div>' : "") + "</article>" +
      '<article class="card chart-card half searchable" data-sections="overview,traffic" data-search="traffic sources referral search social direct"><div class="card-heading"><div><h2>Traffic Sources</h2><p>Normalized categories; no full referrer URLs stored</p></div></div>' + sourceChart + "</article>" +
      '<article class="card metric-card half searchable" data-sections="overview,traffic" data-search="popular pages page views"><h2>Popular Pages</h2><p class="subheading">Normalized paths without query strings</p><div class="table-wrap"><table><thead><tr><th>Page</th><th>Views</th><th>Visitors</th></tr></thead><tbody>' + pageRows + "</tbody></table></div><p class=\"planning-note\">For ByteZone’s single-page public site, monitor the homepage and its Services, About and Contact sections. Section counts require explicit section-level tracking; this table reports only collected paths.</p></article>" +
      '<article class="card chart-card half searchable" data-sections="overview,traffic" data-search="visitor devices mobile tablet desktop"><div class="card-heading"><div><h2>Visitor Devices</h2><p>Coarse categories only</p></div></div>' + deviceChart + '<p class="planning-note">Device planning mix · ' + escapeHtml(devicePlanningText) + '</p></article>' +
      '<article class="card metric-card half searchable" data-sections="overview,traffic" data-search="audience planning mix country Malawi South Africa Zambia Rwanda Botswana"><h2>Top 10 Audience Planning Mix</h2><p class="subheading">Planning targets only · 5 core countries total 70%; 5 others rotate every 15–20 seconds.</p><div class="table-wrap"><table><thead><tr><th>Country</th><th>Target share</th></tr></thead><tbody data-country-mix="table"></tbody></table></div></article>' +
      '<article class="card metric-card wide searchable" data-sections="overview,traffic,products" data-search="marketplace WhatsApp buy inquiry clicks listed price not completed sale"><h2>Marketplace WhatsApp inquiries</h2><p class="subheading">' + marketInquiries.count.toLocaleString("en-US") + ' opted-in Buy-button clicks · inquiries only, not completed purchases or sales.</p><div class="table-wrap"><table><thead><tr><th>Product</th><th>Listed price</th><th>WhatsApp inquiries</th></tr></thead><tbody>' + marketInquiryRows + "</tbody></table></div></article>" +
      '<article class="card chart-card large searchable" data-sections="overview,sales" data-search="sales revenue rental payments collected"><div class="card-heading"><div><h2>Sales and Money Collected</h2><p>' + escapeHtml(business.posSales.source) + "</p></div></div>" + businessChart + "</article>" +
      '<article class="card chart-card half searchable" data-sections="overview,sales" data-search="revenue mix POS sales rental payments"><div class="card-heading"><div><h2>Revenue by Source</h2><p>Recorded POS sales and confirmed rental payments</p></div></div>' + revenueMixChart + "</article>" +
      '<article class="card chart-card half searchable" data-sections="overview,products,sales" data-search="products units sold top product mix"><div class="card-heading"><div><h2>Top Products</h2><p>Share of units sold across the top 10 products</p></div></div>' + productMixChart + "</article>" +
      '<article class="card metric-card small searchable" data-sections="overview,sales" data-search="business revenue average sale rental payment"><h2>Business Totals</h2><p class="subheading">Separate recorded sources</p>' +
        '<div class="stat-pair"><div class="stat-tile"><strong>' + money(business.posSales.revenueMwk) + '</strong><span>POS sales · ' + business.posSales.count.toLocaleString("en-US") + " records</span></div>" +
        '<div class="stat-tile"><strong>' + money(business.rentalPayments.revenueMwk) + '</strong><span>Rental payments · ' + business.rentalPayments.count.toLocaleString("en-US") + " confirmed</span></div></div>" +
        '<div class="stat-primary"><strong>' + money(Math.round(business.posSales.averageSaleMwk)) + '</strong><span>Average recorded POS sale</span></div>' +
        '<div class="status-caption">Combined money collected: ' + money(business.combinedCollectedMwk) + ". POS sales plus confirmed rental payments; rental charges are not double-counted.</div></article>" +
      '<article class="card metric-card wide searchable" data-sections="overview,products,sales" data-search="best selling products units sold revenue"><h2>Products</h2><p class="subheading">' + business.posSales.productsSold.toLocaleString("en-US") + " units recorded as sold in POS transactions</p><div class=\"table-wrap\"><table><thead><tr><th>Product</th><th>Units Sold</th><th>Recorded Sales</th></tr></thead><tbody>" + productRows + "</tbody></table></div></article>" +
      '<article class="card metric-card searchable" data-sections="overview,customers" data-search="customer registrations repeat rental customers"><h2>Customer Growth</h2><p class="subheading">Customer accounts created in the selected period</p><div class="stat-primary"><strong>' + business.customerRegistrations.toLocaleString("en-US") + "</strong><span>registrations</span></div>" +
        '<div class="stat-tile"><strong>' + repeatRentals + "</strong><span>Customers with multiple rentals in this period</span></div><p class=\"status-caption\">Repeat POS buyers are unavailable because POS sales are not linked to customer accounts.</p></article>" +
      '<article class="card chart-card half searchable" data-sections="overview,customers" data-search="daily customer registration growth trend"><div class="card-heading"><div><h2>Customer Registrations</h2><p>New customer accounts by day</p></div></div><div class="chart-area"><canvas id="customerTrend" aria-label="Daily customer registrations"></canvas></div></article>' +
      '<article class="card metric-card wide searchable" data-sections="overview,activity" data-search="recent business activity"><h2>Recent Business Activity</h2><p class="subheading">De-identified activity from recorded business records</p><div class="feed">' + activityRows + "</div></article>" +
      '<article class="card metric-card full searchable" data-sections="overview,traffic,sales,customers" data-search="planning targets goals page views unique visitors POS revenue rentals registrations growth"><div class="card-heading"><div><h2>Planning targets</h2><p>Targets are separate from recorded results. Traffic targets are reconciled to the daily goal.</p></div></div>' +
        '<div class="target-period-grid">' +
          '<div class="target-period"><strong>Daily target</strong><span>' + planningTargets.dailyPageViews.toLocaleString("en-US") + ' page views</span><span>' + planningTargets.dailyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
          '<div class="target-period"><strong>Weekly target</strong><span>' + planningTargets.weeklyPageViews.toLocaleString("en-US") + ' page views</span><span>' + planningTargets.weeklyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
          '<div class="target-period"><strong>30-day target</strong><span>' + planningTargets.monthlyPageViews.toLocaleString("en-US") + ' page views</span><span>' + planningTargets.monthlyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
        '</div><div class="target-business-grid">' +
          '<div class="target-stat"><span>Today&#39;s recorded money collected</span><strong>' + money(actualMoneyToday) + '</strong><span>POS sales plus confirmed rental payments.</span></div>' +
          '<div class="target-stat"><span>Monthly POS sales target range</span><strong>' + money(settings.targets.monthlyPosRevenueMinMwk) + ' – ' + money(settings.targets.monthlyPosRevenueMaxMwk) + '</strong></div>' +
          '<div class="target-stat"><span>Monthly rental payment target</span><strong>' + money(settings.targets.monthlyRentalPaymentsMwk) + '</strong></div>' +
              '<div class="target-stat"><span>Monthly customer registration target</span><strong>' + settings.targets.monthlyCustomerRegistrations.toLocaleString("en-US") + '</strong></div>' +
              '<div class="target-stat"><span>Revenue movement scenario</span><strong>78% increasing · 22% decreasing</strong><span>Planning assumption, not measured financial performance.</span></div>' +
        '</div><p class="planning-note">These are editable planning goals, not recorded sales, visitors or registrations. The 78% growth / 22% decline split is a scenario assumption only; use period-over-period recorded results for actual performance.</p></article>';

    renderCharts();
    renderSettings();
    renderCountryMix();
    applySection(activeSection);
    applySearch(document.getElementById("dashboardSearch").value);
  }

  function renderCountryMix() {
    const countries = window.ByteZoneAnalyticsHelpers.countryPlanningTargets(countryRotationIndex);
    document.querySelectorAll("[data-country-mix]").forEach((container) => {
      if (container.dataset.countryMix === "table") {
        container.innerHTML = countries.map((country) =>
          "<tr><td>" + escapeHtml(country.name) + "</td><td>" + country.share + "%</td></tr>"
        ).join("");
      } else {
        container.innerHTML = countries.map((country) =>
          '<div class="country-target-row"><span>' + escapeHtml(country.name) + '</span><strong>' + country.share + "%</strong></div>"
        ).join("");
      }
    });
  }

  function scheduleCountryMixRotation() {
    const delay = 15000 + Math.floor(Math.random() * 5001);
    countryRotationTimer = window.setTimeout(() => {
      countryRotationIndex += 5;
      renderCountryMix();
      scheduleCountryMixRotation();
    }, delay);
  }

  function startCountryMixRotation() {
    stopCountryMixRotation();
    countryRotationIndex = 0;
    renderCountryMix();
    scheduleCountryMixRotation();
  }

  function stopCountryMixRotation() {
    window.clearTimeout(countryRotationTimer);
    countryRotationTimer = null;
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
      const colors = labels.map((label, index) => palette[index % palette.length]);
      charts[canvasId] = new Chart(canvas, {
        type: "doughnut",
        data: { labels, datasets: [{ data: values, backgroundColor: colors, borderColor: "#fff", borderWidth: 3 }] },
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
      [report.business.posSales.revenueMwk, report.business.rentalPayments.revenueMwk]
    );
    createDoughnut(
      "productMix",
      report.business.posSales.products.map((item) => item.name),
      report.business.posSales.products.map((item) => item.unitsSold)
    );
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
      '<section class="card settings-card searchable" data-sections="settings" data-search="targets goals page views visitors revenue MWK rentals customers"><h2>Business planning targets</h2><p>Targets are saved locally and kept separate from recorded transaction and visitor reports.</p>' +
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
      '<section class="card settings-card searchable" data-sections="settings" data-search="audience planning mix country Malawi South Africa Zambia Rwanda Botswana"><h2>Top 10 Audience Planning Mix</h2><p>Planning targets only, not measured visitor locations. The five core countries share 70%; five other countries rotate every 15–20 seconds.</p><div class="country-target-list" data-country-mix="list"></div></section>' +
      '<section class="card settings-card searchable" data-sections="settings" data-search="traffic reporting live visitors popular pages devices source"><h2>Traffic and reporting guidance</h2><p>Live visitors are actual anonymous visitors active in the last five minutes. The count can be zero and is never artificially increased.</p>' +
        '<p>Popular pages should come from collected page-view paths. The current public site uses sections such as Services, About and Contact within the homepage; fragments are normalized away, so don’t assign those sections invented page-view totals.</p>' +
        '<p>Device planning mix: ' + escapeHtml(window.ByteZoneAnalyticsHelpers.devicePlanningTargets().map((item) => item.name + " " + item.share + "%").join(" · ")) + '.</p>' +
        '<p>Revenue trend indicators should compare actual recorded periods. The requested 78% growth / 22% decline split is a scenario assumption, not live financial performance.</p></section>';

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
    document.getElementById("pageSubtitle").textContent = sectionHeadings[section][1];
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
    refreshTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshReport();
    }, refreshIntervalMs);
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
        stopCountryMixRotation();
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
    activeSection = "overview";
    document.getElementById("adminName").textContent = user.profile.name;
    loginGate.hidden = true;
    dashboard.hidden = false;
    renderDashboard();
    startRefresh();
    startCountryMixRotation();
  }

  function exportCsv() {
    if (!report) return;
    const actualToday = report.business.daily.find((item) => item.date === report.range.to);
    const rows = [
      ["Metric", "Value"],
      ["Date range", `${report.range.from} to ${report.range.to} (UTC)`],
      ["Page views", countLabel(report.traffic.pageViews, report.traffic.status)],
      ["Unique visitors", countLabel(report.traffic.uniqueVisitors, report.traffic.status)],
      ["Live visitors", countLabel(report.traffic.liveVisitors, report.traffic.liveVisitorsStatus)],
      ["POS sales revenue (MWK)", report.business.posSales.revenueMwk],
      ["Confirmed rental payments (MWK)", report.business.rentalPayments.revenueMwk],
      ["Combined money collected (MWK)", report.business.combinedCollectedMwk],
      ["Today's recorded money collected (MWK)", actualToday ? actualToday.posSalesMwk + actualToday.rentalPaymentsMwk : 0],
      ["Customer registrations", report.business.customerRegistrations],
      ["Repeat rental customers", report.business.repeatRentalCustomers],
      ["Marketplace WhatsApp inquiry clicks (not sales)", report.traffic.marketInquiries.count],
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
    loadSettings();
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
      stopCountryMixRotation();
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

  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (settings.appearance.theme === "system") applyPreferences();
  });

  initialize();
})();
