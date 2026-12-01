const assert = require("node:assert/strict");
const test = require("node:test");
const { formatTrafficCount, trafficStatusMessage } = require("../public/analytics-dashboard-helpers");

test("traffic metrics distinguish uncollected, retained, partial, and actual zero values", () => {
  assert.equal(formatTrafficCount(0, "not_collected"), "Not yet collected");
  assert.equal(formatTrafficCount(0, "expired"), "Outside retention");
  assert.equal(formatTrafficCount(0, "collected"), "0");
  assert.equal(formatTrafficCount(0, "partial"), "0");
  assert.match(trafficStatusMessage("not_collected"), /has not yet been collected/);
  assert.match(trafficStatusMessage("expired"), /outside the configured retention period/);
  assert.match(trafficStatusMessage("partial"), /Partial traffic data/);
  assert.equal(trafficStatusMessage("collected"), "");
});
