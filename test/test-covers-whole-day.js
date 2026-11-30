/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Tests for the routing decision in AllDayHeaderPatch._coversWholeDay, which
 * decides whether a timed event is shown in a day's all-day header or as a bar
 * in its time grid.
 *
 * Run with: node test/test-covers-whole-day.js
 */

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const {
  MockDateTime,
  fixedTimezone,
  UTC,
  EASTERN_2026,
} = require("./mock-datetime.js");

// Load the patch the same way Thunderbird does: as a plain subscript that
// defines AllDayHeaderPatch on the scope it is given.
const patchPath = path.join(__dirname, "..", "src", "allday-header-patch.js");
const scope = { console };
vm.runInNewContext(fs.readFileSync(patchPath, "utf8"), scope, {
  filename: patchPath,
});
const patch = scope.AllDayHeaderPatch;
assert.ok(patch, "the patch script should define AllDayHeaderPatch");

/** A stand-in for the window, which is only used to reach cal.dtz. */
function mockWindow(defaultTimezone) {
  return { cal: { dtz: { defaultTimezone } } };
}

/**
 * @param {object} start - Local fields for the event start, or null.
 * @param {object} end - Local fields for the event end, or null.
 * @param {object} timezone - The timezone the fields are in.
 * @returns {object} A stand-in for calIItemBase.
 */
function event(start, end, timezone) {
  return {
    startDate: start ? new MockDateTime(start, timezone) : null,
    endDate: end ? new MockDateTime(end, timezone) : null,
    entryDate: null,
    dueDate: null,
  };
}

/**
 * @param {object} fields - Local fields for the column's date.
 * @param {object} timezone - The view's timezone.
 * @returns {MockDateTime} A date-only value, as the day columns hold.
 */
function column(fields, timezone) {
  return new MockDateTime({ ...fields, isDate: true }, timezone);
}

const results = [];

/**
 * @param {string} name - What is being checked.
 * @param {Function} body - The assertions.
 */
function test(name, body) {
  try {
    body();
    results.push([true, name]);
  } catch (error) {
    results.push([false, name, error]);
  }
}

const win = mockWindow(UTC);

// The scenario from the original report: a timed event running from Tuesday
// noon to Thursday 19:00. Only Wednesday is covered end to end.
test("Tue 12:00 -> Thu 19:00 is promoted on Wednesday only", () => {
  const item = event(
    { year: 2026, month: 9, day: 8, hour: 12 },
    { year: 2026, month: 9, day: 10, hour: 19 },
    UTC
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 8 }, UTC)),
    false,
    "Tuesday is only half covered"
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 9 }, UTC)),
    true,
    "Wednesday is covered end to end"
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 10 }, UTC)),
    false,
    "Thursday is only partly covered"
  );
});

test("a genuine all-day event is left to Thunderbird's own routing", () => {
  const item = event(
    { year: 2026, month: 9, day: 9, isDate: true },
    { year: 2026, month: 9, day: 10, isDate: true },
    UTC
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 9 }, UTC)),
    false
  );
});

test("a timed event spanning exactly one midnight-to-midnight day is promoted", () => {
  const item = event(
    { year: 2026, month: 9, day: 9, hour: 0 },
    { year: 2026, month: 9, day: 10, hour: 0 },
    UTC
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 9 }, UTC)),
    true
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 10 }, UTC)),
    false,
    "an event ending at midnight does not cover the following day"
  );
});

test("an event one minute short of the day is not promoted", () => {
  const item = event(
    { year: 2026, month: 9, day: 9, hour: 0 },
    { year: 2026, month: 9, day: 9, hour: 23, minute: 59 },
    UTC
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 9 }, UTC)),
    false
  );
});

test("an event starting one minute into the day is not promoted", () => {
  const item = event(
    { year: 2026, month: 9, day: 9, hour: 0, minute: 1 },
    { year: 2026, month: 9, day: 11, hour: 0 },
    UTC
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 9 }, UTC)),
    false
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 10 }, UTC)),
    true
  );
});

test("a zero-duration item is never promoted", () => {
  const item = event({ year: 2026, month: 9, day: 9, hour: 9 }, null, UTC);
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 9 }, UTC)),
    false
  );
});

test("an item with no dates at all is never promoted", () => {
  assert.equal(
    patch._coversWholeDay(
      win,
      { startDate: null, endDate: null, entryDate: null, dueDate: null },
      column({ year: 2026, month: 9, day: 9 }, UTC)
    ),
    false
  );
});

// The event's timezone need not match the view's. Coverage has to be judged in
// the view's timezone, which is what the user actually sees.
test("coverage is judged in the view's timezone, not the event's", () => {
  const berlin = fixedTimezone("Europe/Berlin", 120);
  // 2026-09-09 00:00 through 2026-09-10 00:00 Berlin time is 22:00 on the 8th
  // through 22:00 on the 9th in UTC, so it covers no whole UTC day.
  const item = event(
    { year: 2026, month: 9, day: 9, hour: 0 },
    { year: 2026, month: 9, day: 10, hour: 0 },
    berlin
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 9 }, UTC)),
    false,
    "it does not cover a whole UTC day"
  );
  assert.equal(
    patch._coversWholeDay(
      win,
      item,
      column({ year: 2026, month: 9, day: 9 }, berlin)
    ),
    true,
    "it does cover the whole Berlin day"
  );
});

// Days are not always 24 hours long. Anchoring on the column's own midnights
// is what makes these cases come out right.
test("the 23-hour spring-forward day is covered by its own midnights", () => {
  const item = event(
    { year: 2026, month: 3, day: 8, hour: 0 },
    { year: 2026, month: 3, day: 9, hour: 0 },
    EASTERN_2026
  );
  const eastern = mockWindow(EASTERN_2026);
  assert.equal(
    patch._coversWholeDay(
      eastern,
      item,
      column({ year: 2026, month: 3, day: 8 }, EASTERN_2026)
    ),
    true,
    "a 23-hour day is still fully covered"
  );
});

test("a fixed 24 hours does not cover the 25-hour fall-back day", () => {
  // 2026-11-01 is 25 hours long in US Eastern, so an event that runs for a
  // fixed 24 hours from its midnight ends an hour early.
  const item = event(
    { year: 2026, month: 11, day: 1, hour: 0 },
    { year: 2026, month: 11, day: 1, hour: 23 },
    EASTERN_2026
  );
  const eastern = mockWindow(EASTERN_2026);
  assert.equal(
    patch._coversWholeDay(
      eastern,
      item,
      column({ year: 2026, month: 11, day: 1 }, EASTERN_2026)
    ),
    false,
    "23:00 local on a 25-hour day is before the next midnight"
  );
});

test("a month boundary rolls over correctly", () => {
  const item = event(
    { year: 2026, month: 9, day: 29, hour: 12 },
    { year: 2026, month: 10, day: 2, hour: 9 },
    UTC
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 30 }, UTC)),
    true,
    "the last day of September is covered"
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 10, day: 1 }, UTC)),
    true,
    "the first day of October is covered"
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 10, day: 2 }, UTC)),
    false
  );
});

test("a floating column date falls back to the default timezone", () => {
  const floating = fixedTimezone("floating", 0);
  floating.isFloating = true;
  const item = event(
    { year: 2026, month: 9, day: 9, hour: 0 },
    { year: 2026, month: 9, day: 10, hour: 0 },
    UTC
  );
  assert.equal(
    patch._coversWholeDay(
      win,
      item,
      column({ year: 2026, month: 9, day: 9 }, floating)
    ),
    true
  );
});

test("tasks are routed on entryDate and dueDate", () => {
  const item = {
    startDate: null,
    endDate: null,
    entryDate: new MockDateTime({ year: 2026, month: 9, day: 8, hour: 12 }, UTC),
    dueDate: new MockDateTime({ year: 2026, month: 9, day: 10, hour: 19 }, UTC),
  };
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 9 }, UTC)),
    true
  );
  assert.equal(
    patch._coversWholeDay(win, item, column({ year: 2026, month: 9, day: 8 }, UTC)),
    false
  );
});

let failed = 0;
for (const [ok, name, error] of results) {
  if (ok) {
    console.log(`  ok    ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}`);
    console.log(`        ${error.message.split("\n")[0]}`);
  }
}
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
