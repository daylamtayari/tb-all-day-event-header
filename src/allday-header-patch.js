/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * Core patch for Thunderbird's day and week calendar views.
 *
 * Upstream, `CalendarMultidayBaseView.doAddItem` decides between the all-day
 * header and the time grid using only `startDate.isDate`, so a *timed*
 * multi-day event (e.g. Tue 12:00 -> Thu 19:00) is added to the time grid of
 * every day column it touches. `MozCalendarEventColumn.computeEventLayoutInfo`
 * then clamps the event to [0, MINUTES_IN_DAY], so on every fully-covered day
 * it renders as a bar spanning the entire column.
 *
 * This patch re-routes such an event into the day's all-day header for exactly
 * those columns where it covers the whole day. Days where it only covers part
 * of the day (its first and last day) keep their normal partial bar in the
 * grid, so the real start and end times stay visible.
 *
 * Loaded as a subscript (`Services.scriptloader.loadSubScript`) so that both
 * the WebExtension experiment and the AutoConfig loader can share it.
 */

// eslint-disable-next-line no-unused-vars, no-var
var AllDayHeaderPatch = {
  /** The CSS selectors of the views this patch applies to. */
  VIEW_SELECTOR: "calendar-day-view, calendar-week-view",

  /**
   * Class set on promoted event elements, so they can be targeted from
   * userChrome.css and recognised while debugging.
   */
  PROMOTED_CLASS: "allday-promoted-timed-event",

  /**
   * Per-window record of what we patched, so we can restore it exactly.
   *
   * @type {WeakMap<Window, { proto: object, originals: object }>}
   */
  _installs: new WeakMap(),

  /**
   * Whether the patch is currently installed in the given window.
   *
   * @param {Window} win - A messenger window.
   * @returns {boolean}
   */
  isInstalled(win) {
    return this._installs.has(win);
  },

  /**
   * Members of the upstream view and column classes that the patch relies on.
   * Verified present and unchanged in Thunderbird 151 through 155.
   */
  REQUIRED_VIEW_METHODS: [
    "doAddItem",
    "doRemoveItem",
    "setSelectedItems",
    "findColumnsForItem",
    "doResizingHeaderOperation",
    "getItemOccurrencesInView",
    "fireEvent",
    "refreshItems",
  ],

  /**
   * Check that the view class still looks the way this patch expects.
   *
   * The calendar views are internal Thunderbird code with no compatibility
   * guarantee, so refuse to patch rather than risk breaking the calendar on a
   * version that has been refactored.
   *
   * @param {object} proto - The CalendarMultidayBaseView prototype.
   * @returns {boolean} True if every required member is present.
   */
  _isCompatible(proto) {
    const missing = this.REQUIRED_VIEW_METHODS.filter(
      name => typeof proto[name] != "function"
    );
    if (missing.length) {
      console.error(
        "allday-header: this Thunderbird's calendar view is missing " +
          `${missing.join(", ")}; leaving the day and week views unpatched.`
      );
      return false;
    }
    return true;
  },

  /**
   * Patch the multiday view in the given window.
   *
   * @param {Window} win - A messenger window whose calendar scripts have run.
   * @returns {boolean} True if the patch was installed (or already was), false
   *   if the window does not (yet) expose the calendar view class.
   */
  install(win) {
    if (this._installs.has(win)) {
      return true;
    }

    const viewClass = win.MozElements && win.MozElements.CalendarMultidayBaseView;
    if (!viewClass) {
      // Calendar scripts have not run in this window yet.
      return false;
    }

    const proto = viewClass.prototype;
    if (!this._isCompatible(proto)) {
      // Record the window so we stop retrying, but leave the prototype alone.
      this._installs.set(win, { proto, originals: {} });
      return true;
    }

    const originals = {
      doAddItem: proto.doAddItem,
      doRemoveItem: proto.doRemoveItem,
      setSelectedItems: proto.setSelectedItems,
    };

    const patch = this;
    proto.doAddItem = function (item) {
      patch._doAddItem(win, this, item);
    };
    proto.doRemoveItem = function (item) {
      patch._doRemoveItem(win, this, item);
    };
    proto.setSelectedItems = function (items, suppressEvent) {
      patch._setSelectedItems(win, this, items, suppressEvent);
    };

    this._installs.set(win, { proto, originals });

    // Say so positively, so that "is this thing even running?" can be answered
    // from the Error Console alone.
    console.log("allday-header: patched the day and week views");

    // Re-render anything already on screen through the new routing.
    this._refreshViews(win);
    return true;
  },

  /**
   * Restore the unpatched multiday view in the given window.
   *
   * @param {Window} win - A messenger window.
   * @param {boolean} [refresh] - Whether to re-render the views afterwards.
   *   Skip this during application shutdown.
   */
  uninstall(win, refresh = true) {
    const install = this._installs.get(win);
    if (!install) {
      return;
    }
    this._installs.delete(win);

    for (const [name, original] of Object.entries(install.originals)) {
      install.proto[name] = original;
    }

    if (refresh) {
      this._refreshViews(win);
    }
  },

  // Patched view methods. These mirror the upstream implementations in
  // chrome://calendar/content/calendar-multiday-view.js, with the routing
  // decision changed.

  /**
   * Replacement for `CalendarMultidayBaseView.doAddItem`.
   *
   * @param {Window} win - The window the view belongs to.
   * @param {Element} view - The calendar-day-view or calendar-week-view.
   * @param {calIItemBase} item - A calendar item.
   */
  _doAddItem(win, view, item) {
    const columns = view.findColumnsForItem(item);
    if (!columns.length) {
      return;
    }

    const start = this._itemStart(item);
    if (!start) {
      return;
    }

    for (const column of columns) {
      // A genuine all-day item always belongs in the header. A timed item
      // belongs there only on the days it covers completely.
      const isAllDay = start.isDate;
      if (!isAllDay && !this._coversWholeDay(win, item, column.date)) {
        column.column.addEvent(item);
        continue;
      }

      view.doResizingHeaderOperation(column.header, () => {
        column.header.addEvent(item);
        if (!isAllDay) {
          this._markPromoted(column.header, item);
        }
      });
    }
  },

  /**
   * Replacement for `CalendarMultidayBaseView.doRemoveItem`.
   *
   * Unlike upstream, this asks both the header and the grid of every candidate
   * column to drop the item. Both calls are no-ops where the item is not
   * displayed, and doing both means a modified item is still removed correctly
   * even if its new times would route it to the other container.
   *
   * @param {Window} win - The window the view belongs to.
   * @param {Element} view - The calendar-day-view or calendar-week-view.
   * @param {calIItemBase} item - A calendar item.
   */
  _doRemoveItem(win, view, item) {
    const columns = view.findColumnsForItem(item);
    if (!columns.length) {
      return;
    }

    const oldLength = view.mSelectedItems.length;
    view.mSelectedItems = view.mSelectedItems.filter(
      selected => selected.hashId != item.hashId
    );

    for (const column of columns) {
      if (column.header.findElementForEventItem(item)) {
        view.doResizingHeaderOperation(column.header, () =>
          column.header.deleteEvent(item)
        );
      }
      column.column.deleteEvent(item);
    }

    // If a deleted item was selected, announce that the selection changed.
    if (oldLength != view.mSelectedItems.length) {
      view.fireEvent("itemselect", view.mSelectedItems);
    }
  },

  /**
   * Replacement for `CalendarMultidayBaseView.setSelectedItems`.
   *
   * Upstream selects in the header or the grid based on `startDate.isDate`,
   * which misses promoted items. `selectEvent` is a no-op where the item is
   * not displayed, so we ask both containers instead.
   *
   * @param {Window} win - The window the view belongs to.
   * @param {Element} view - The calendar-day-view or calendar-week-view.
   * @param {calIItemBase[]} items - The items to select.
   * @param {boolean} suppressEvent - Whether to suppress the itemselect event.
   */
  _setSelectedItems(win, view, items, suppressEvent) {
    for (const item of view.mSelectedItems || []) {
      this._forEachSelectionTarget(view, item, (header, column, occurrence) => {
        header.selectEvent(occurrence, false);
        column.selectEvent(occurrence, false);
      });
    }

    view.mSelectedItems = items || [];

    for (const item of view.mSelectedItems) {
      this._forEachSelectionTarget(view, item, (header, column, occurrence) => {
        header.selectEvent(occurrence, true);
        column.selectEvent(occurrence, true);
      });
    }

    if (!suppressEvent) {
      view.fireEvent("itemselect", view.mSelectedItems);
    }
  },

  // Helpers.

  /**
   * Run a callback for every container that may be displaying an item.
   *
   * @param {Element} view - The calendar-day-view or calendar-week-view.
   * @param {calIItemBase} item - A calendar item.
   * @param {Function} callback - Called with (header, column, occurrence).
   */
  _forEachSelectionTarget(view, item, callback) {
    for (const occurrence of view.getItemOccurrencesInView(item)) {
      for (const column of view.findColumnsForItem(occurrence)) {
        callback(column.header, column.column, occurrence);
      }
    }
  },

  /**
   * Flag a promoted item's element in the header.
   *
   * @param {Element} header - A calendar-header-container.
   * @param {calIItemBase} item - The promoted calendar item.
   */
  _markPromoted(header, item) {
    const element = header.findElementForEventItem(item);
    if (!element) {
      return;
    }
    element.classList.add(this.PROMOTED_CLASS);

    // `CalendarHeaderContainer.onDropItem` calls `cal.item.setToAllDay(item,
    // true)`, so dragging a promoted chip to another day would silently
    // discard the event's real start and end times. Block dragging from the
    // header; the event is still draggable via its bar in the time grid on its
    // first and last day.
    element.setAttribute("draggable", "false");
  },

  /**
   * Whether a timed item covers the whole of a day column's day.
   *
   * @param {Window} win - The window the view belongs to.
   * @param {calIItemBase} item - A calendar item.
   * @param {calIDateTime} columnDate - The date-only value of a day column.
   * @returns {boolean} True if the item starts at or before this day's
   *   midnight and ends at or after the next day's midnight.
   */
  _coversWholeDay(win, item, columnDate) {
    const start = this._itemStart(item);
    const end = this._itemEnd(item);
    if (!start || !end) {
      return false;
    }

    // A genuine all-day item already belongs in the header; Thunderbird routes
    // it there itself, and its date-only values would not compare meaningfully
    // against the midnights below.
    if (start.isDate) {
      return false;
    }

    // Anchor the comparison in the column's timezone so that days which are
    // not 24 hours long (daylight saving transitions) are handled correctly.
    let timezone = columnDate.timezone;
    if (!timezone || timezone.isFloating) {
      timezone = win.cal.dtz.defaultTimezone;
    }

    const dayStart = columnDate.getInTimezone(timezone).clone();
    dayStart.isDate = false;
    dayStart.hour = 0;
    dayStart.minute = 0;
    dayStart.second = 0;

    const dayEnd = dayStart.clone();
    dayEnd.day += 1;

    return (
      start.getInTimezone(timezone).compare(dayStart) <= 0 &&
      end.getInTimezone(timezone).compare(dayEnd) >= 0
    );
  },

  /**
   * The start of an item, matching upstream's fallback order.
   *
   * @param {calIItemBase} item - A calendar item.
   * @returns {?calIDateTime}
   */
  _itemStart(item) {
    return item.startDate || item.entryDate || item.dueDate || null;
  },

  /**
   * The end of an item, matching upstream's fallback order.
   *
   * @param {calIItemBase} item - A calendar item.
   * @returns {?calIDateTime}
   */
  _itemEnd(item) {
    return (
      item.endDate || item.dueDate || item.entryDate || this._itemStart(item)
    );
  },

  /**
   * Ask every multiday view in a window to re-fetch and re-place its items.
   *
   * Only one view is active at a time. Inactive views were invalidated when
   * they were deactivated, so they do a full refresh when next activated.
   *
   * @param {Window} win - A messenger window.
   */
  _refreshViews(win) {
    for (const view of win.document.querySelectorAll(this.VIEW_SELECTOR)) {
      try {
        view.refreshItems(true);
      } catch (error) {
        console.error("allday-header: could not refresh view", error);
      }
    }
  },
};
