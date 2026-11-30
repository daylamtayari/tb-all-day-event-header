/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Tests for the patched view methods, against stand-ins for the day columns
 * and all-day headers of chrome://calendar/content/calendar-multiday-view.js.
 *
 * Run with: node test/test-routing.js
 */

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { MockDateTime, UTC } = require("./mock-datetime.js");

const patchPath = path.join(__dirname, "..", "src", "allday-header-patch.js");
const scope = { console };
vm.runInNewContext(fs.readFileSync(patchPath, "utf8"), scope, {
  filename: patchPath,
});
const patch = scope.AllDayHeaderPatch;

/** Stands in for CalendarHeaderContainer. */
class MockHeader {
  constructor(date) {
    this.date = date;
    this.items = new Map();
    this.elements = new Map();
    this.selected = new Set();
  }

  addEvent(item) {
    this.items.set(item.hashId, item);
    this.elements.set(item.hashId, {
      classList: new Set(),
      attributes: {},
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
    });
  }

  deleteEvent(item) {
    this.items.delete(item.hashId);
    this.elements.delete(item.hashId);
  }

  findElementForEventItem(item) {
    return this.elements.get(item.hashId);
  }

  selectEvent(item, select) {
    if (!this.items.has(item.hashId)) {
      return;
    }
    if (select) {
      this.selected.add(item.hashId);
    } else {
      this.selected.delete(item.hashId);
    }
  }
}

/** Stands in for MozCalendarEventColumn. */
class MockColumn {
  constructor(date) {
    this.date = date;
    this.items = new Map();
    this.selected = new Set();
  }

  addEvent(item) {
    this.items.set(item.hashId, item);
  }

  deleteEvent(item) {
    this.items.delete(item.hashId);
  }

  selectEvent(item, select) {
    if (!this.items.has(item.hashId)) {
      return;
    }
    if (select) {
      this.selected.add(item.hashId);
    } else {
      this.selected.delete(item.hashId);
    }
  }
}

/** Stands in for a calendar-day-view or calendar-week-view. */
class MockView {
  /**
   * @param {number[]} days - Days of 2026-09 that this view shows.
   */
  constructor(days) {
    this.dayColumns = days.map(day => {
      const date = new MockDateTime(
        { year: 2026, month: 9, day, isDate: true },
        UTC
      );
      return { date, header: new MockHeader(date), column: new MockColumn(date) };
    });
    this.mSelectedItems = [];
    this.firedEvents = [];
    this.resizingOperations = 0;
  }

  findColumnsForItem(item) {
    // Upstream returns every column the item touches; the exact clipping is
    // not what these tests are about.
    const start = patch._itemStart(item);
    const end = patch._itemEnd(item);
    return this.dayColumns.filter(col => {
      const dayStart = col.date.clone();
      dayStart.isDate = false;
      const dayEnd = dayStart.clone();
      dayEnd.day += 1;
      return start.compare(dayEnd) < 0 && end.compare(dayStart) >= 0;
    });
  }

  doResizingHeaderOperation(_header, operation) {
    this.resizingOperations++;
    operation();
  }

  getItemOccurrencesInView(item) {
    return [item];
  }

  fireEvent(name, detail) {
    this.firedEvents.push([name, detail]);
  }
}

/**
 * @param {string} hashId - A unique id for the item.
 * @param {object} start - Local fields for the start.
 * @param {object} end - Local fields for the end.
 * @returns {object} A stand-in for calIItemBase.
 */
function item(hashId, start, end) {
  return {
    hashId,
    startDate: new MockDateTime(start, UTC),
    endDate: new MockDateTime(end, UTC),
    entryDate: null,
    dueDate: null,
  };
}

const win = { cal: { dtz: { defaultTimezone: UTC } } };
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

/**
 * @param {MockView} view - The view to inspect.
 * @returns {object} Where each column put things, keyed by day.
 */
function placement(view) {
  const result = {};
  for (const col of view.dayColumns) {
    result[col.date.day] = {
      header: [...col.header.items.keys()],
      grid: [...col.column.items.keys()],
    };
  }
  return result;
}

test("a timed multi-day event is promoted only on its fully covered days", () => {
  const view = new MockView([8, 9, 10]);
  const offsite = item(
    "offsite",
    { year: 2026, month: 9, day: 8, hour: 12 },
    { year: 2026, month: 9, day: 10, hour: 19 }
  );
  patch._doAddItem(win, view, offsite);

  assert.deepEqual(placement(view), {
    8: { header: [], grid: ["offsite"] },
    9: { header: ["offsite"], grid: [] },
    10: { header: [], grid: ["offsite"] },
  });
});

test("a genuine all-day event still goes to every header", () => {
  const view = new MockView([8, 9, 10]);
  const holiday = {
    hashId: "holiday",
    startDate: new MockDateTime(
      { year: 2026, month: 9, day: 8, isDate: true },
      UTC
    ),
    endDate: new MockDateTime(
      { year: 2026, month: 9, day: 10, isDate: true },
      UTC
    ),
    entryDate: null,
    dueDate: null,
  };
  patch._doAddItem(win, view, holiday);

  const placed = placement(view);
  assert.deepEqual(placed[8], { header: ["holiday"], grid: [] });
  assert.deepEqual(placed[9], { header: ["holiday"], grid: [] });
});

test("an ordinary same-day event is untouched", () => {
  const view = new MockView([8, 9, 10]);
  const standup = item(
    "standup",
    { year: 2026, month: 9, day: 9, hour: 9 },
    { year: 2026, month: 9, day: 9, hour: 9, minute: 30 }
  );
  patch._doAddItem(win, view, standup);

  assert.deepEqual(placement(view), {
    8: { header: [], grid: [] },
    9: { header: [], grid: ["standup"] },
    10: { header: [], grid: [] },
  });
});

test("a promoted chip is marked and made undraggable", () => {
  const view = new MockView([8, 9, 10]);
  const offsite = item(
    "offsite",
    { year: 2026, month: 9, day: 8, hour: 12 },
    { year: 2026, month: 9, day: 10, hour: 19 }
  );
  patch._doAddItem(win, view, offsite);

  const wednesday = view.dayColumns.find(col => col.date.day == 9);
  const element = wednesday.header.findElementForEventItem(offsite);
  assert.ok(
    element.classList.has(patch.PROMOTED_CLASS),
    "should carry the promoted class"
  );
  assert.equal(
    element.attributes.draggable,
    "false",
    "should not be draggable, so the header's drop handler cannot convert it"
  );
});

test("a genuine all-day chip is left draggable and unmarked", () => {
  const view = new MockView([9]);
  const holiday = {
    hashId: "holiday",
    startDate: new MockDateTime(
      { year: 2026, month: 9, day: 9, isDate: true },
      UTC
    ),
    endDate: new MockDateTime(
      { year: 2026, month: 9, day: 10, isDate: true },
      UTC
    ),
    entryDate: null,
    dueDate: null,
  };
  patch._doAddItem(win, view, holiday);

  const element = view.dayColumns[0].header.findElementForEventItem(holiday);
  assert.equal(element.classList.has(patch.PROMOTED_CLASS), false);
  assert.equal(element.attributes.draggable, undefined);
});

test("header resizing is only triggered for headers that changed", () => {
  const view = new MockView([8, 9, 10]);
  const offsite = item(
    "offsite",
    { year: 2026, month: 9, day: 8, hour: 12 },
    { year: 2026, month: 9, day: 10, hour: 19 }
  );
  patch._doAddItem(win, view, offsite);
  assert.equal(
    view.resizingOperations,
    1,
    "only Wednesday's header grew, so the view should resize once"
  );
});

test("removal clears the item from headers and grids alike", () => {
  const view = new MockView([8, 9, 10]);
  const offsite = item(
    "offsite",
    { year: 2026, month: 9, day: 8, hour: 12 },
    { year: 2026, month: 9, day: 10, hour: 19 }
  );
  patch._doAddItem(win, view, offsite);
  patch._doRemoveItem(win, view, offsite);

  assert.deepEqual(placement(view), {
    8: { header: [], grid: [] },
    9: { header: [], grid: [] },
    10: { header: [], grid: [] },
  });
});

test("removing a selected item announces the selection change", () => {
  const view = new MockView([9]);
  const offsite = item(
    "offsite",
    { year: 2026, month: 9, day: 8, hour: 12 },
    { year: 2026, month: 9, day: 10, hour: 19 }
  );
  patch._doAddItem(win, view, offsite);
  view.mSelectedItems = [offsite];

  patch._doRemoveItem(win, view, offsite);
  assert.deepEqual(view.mSelectedItems, []);
  assert.equal(view.firedEvents.length, 1);
  assert.equal(view.firedEvents[0][0], "itemselect");
});

test("removing an unselected item announces nothing", () => {
  const view = new MockView([9]);
  const offsite = item(
    "offsite",
    { year: 2026, month: 9, day: 8, hour: 12 },
    { year: 2026, month: 9, day: 10, hour: 19 }
  );
  patch._doAddItem(win, view, offsite);

  patch._doRemoveItem(win, view, offsite);
  assert.equal(view.firedEvents.length, 0);
});

test("selecting a promoted event highlights it in the header", () => {
  const view = new MockView([8, 9, 10]);
  const offsite = item(
    "offsite",
    { year: 2026, month: 9, day: 8, hour: 12 },
    { year: 2026, month: 9, day: 10, hour: 19 }
  );
  patch._doAddItem(win, view, offsite);

  patch._setSelectedItems(win, view, [offsite], false);

  const byDay = Object.fromEntries(
    view.dayColumns.map(col => [
      col.date.day,
      {
        header: [...col.header.selected],
        grid: [...col.column.selected],
      },
    ])
  );
  assert.deepEqual(byDay, {
    8: { header: [], grid: ["offsite"] },
    9: { header: ["offsite"], grid: [] },
    10: { header: [], grid: ["offsite"] },
  });
  assert.deepEqual(view.firedEvents, [["itemselect", [offsite]]]);
});

test("selecting something else clears the previous highlight", () => {
  const view = new MockView([8, 9, 10]);
  const offsite = item(
    "offsite",
    { year: 2026, month: 9, day: 8, hour: 12 },
    { year: 2026, month: 9, day: 10, hour: 19 }
  );
  patch._doAddItem(win, view, offsite);
  patch._setSelectedItems(win, view, [offsite], true);

  patch._setSelectedItems(win, view, [], true);

  const wednesday = view.dayColumns.find(col => col.date.day == 9);
  assert.deepEqual([...wednesday.header.selected], []);
  assert.deepEqual(view.mSelectedItems, []);
  assert.deepEqual(view.firedEvents, [], "suppressEvent should be honoured");
});

test("install refuses to patch a view class it does not recognise", () => {
  const errors = [];
  const patchWithLog = (() => {
    const isolated = { console: { error: (...args) => errors.push(args) } };
    vm.runInNewContext(fs.readFileSync(patchPath, "utf8"), isolated, {
      filename: patchPath,
    });
    return isolated.AllDayHeaderPatch;
  })();

  const doAddItem = () => {};
  const refactored = {
    MozElements: {
      CalendarMultidayBaseView: { prototype: { doAddItem } },
    },
    document: { querySelectorAll: () => [] },
  };

  assert.equal(patchWithLog.install(refactored), true, "should stop retrying");
  assert.equal(
    refactored.MozElements.CalendarMultidayBaseView.prototype.doAddItem,
    doAddItem,
    "the prototype should be left exactly as it was"
  );
  assert.equal(errors.length, 1, "should report why it gave up");
});

test("install patches a compatible view class and uninstall restores it", () => {
  const originals = {};
  for (const name of patch.REQUIRED_VIEW_METHODS) {
    originals[name] = function () {};
  }
  const proto = { ...originals };
  let refreshed = 0;
  const compatible = {
    MozElements: { CalendarMultidayBaseView: { prototype: proto } },
    document: {
      querySelectorAll: () => [{ refreshItems: () => refreshed++ }],
    },
  };

  assert.equal(patch.install(compatible), true);
  assert.notEqual(proto.doAddItem, originals.doAddItem, "should be patched");
  assert.equal(patch.isInstalled(compatible), true);
  assert.equal(refreshed, 1, "should re-render what is already on screen");

  assert.equal(patch.install(compatible), true, "installing twice is a no-op");
  assert.equal(refreshed, 1);

  patch.uninstall(compatible);
  assert.equal(patch.isInstalled(compatible), false);
  assert.equal(refreshed, 2);
  for (const name of patch.REQUIRED_VIEW_METHODS) {
    assert.equal(proto[name], originals[name], `${name} should be restored`);
  }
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
