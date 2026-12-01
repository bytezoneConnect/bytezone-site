const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { getSeason, getUpcomingNewYear, getPreviewMode } = require("../public/seasonal");

const localDate = (year, month, day) => new Date(year, month - 1, day, 12);

test("season schedule switches on the configured local date boundaries", () => {
  assert.equal(getSeason(localDate(2026, 11, 30)), null);
  assert.equal(getSeason(localDate(2026, 12, 1)).id, "christmas");
  assert.equal(getSeason(localDate(2026, 12, 15)).heading, "Merry Christmas from ByteZoneConnect!");
  assert.equal(getSeason(localDate(2026, 12, 25)).id, "christmas");
  assert.equal(getSeason(localDate(2026, 12, 26)).id, "new-year");
  assert.equal(getSeason(localDate(2026, 12, 31)).id, "new-year");
  assert.equal(getSeason(localDate(2027, 1, 1)).id, "new-year");
  assert.equal(getSeason(localDate(2027, 1, 5)).id, "new-year");
  assert.equal(getSeason(localDate(2027, 1, 6)), null);
  assert.equal(getSeason(localDate(2027, 2, 15)), null);
});

test("New Year greeting and countdown target the upcoming local calendar year", () => {
  const december31 = getSeason(localDate(2026, 12, 31));
  const january1 = getSeason(localDate(2027, 1, 1));
  const nextDecember31 = getSeason(localDate(2027, 12, 31));

  assert.equal(december31.heading, "HAPPY NEW YEAR 2027!");
  assert.equal(december31.message, "Thank you for being part of ByteZoneConnect.");
  assert.equal(december31.showCountdown, true);
  assert.equal(january1.heading, "HAPPY NEW YEAR 2027!");
  assert.equal(january1.showCountdown, false);
  assert.equal(nextDecember31.heading, "HAPPY NEW YEAR 2028!");
  assert.equal(getUpcomingNewYear(localDate(2026, 12, 31)), 2027);
  assert.equal(getUpcomingNewYear(localDate(2027, 1, 1)), 2027);
  assert.equal(getUpcomingNewYear(localDate(2026, 2, 15)), 2027);
});

test("local preview modes can show either season without changing the date", () => {
  const date = localDate(2026, 2, 15);
  const christmas = getSeason(date, "christmas");
  const newYear = getSeason(date, "new-year");
  const normal = getSeason(date, "normal");

  assert.equal(getSeason(date), null);
  assert.equal(christmas.id, "christmas");
  assert.equal(christmas.showSanta, true);
  assert.equal(newYear.heading, "HAPPY NEW YEAR 2027!");
  assert.equal(newYear.showSanta, false);
  assert.equal(normal, null);
  assert.equal(getPreviewMode({ protocol: "http:", hostname: "localhost", search: "?seasonalPreview=christmas" }), "christmas");
  assert.equal(getPreviewMode({ protocol: "http:", hostname: "127.0.0.1", search: "?seasonalPreview=new-year" }), "new-year");
  assert.equal(getPreviewMode({ protocol: "http:", hostname: "localhost", search: "?seasonalPreview=normal" }), "normal");
  assert.equal(getPreviewMode({ protocol: "https:", hostname: "bytezoneconnect.com", search: "?seasonalPreview=christmas" }), "");
  assert.equal(getPreviewMode({ protocol: "http:", hostname: "localhost", search: "?seasonalPreview=unknown" }), "");
});

test("seasonal effects stay non-interactive and honor mobile and reduced-motion styles", () => {
  const styles = fs.readFileSync(path.join(__dirname, "..", "public", "seasonal.css"), "utf8");

  assert.match(styles, /\.seasonal-effects\s*\{[^}]*pointer-events:\s*none/s);
  assert.match(styles, /@media\s*\(max-width:\s*768px\)/);
  assert.match(styles, /@media\s*\(max-width:\s*480px\)/);
  assert.match(styles, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(styles, /animation:\s*none\s*!important/);
});
