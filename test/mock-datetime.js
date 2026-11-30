/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/**
 * A stand-in for the parts of calIDateTime and calITimezone that
 * AllDayHeaderPatch._coversWholeDay uses, so the routing decision can be
 * tested outside Thunderbird.
 *
 * Offsets are expressed as minutes to add to UTC to get local time, matching
 * the sign convention of calITimezone's UTC offsets.
 */

class MockTimezone {
  /**
   * @param {string} tzid - An identifier, for readability in failures.
   * @param {Function} offsetForLocal - Given (year, month, day), returns the
   *   offset in minutes that applies on that local date.
   */
  constructor(tzid, offsetForLocal) {
    this.tzid = tzid;
    this.isFloating = false;
    this._offsetForLocal = offsetForLocal;
  }

  offsetFor(year, month, day) {
    return this._offsetForLocal(year, month, day);
  }
}

/** A timezone with a constant offset. */
function fixedTimezone(tzid, offsetMinutes) {
  return new MockTimezone(tzid, () => offsetMinutes);
}

/**
 * US Eastern for 2026: EST (-300) outside daylight saving, EDT (-240) from
 * 2026-03-08 through 2026-11-01.
 */
const EASTERN_2026 = new MockTimezone("America/New_York", (year, month, day) => {
  if (year != 2026) {
    throw new Error("mock Eastern timezone only covers 2026");
  }
  const afterStart = month > 3 || (month == 3 && day >= 8);
  const beforeEnd = month < 11 || (month == 11 && day < 1);
  return afterStart && beforeEnd ? -240 : -300;
});

const UTC = fixedTimezone("UTC", 0);

class MockDateTime {
  /**
   * @param {object} fields - Local calendar fields.
   * @param {MockTimezone} timezone - The timezone the fields are in.
   */
  constructor(
    { year, month, day, hour = 0, minute = 0, second = 0, isDate = false },
    timezone
  ) {
    this.year = year;
    this.month = month;
    this.day = day;
    this._hour = hour;
    this._minute = minute;
    this._second = second;
    this._isDate = isDate;
    this.timezone = timezone;
  }

  get isDate() {
    return this._isDate;
  }

  set isDate(value) {
    this._isDate = value;
    if (value) {
      this._hour = 0;
      this._minute = 0;
      this._second = 0;
    }
  }

  get hour() {
    return this._isDate ? 0 : this._hour;
  }

  set hour(value) {
    this._hour = value;
    this._normalize();
  }

  get minute() {
    return this._isDate ? 0 : this._minute;
  }

  set minute(value) {
    this._minute = value;
    this._normalize();
  }

  get second() {
    return this._isDate ? 0 : this._second;
  }

  set second(value) {
    this._second = value;
    this._normalize();
  }

  /**
   * Assigning past the end of a month rolls over, as calIDateTime does.
   */
  _normalize() {
    const utc = new Date(
      Date.UTC(
        this.year,
        this.month - 1,
        this.day,
        this._hour,
        this._minute,
        this._second
      )
    );
    this.year = utc.getUTCFullYear();
    this.month = utc.getUTCMonth() + 1;
    this.day = utc.getUTCDate();
    this._hour = utc.getUTCHours();
    this._minute = utc.getUTCMinutes();
    this._second = utc.getUTCSeconds();
  }

  /** The absolute instant, in milliseconds since the epoch. */
  get nativeTime() {
    const offset = this.timezone.offsetFor(this.year, this.month, this.day);
    return (
      Date.UTC(
        this.year,
        this.month - 1,
        this.day,
        this.hour,
        this.minute,
        this.second
      ) -
      offset * 60000
    );
  }

  clone() {
    return new MockDateTime(
      {
        year: this.year,
        month: this.month,
        day: this.day,
        hour: this._hour,
        minute: this._minute,
        second: this._second,
        isDate: this._isDate,
      },
      this.timezone
    );
  }

  getInTimezone(timezone) {
    if (timezone === this.timezone) {
      return this.clone();
    }
    // Resolve the target offset iteratively: it depends on the local date,
    // which depends on the offset. One correction pass is enough away from the
    // transition itself.
    const instant = this.nativeTime;
    let offset = 0;
    for (let pass = 0; pass < 2; pass++) {
      const guess = new Date(instant + offset * 60000);
      offset = timezone.offsetFor(
        guess.getUTCFullYear(),
        guess.getUTCMonth() + 1,
        guess.getUTCDate()
      );
    }
    const local = new Date(instant + offset * 60000);
    return new MockDateTime(
      {
        year: local.getUTCFullYear(),
        month: local.getUTCMonth() + 1,
        day: local.getUTCDate(),
        hour: local.getUTCHours(),
        minute: local.getUTCMinutes(),
        second: local.getUTCSeconds(),
        isDate: this._isDate,
      },
      timezone
    );
  }

  compare(other) {
    if (this._isDate || other._isDate) {
      // calIDateTime compares only the date parts if either side is date-only.
      const a = Date.UTC(this.year, this.month - 1, this.day);
      const b = Date.UTC(other.year, other.month - 1, other.day);
      return Math.sign(a - b);
    }
    return Math.sign(this.nativeTime - other.nativeTime);
  }

  toString() {
    const pad = n => String(n).padStart(2, "0");
    const date = `${this.year}-${pad(this.month)}-${pad(this.day)}`;
    return this._isDate
      ? `${date} (date, ${this.timezone.tzid})`
      : `${date}T${pad(this.hour)}:${pad(this.minute)} ${this.timezone.tzid}`;
  }
}

module.exports = { MockDateTime, MockTimezone, fixedTimezone, UTC, EASTERN_2026 };
