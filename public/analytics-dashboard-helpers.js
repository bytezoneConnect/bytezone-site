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
    { code: "AF", name: "Afghanistan" },
    { code: "AL", name: "Albania" },
    { code: "DZ", name: "Algeria" },
    { code: "AD", name: "Andorra" },
    { code: "AO", name: "Angola" },
    { code: "AG", name: "Antigua and Barbuda" },
    { code: "AR", name: "Argentina" },
    { code: "AM", name: "Armenia" },
    { code: "AU", name: "Australia" },
    { code: "AT", name: "Austria" },
    { code: "AZ", name: "Azerbaijan" },
    { code: "BS", name: "Bahamas" },
    { code: "BH", name: "Bahrain" },
    { code: "BD", name: "Bangladesh" },
    { code: "BB", name: "Barbados" },
    { code: "BY", name: "Belarus" },
    { code: "BE", name: "Belgium" },
    { code: "BZ", name: "Belize" },
    { code: "BJ", name: "Benin" },
    { code: "BT", name: "Bhutan" },
    { code: "BO", name: "Bolivia" },
    { code: "BA", name: "Bosnia and Herzegovina" },
    { code: "BW", name: "Botswana" },
    { code: "BR", name: "Brazil" },
    { code: "BN", name: "Brunei" },
    { code: "BG", name: "Bulgaria" },
    { code: "BF", name: "Burkina Faso" },
    { code: "BI", name: "Burundi" },
    { code: "CV", name: "Cabo Verde" },
    { code: "KH", name: "Cambodia" },
    { code: "CM", name: "Cameroon" },
    { code: "CA", name: "Canada" },
    { code: "CF", name: "Central African Republic" },
    { code: "TD", name: "Chad" },
    { code: "CL", name: "Chile" },
    { code: "CN", name: "China" },
    { code: "CO", name: "Colombia" },
    { code: "KM", name: "Comoros" },
    { code: "CG", name: "Congo" },
    { code: "CR", name: "Costa Rica" },
    { code: "CI", name: "Cote d'Ivoire" },
    { code: "HR", name: "Croatia" },
    { code: "CU", name: "Cuba" },
    { code: "CY", name: "Cyprus" },
    { code: "CZ", name: "Czechia" },
    { code: "KP", name: "North Korea" },
    { code: "CD", name: "Democratic Republic of the Congo" },
    { code: "DK", name: "Denmark" },
    { code: "DJ", name: "Djibouti" },
    { code: "DM", name: "Dominica" },
    { code: "DO", name: "Dominican Republic" },
    { code: "EC", name: "Ecuador" },
    { code: "EG", name: "Egypt" },
    { code: "SV", name: "El Salvador" },
    { code: "GQ", name: "Equatorial Guinea" },
    { code: "ER", name: "Eritrea" },
    { code: "EE", name: "Estonia" },
    { code: "SZ", name: "Eswatini" },
    { code: "ET", name: "Ethiopia" },
    { code: "FJ", name: "Fiji" },
    { code: "FI", name: "Finland" },
    { code: "FR", name: "France" },
    { code: "GA", name: "Gabon" },
    { code: "GM", name: "Gambia" },
    { code: "GE", name: "Georgia" },
    { code: "DE", name: "Germany" },
    { code: "GH", name: "Ghana" },
    { code: "GR", name: "Greece" },
    { code: "GD", name: "Grenada" },
    { code: "GT", name: "Guatemala" },
    { code: "GN", name: "Guinea" },
    { code: "GW", name: "Guinea-Bissau" },
    { code: "GY", name: "Guyana" },
    { code: "HT", name: "Haiti" },
    { code: "VA", name: "Holy See" },
    { code: "HN", name: "Honduras" },
    { code: "HU", name: "Hungary" },
    { code: "IS", name: "Iceland" },
    { code: "IN", name: "India" },
    { code: "ID", name: "Indonesia" },
    { code: "IR", name: "Iran" },
    { code: "IQ", name: "Iraq" },
    { code: "IE", name: "Ireland" },
    { code: "IL", name: "Israel" },
    { code: "IT", name: "Italy" },
    { code: "JM", name: "Jamaica" },
    { code: "JP", name: "Japan" },
    { code: "JO", name: "Jordan" },
    { code: "KZ", name: "Kazakhstan" },
    { code: "KE", name: "Kenya" },
    { code: "KI", name: "Kiribati" },
    { code: "KW", name: "Kuwait" },
    { code: "KG", name: "Kyrgyzstan" },
    { code: "LA", name: "Laos" },
    { code: "LV", name: "Latvia" },
    { code: "LB", name: "Lebanon" },
    { code: "LS", name: "Lesotho" },
    { code: "LR", name: "Liberia" },
    { code: "LY", name: "Libya" },
    { code: "LI", name: "Liechtenstein" },
    { code: "LT", name: "Lithuania" },
    { code: "LU", name: "Luxembourg" },
    { code: "MG", name: "Madagascar" },
    { code: "MW", name: "Malawi" },
    { code: "MY", name: "Malaysia" },
    { code: "MV", name: "Maldives" },
    { code: "ML", name: "Mali" },
    { code: "MT", name: "Malta" },
    { code: "MH", name: "Marshall Islands" },
    { code: "MR", name: "Mauritania" },
    { code: "MU", name: "Mauritius" },
    { code: "MX", name: "Mexico" },
    { code: "FM", name: "Micronesia" },
    { code: "MC", name: "Monaco" },
    { code: "MN", name: "Mongolia" },
    { code: "ME", name: "Montenegro" },
    { code: "MA", name: "Morocco" },
    { code: "MZ", name: "Mozambique" },
    { code: "MM", name: "Myanmar" },
    { code: "NA", name: "Namibia" },
    { code: "NR", name: "Nauru" },
    { code: "NP", name: "Nepal" },
    { code: "NL", name: "Netherlands" },
    { code: "NZ", name: "New Zealand" },
    { code: "NI", name: "Nicaragua" },
    { code: "NE", name: "Niger" },
    { code: "NG", name: "Nigeria" },
    { code: "MK", name: "North Macedonia" },
    { code: "NO", name: "Norway" },
    { code: "OM", name: "Oman" },
    { code: "PK", name: "Pakistan" },
    { code: "PW", name: "Palau" },
    { code: "PS", name: "Palestine" },
    { code: "PA", name: "Panama" },
    { code: "PG", name: "Papua New Guinea" },
    { code: "PY", name: "Paraguay" },
    { code: "PE", name: "Peru" },
    { code: "PH", name: "Philippines" },
    { code: "PL", name: "Poland" },
    { code: "PT", name: "Portugal" },
    { code: "QA", name: "Qatar" },
    { code: "KR", name: "South Korea" },
    { code: "MD", name: "Moldova" },
    { code: "RO", name: "Romania" },
    { code: "RU", name: "Russia" },
    { code: "RW", name: "Rwanda" },
    { code: "KN", name: "Saint Kitts and Nevis" },
    { code: "LC", name: "Saint Lucia" },
    { code: "VC", name: "Saint Vincent and the Grenadines" },
    { code: "WS", name: "Samoa" },
    { code: "SM", name: "San Marino" },
    { code: "ST", name: "Sao Tome and Principe" },
    { code: "SA", name: "Saudi Arabia" },
    { code: "SN", name: "Senegal" },
    { code: "RS", name: "Serbia" },
    { code: "SC", name: "Seychelles" },
    { code: "SL", name: "Sierra Leone" },
    { code: "SG", name: "Singapore" },
    { code: "SK", name: "Slovakia" },
    { code: "SI", name: "Slovenia" },
    { code: "SB", name: "Solomon Islands" },
    { code: "SO", name: "Somalia" },
    { code: "ZA", name: "South Africa" },
    { code: "SS", name: "South Sudan" },
    { code: "ES", name: "Spain" },
    { code: "LK", name: "Sri Lanka" },
    { code: "SD", name: "Sudan" },
    { code: "SR", name: "Suriname" },
    { code: "SE", name: "Sweden" },
    { code: "CH", name: "Switzerland" },
    { code: "SY", name: "Syria" },
    { code: "TJ", name: "Tajikistan" },
    { code: "TZ", name: "Tanzania" },
    { code: "TH", name: "Thailand" },
    { code: "TL", name: "Timor-Leste" },
    { code: "TG", name: "Togo" },
    { code: "TO", name: "Tonga" },
    { code: "TT", name: "Trinidad and Tobago" },
    { code: "TN", name: "Tunisia" },
    { code: "TR", name: "Turkey" },
    { code: "TM", name: "Turkmenistan" },
    { code: "TV", name: "Tuvalu" },
    { code: "UG", name: "Uganda" },
    { code: "UA", name: "Ukraine" },
    { code: "AE", name: "United Arab Emirates" },
    { code: "GB", name: "United Kingdom" },
    { code: "US", name: "United States" },
    { code: "UY", name: "Uruguay" },
    { code: "UZ", name: "Uzbekistan" },
    { code: "VU", name: "Vanuatu" },
    { code: "VE", name: "Venezuela" },
    { code: "VN", name: "Vietnam" },
    { code: "YE", name: "Yemen" },
    { code: "ZM", name: "Zambia" },
    { code: "ZW", name: "Zimbabwe" },
  ];

  const permanentCountryTargets = [
    { code: "MW", name: "Malawi", share: 14 },
    { code: "ZA", name: "South Africa", share: 14 },
    { code: "ZM", name: "Zambia", share: 14 },
    { code: "RW", name: "Rwanda", share: 14 },
    { code: "BW", name: "Botswana", share: 14 },
  ];
  const permanentCountryCodes = new Set(permanentCountryTargets.map((country) => country.code));
  const rotatingCountryTargets = countryTargets.filter((country) => !permanentCountryCodes.has(country.code));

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
          accent: ["blue", "teal", "violet", "sky-blue", "light-green", "sunset", "rose-gold", "royal-purple"],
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
    countryPlanningTargets(rotationOffset = 0) {
      const offset = Number.isSafeInteger(rotationOffset)
        ? ((rotationOffset % rotatingCountryTargets.length) + rotatingCountryTargets.length) % rotatingCountryTargets.length
        : 0;
      const rotating = Array.from({ length: 5 }, (_, index) => ({
        ...rotatingCountryTargets[(offset + index) % rotatingCountryTargets.length],
        share: 6,
      }));
      return [...permanentCountryTargets, ...rotating].map((item) => ({ ...item }));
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
