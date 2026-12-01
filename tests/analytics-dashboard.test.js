const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIllustrativeSnapshot,
  formatTrafficCount,
  trafficStatusMessage,
} = require("../public/analytics-dashboard-helpers");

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

test("illustrative metrics are isolated and internally consistent", () => {
  const now = new Date("2026-12-01T10:00:00.000Z");
  const snapshot = createIllustrativeSnapshot({
    from: "2026-11-25",
    to: "2026-12-01",
    now,
    refreshKey: 123,
  });

  assert.equal(snapshot.daily.length, 7);
  assert.ok(snapshot.selected.visitors > 0);
  assert.ok(snapshot.selected.pageViews >= snapshot.selected.visitorDays);
  assert.equal(snapshot.selected.pageViews, snapshot.daily.reduce((sum, day) => sum + day.pageViews, 0));
  assert.equal(snapshot.selected.posRevenueMwk, snapshot.products.reduce((sum, product) => sum + product.revenueMwk, 0));
  assert.equal(snapshot.selected.productsSold, snapshot.products.reduce((sum, product) => sum + product.unitsSold, 0));
  assert.equal(snapshot.revenueDirection.increasing + snapshot.revenueDirection.decreasing, 100);
  assert.equal(snapshot.revenueDirection.increasing, 78);
  assert.equal(snapshot.revenueDirection.decreasing, 22);
});

test("illustrative reporting rejects invalid date ranges", () => {
  assert.throws(() => createIllustrativeSnapshot({
    from: "2026-02-30",
    to: "2026-03-01",
  }), RangeError);
});

test("illustrative live figures change by refresh bucket while historical days remain stable", () => {
  const options = {
    from: "2026-11-30",
    to: "2026-12-01",
    now: new Date("2026-12-01T10:00:00.000Z"),
  };
  const before = createIllustrativeSnapshot({ ...options, refreshKey: 100 });
  const after = createIllustrativeSnapshot({ ...options, refreshKey: 101 });

  assert.notEqual(before.liveVisitors, after.liveVisitors);
  assert.deepEqual(before.daily[0], after.daily[0]);
});

test("illustrative reporting periods use complete daily, weekly, and monthly comparison ranges", () => {
  const snapshot = createIllustrativeSnapshot({
    from: "2026-11-02",
    to: "2026-12-01",
    now: new Date("2026-12-01T10:00:00.000Z"),
    refreshKey: 200,
  });

  assert.equal(snapshot.daily.length, 30);
  assert.equal(snapshot.periods.day.current.pageViews, snapshot.daily[snapshot.daily.length - 1].pageViews);
  assert.equal(snapshot.periods.week.current.pageViews, snapshot.daily.slice(-7).reduce((sum, day) => sum + day.pageViews, 0));
  assert.equal(snapshot.periods.month.current.posRevenueMwk, snapshot.selected.posRevenueMwk);
  assert.equal(snapshot.periods.month.previous.visitors, Math.round(snapshot.periods.month.previous.visitorDays * 0.76));
});
