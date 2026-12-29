(() => {
  "use strict";

  const loginGate = document.getElementById("loginGate");
  const dashboard = document.getElementById("dashboard");
  const charts = {};
  const sectionHeadings = {
    overview: ["Business Overview", "Presentation demo · all figures are simulated and refresh every five minutes."],
    traffic: ["Website Traffic", "Simulated page views, visitors, sources, pages, devices and audience planning mix."],
    sales: ["Sales and Revenue", "Simulated revenue values for presentation; not actual transactions."],
    products: ["Products", "Simulated product performance for presentation."],
    customers: ["Customer Growth", "Simulated customer and rental metrics for presentation."],
    activity: ["Recent Activity", "Sample activity generated locally for this presentation."],
    social: ["Social App Revenue", "Simulated platform revenue in MWK; demo values refresh every five minutes."],
    settings: ["Themes and Settings", "Personalize this presentation and manage local planning targets."],
  };
  const palette = ["#0a1633", "#4169a1", "#e8b84b", "#21a366", "#a9b5c5"];
  const refreshIntervalMs = 5 * 60 * 1000;
  const refreshIntervalLabel = "5 minutes";
  let report = null;
  let selectedDays = "30";
  let activeSection = "overview";
  let refreshTimer = null;
  let lastSnapshot = "";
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

  function updateDemoReport() {
    report = window.ByteZoneAnalyticsHelpers.createDemoReport(Number(selectedDays));
    lastSnapshot = JSON.stringify(report);
    document.getElementById("lastUpdated").textContent = new Date().toLocaleString();
    setLiveStatus(`Demo data · refreshes every ${refreshIntervalLabel}`, false);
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
    const actualMoneyToday = business.todaysMoneyCollectedMwk;
    const planningTargets = window.ByteZoneAnalyticsHelpers.derivedTrafficTargets(settings.targets);
    const devicePlanningText = window.ByteZoneAnalyticsHelpers.devicePlanningTargets()
      .map((item) => item.name + " " + item.share + "%").join(" · ");
    const kpis = [
      ["Page views", rangeCount(traffic.pageViews), "Simulated presentation value", "traffic"],
      ["Unique visitors", rangeCount(traffic.uniqueVisitors), "Simulated presentation value", "traffic"],
      ["Live visitors", countLabel(traffic.liveVisitors, traffic.liveVisitorsStatus), "Simulated · weekend demo is fixed at 20,000", "traffic"],
      ["POS sales revenue", money(business.posSales.revenueMwk), "Simulated presentation revenue", "sales"],
      ["Rental payments", money(business.rentalPayments.revenueMwk), "Simulated presentation revenue", "sales"],
      ["Customer registrations", business.customerRegistrations.toLocaleString("en-US"), "Simulated presentation value", "customers"],
      ["Today's money collected", money(actualMoneyToday), "Simulated presentation value", "sales"],
      ["Microsoft Revenue", "$" + business.microsoftRevenueUsd.toLocaleString("en-US"), "Simulated · USD only", "sales"],
    ].map(([label, value, detail, section]) =>
      '<article class="card kpi-card searchable" data-sections="overview,' + section + '" data-search="' + label.toLowerCase() + '">' +
        '<div class="kpi-top"><span class="kpi-label">' + label + '</span><span class="kpi-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 20V4m0 16h18"/><path d="m6 15 4-4 3 2 6-7"/></svg></span></div>' +
        '<div class="kpi-value analytics-kpi">' + escapeHtml(value) + '</div><div class="status-caption">' + escapeHtml(detail) + '</div></article>'
    ).join("");

    const trafficChart = traffic.status === "expired"
      ? '<p class="analytics-empty" role="status">' + escapeHtml(trafficNotice || "No page views were recorded in this period.") + "</p>"
      : '<div class="chart-area"><canvas id="trafficTrend" aria-label="Simulated daily page views and unique visitors"></canvas></div>';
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
    const socialRevenueRows = business.socialAppRevenue.map((item) =>
      "<tr><td>" + escapeHtml(item.app) + "</td><td>" + money(item.revenueMwk) + "</td></tr>"
    ).join("");
    const activityRows = report.activity.map((item) =>
      '<div class="feed-row"><span class="feed-icon" aria-hidden="true">•</span><span class="feed-copy"><strong>' + escapeHtml(item.title) +
      "</strong><span>" + escapeHtml(item.detail) + '</span></span><span class="feed-time">' + escapeHtml(item.date) + "</span></div>"
    ).join("") || '<p class="analytics-empty">No business activity recorded in this period.</p>';
    const businessChart = '<div class="chart-area"><canvas id="revenueTrend" aria-label="Simulated daily POS sales and rental payments"></canvas></div>';
    const revenueMixChart = business.posSales.revenueMwk || business.rentalPayments.revenueMwk
      ? '<div class="chart-area donut-area"><canvas id="revenueMix" aria-label="Recorded revenue by source"></canvas></div>'
      : '<p class="analytics-empty">No recorded revenue in this period yet.</p>';
    const productMixChart = business.posSales.productsSold
      ? '<div class="chart-area donut-area"><canvas id="productMix" aria-label="Units sold by top product"></canvas></div>'
      : '<p class="analytics-empty">No product sales recorded in this period yet.</p>';
    const repeatRentals = business.repeatRentalCustomers.toLocaleString("en-US");

    document.getElementById("dashboardGrid").innerHTML =
      '<div class="kpi-grid">' + kpis + "</div>" +
      '<article class="card chart-card large searchable" data-sections="overview,traffic" data-search="website traffic visitors page views daily trend demo"><div class="card-heading"><div><h2>Website Traffic · Demo</h2><p>Simulated presentation values</p></div></div>' + trafficChart + "</article>" +
      '<article class="card metric-card small searchable" data-sections="overview,traffic" data-search="live visitors active demo"><h2>Live Visitors · Demo</h2><p class="subheading">Simulated presentation value</p><div class="stat-primary"><strong>' + countLabel(traffic.liveVisitors, traffic.liveVisitorsStatus) + "</strong></div></article>" +
      '<article class="card chart-card half searchable" data-sections="overview,traffic" data-search="traffic sources referral search social direct demo"><div class="card-heading"><div><h2>Traffic Sources · Demo</h2><p>Simulated source mix</p></div></div>' + sourceChart + "</article>" +
      '<article class="card metric-card half searchable" data-sections="overview,traffic" data-search="popular pages page views demo"><h2>Popular Pages · Demo</h2><p class="subheading">Simulated page metrics</p><div class="table-wrap"><table><thead><tr><th>Page</th><th>Views</th><th>Visitors</th></tr></thead><tbody>' + pageRows + "</tbody></table></div></article>" +
      '<article class="card chart-card half searchable" data-sections="overview,traffic" data-search="visitor devices mobile tablet desktop demo"><div class="card-heading"><div><h2>Visitor Devices · Demo</h2><p>Simulated device mix</p></div></div>' + deviceChart + '<p class="planning-note">Device planning mix · ' + escapeHtml(devicePlanningText) + '</p></article>' +
      '<article class="card metric-card half searchable" data-sections="overview,traffic" data-search="audience planning mix country Malawi South Africa Zambia Rwanda Botswana"><h2>Top 10 Audience Planning Mix</h2><p class="subheading">Planning targets only · 5 core countries total 70%; 5 others rotate every 15–20 seconds.</p><div class="table-wrap"><table><thead><tr><th>Country</th><th>Target share</th></tr></thead><tbody data-country-mix="table"></tbody></table></div></article>' +
      '<article class="card metric-card wide searchable" data-sections="overview,traffic,products" data-search="marketplace WhatsApp buy inquiry clicks listed price not completed sale demo"><h2>Marketplace WhatsApp inquiries · Demo</h2><p class="subheading">' + marketInquiries.count.toLocaleString("en-US") + ' simulated Buy-button clicks · inquiries only, not completed purchases or sales.</p><div class="table-wrap"><table><thead><tr><th>Product</th><th>Listed price</th><th>WhatsApp inquiries</th></tr></thead><tbody>' + marketInquiryRows + "</tbody></table></div></article>" +
      '<article class="card chart-card large searchable" data-sections="overview,sales" data-search="sales revenue rental payments collected demo"><div class="card-heading"><div><h2>Sales and Money Collected · Demo</h2><p>' + escapeHtml(business.posSales.source) + "</p></div></div>" + businessChart + "</article>" +
      '<article class="card chart-card half searchable" data-sections="overview,sales" data-search="revenue mix POS sales rental payments demo"><div class="card-heading"><div><h2>Revenue by Source · Demo</h2><p>Simulated POS and rental mix</p></div></div>' + revenueMixChart + "</article>" +
      '<article class="card chart-card half searchable" data-sections="overview,products,sales" data-search="products units sold top product mix demo"><div class="card-heading"><div><h2>Top Products · Demo</h2><p>Simulated share of units</p></div></div>' + productMixChart + "</article>" +
      '<article class="card metric-card small searchable" data-sections="overview,sales" data-search="business revenue average sale rental payment demo"><h2>Business Totals · Demo</h2><p class="subheading">Simulated presentation values</p>' +
        '<div class="stat-pair"><div class="stat-tile"><strong>' + money(business.posSales.revenueMwk) + '</strong><span>POS sales · ' + business.posSales.count.toLocaleString("en-US") + " simulated</span></div>" +
        '<div class="stat-tile"><strong>' + money(business.rentalPayments.revenueMwk) + '</strong><span>Rental payments · ' + business.rentalPayments.count.toLocaleString("en-US") + " simulated</span></div></div>" +
        '<div class="stat-primary"><strong>' + money(Math.round(business.posSales.averageSaleMwk)) + '</strong><span>Average demo POS sale</span></div>' +
        '<div class="status-caption">Combined simulated money collected: ' + money(business.combinedCollectedMwk) + ".</div></article>" +
      '<article class="card metric-card wide searchable" data-sections="overview,products,sales" data-search="best selling products units sold revenue demo"><h2>Products · Demo</h2><p class="subheading">' + business.posSales.productsSold.toLocaleString("en-US") + " simulated units</p><div class=\"table-wrap\"><table><thead><tr><th>Product</th><th>Units Sold</th><th>Revenue</th></tr></thead><tbody>" + productRows + "</tbody></table></div></article>" +
      '<article class="card metric-card searchable" data-sections="overview,customers" data-search="customer registrations repeat rental customers demo"><h2>Customer Growth · Demo</h2><p class="subheading">Simulated customer metrics</p><div class="stat-primary"><strong>' + business.customerRegistrations.toLocaleString("en-US") + "</strong><span>registrations</span></div>" +
        '<div class="stat-tile"><strong>' + repeatRentals + "</strong><span>Simulated repeat rental customers</span></div></article>" +
      '<article class="card chart-card half searchable" data-sections="overview,customers" data-search="daily customer registration growth trend demo"><div class="card-heading"><div><h2>Customer Registrations · Demo</h2><p>Simulated new accounts by day</p></div></div><div class="chart-area"><canvas id="customerTrend" aria-label="Simulated daily customer registrations"></canvas></div></article>' +
      '<article class="card metric-card wide searchable" data-sections="overview,social" data-search="social app revenue Facebook Instagram WhatsApp TikTok X Twitter YouTube demo"><h2>Social App Revenue · Demo</h2><p class="subheading">Simulated revenue values · MWK · each app is capped at MWK 123,000.</p><div class="table-wrap"><table><thead><tr><th>Social app</th><th>Demo revenue</th></tr></thead><tbody>' + socialRevenueRows + "</tbody></table></div></article>" +
      '<article class="card metric-card wide searchable" data-sections="overview,activity" data-search="recent business activity demo"><h2>Recent Activity · Demo</h2><p class="subheading">Sample events generated locally for this presentation</p><div class="feed">' + activityRows + "</div></article>" +
      '<article class="card metric-card full searchable" data-sections="overview,traffic,sales,customers" data-search="planning targets goals page views unique visitors POS revenue rentals registrations growth demo"><div class="card-heading"><div><h2>Planning targets</h2><p>Local planning assumptions, separate from simulated demo results.</p></div></div>' +
        '<div class="target-period-grid">' +
          '<div class="target-period"><strong>Daily target</strong><span>' + planningTargets.dailyPageViews.toLocaleString("en-US") + ' page views</span><span>' + planningTargets.dailyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
          '<div class="target-period"><strong>Weekly target</strong><span>' + planningTargets.weeklyPageViews.toLocaleString("en-US") + ' page views</span><span>' + planningTargets.weeklyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
          '<div class="target-period"><strong>30-day target</strong><span>' + planningTargets.monthlyPageViews.toLocaleString("en-US") + ' page views</span><span>' + planningTargets.monthlyUniqueVisitors.toLocaleString("en-US") + ' unique visitors</span></div>' +
        '</div><div class="target-business-grid">' +
          '<div class="target-stat"><span>Today&#39;s demo money collected</span><strong>' + money(actualMoneyToday) + '</strong><span>Simulated presentation value.</span></div>' +
          '<div class="target-stat"><span>Monthly POS sales target range</span><strong>' + money(settings.targets.monthlyPosRevenueMinMwk) + ' – ' + money(settings.targets.monthlyPosRevenueMaxMwk) + '</strong></div>' +
          '<div class="target-stat"><span>Monthly rental payment target</span><strong>' + money(settings.targets.monthlyRentalPaymentsMwk) + '</strong></div>' +
              '<div class="target-stat"><span>Monthly customer registration target</span><strong>' + settings.targets.monthlyCustomerRegistrations.toLocaleString("en-US") + '</strong></div>' +
              '<div class="target-stat"><span>Revenue movement scenario</span><strong>78% increasing · 22% decreasing</strong><span>Planning assumption, not measured financial performance.</span></div>' +
        '</div><p class="planning-note">Targets and growth scenarios are planning assumptions only; all dashboard metrics are simulated presentation data.</p></article>';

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
          { label: "Demo POS sales", data: report.business.daily.map((item) => item.posSalesMwk), backgroundColor: "#4169a1" },
          { label: "Demo rental payments", data: report.business.daily.map((item) => item.rentalPaymentsMwk), backgroundColor: "#e8b84b" },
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
            x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } },
            y: { beginAtZero: true, ticks: { callback: (value) => money(value) } },
          },
        },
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
      '<section class="card settings-card searchable" data-sections="settings" data-search="targets goals page views visitors revenue MWK rentals customers"><h2>Business planning targets</h2><p>Targets are saved locally and kept separate from the simulated presentation metrics.</p>' +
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
      '<section class="card settings-card searchable" data-sections="settings" data-search="audience planning mix country Malawi South Africa Zambia Rwanda Botswana"><h2>Top 10 Audience Planning Mix</h2><p>Presentation targets only. The five core countries share 70%; five other countries rotate every 15–20 seconds.</p><div class="country-target-list" data-country-mix="list"></div></section>' +
      '<section class="card settings-card searchable" data-sections="settings" data-search="traffic reporting live visitors popular pages devices source demo"><h2>Demo data and reporting</h2><p>All visitor values on this dashboard are mock presentation figures and are not connected to website analytics.</p>' +
        '<p>Country shares, popular pages, sources, and device mixes are simulated for display only.</p>' +
        '<p>Device planning mix: ' + escapeHtml(window.ByteZoneAnalyticsHelpers.devicePlanningTargets().map((item) => item.name + " " + item.share + "%").join(" · ")) + '.</p>' +
        '<p>Revenue trend indicators and the 78% growth / 22% decline split are illustrative scenarios, not live financial performance.</p></section>';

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
    refreshTimer = window.setInterval(() => refreshReport(), refreshIntervalMs);
  }

  function stopRefresh() {
    window.clearInterval(refreshTimer);
    refreshTimer = null;
  }

  function refreshReport() {
    if (!report || dashboard.hidden) return;
    const previousSnapshot = lastSnapshot;
    updateDemoReport();
    if (lastSnapshot !== previousSnapshot) {
      renderDashboard();
      const grid = document.getElementById("dashboardGrid");
      grid.classList.add("demo-refreshing");
      window.setTimeout(() => grid.classList.remove("demo-refreshing"), 260);
    }
  }

  function exportCsv() {
    if (!report) return;
    const rows = [
      ["Metric", "Value"],
      ["Data mode", "Mock presentation data only; no live database or API connected"],
      ["Date range", `${report.range.from} to ${report.range.to} (UTC)`],
      ["Page views (demo)", countLabel(report.traffic.pageViews, report.traffic.status)],
      ["Unique visitors (demo)", countLabel(report.traffic.uniqueVisitors, report.traffic.status)],
      ["Live visitors (demo)", countLabel(report.traffic.liveVisitors, report.traffic.liveVisitorsStatus)],
      ["POS sales revenue (demo MWK)", report.business.posSales.revenueMwk],
      ["Rental payments (demo MWK)", report.business.rentalPayments.revenueMwk],
      ["Combined money collected (demo MWK)", report.business.combinedCollectedMwk],
      ["Today's money collected (demo MWK)", report.business.todaysMoneyCollectedMwk],
      ["Customer registrations", report.business.customerRegistrations],
      ["Repeat rental customers", report.business.repeatRentalCustomers],
      ["Microsoft Revenue (demo USD)", "$" + report.business.microsoftRevenueUsd],
      ["Marketplace WhatsApp inquiry clicks (demo only)", report.traffic.marketInquiries.count],
      ...report.traffic.marketInquiries.items.flatMap((item) => [
        [item.productName + " listed price (MWK)", item.listedPriceMwk],
        [item.productName + " WhatsApp inquiry clicks", item.inquiryClicks],
      ]),
      ...report.business.socialAppRevenue.map((item) => [`${item.app} revenue (demo MWK)`, item.revenueMwk]),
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

  function initialize() {
    loadSettings();
    activeSection = "overview";
    loginGate.hidden = true;
    dashboard.hidden = false;
    document.getElementById("adminName").textContent = "Presentation demo";
    updateDemoReport();
    renderDashboard();
    startRefresh();
    startCountryMixRotation();
  }

  document.getElementById("logoutButton").addEventListener("click", () => {
    refreshReport();
    showToast("Mock presentation metrics refreshed.");
  });

  document.getElementById("dateFilter").addEventListener("change", (event) => {
    selectedDays = event.target.value;
    if (!report) return;
    refreshReport();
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
