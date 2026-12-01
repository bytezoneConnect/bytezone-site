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
  };

  if (typeof module !== "undefined" && module.exports) module.exports = helpers;
  root.ByteZoneAnalyticsHelpers = Object.freeze(helpers);
})(typeof globalThis === "undefined" ? this : globalThis);
