# Development

All-Day Header is a Thunderbird MailExtension (manifest v3) whose work is done
by an experiment API, because Thunderbird has no WebExtension API for the
calendar views. There is no bundler: the files are zipped into an `.xpi` as-is.

## Running from source

1. Thunderbird ▸ Tools ▸ Developer Tools ▸ **Debug Add-ons**.
2. **Load Temporary Add-on…** and pick `manifest.json` (or a built `.xpi`).

Temporarily loaded add-ons are always privileged, so this works on official
builds too. It lasts until you quit Thunderbird.

## Building

```sh
./build.sh          # writes dist/tb-all-day-event-header-<version>.xpi
```

The version is read from `manifest.json`. Requires `bash`, `python3` and `zip`.

## Tests

```sh
./test/run.sh
```

Requires Node.js. The tests exercise the patch outside Thunderbird, against
stand-ins for `calIDateTime`, the day columns and the all-day headers:

- `test-covers-whole-day.js`: the routing decision. Partial days, exact
  midnight-to-midnight spans, zero-duration items, tasks with only
  `entryDate`/`dueDate`, events in a different timezone from the view, month
  rollover, and the 23- and 25-hour days around a daylight saving transition.
- `test-routing.js`: where items actually land. Header versus grid per day,
  genuine all-day events still going to every header, removal, selection
  highlighting, the compatibility guard, and that `uninstall` restores the
  prototype exactly.

These cover the patch's logic, not its integration with Thunderbird. To check
that, load it and look at a week view containing a timed multi-day event.

## How it works

Thunderbird's `chrome://calendar/content/calendar-multiday-view.js` decides
between the all-day header and the time grid in `doAddItem`:

```js
if (estart.isDate) {
  this.doResizingHeaderOperation(col.header, () => col.header.addEvent(event));
} else {
  col.column.addEvent(event);
}
```

`isDate` is only true for events explicitly marked "All day". A timed event is
therefore added to the time grid of *every* column it touches, and
`MozCalendarEventColumn.computeEventLayoutInfo` then clamps it to
`[0, MINUTES_IN_DAY]`, which is what produces the full-column bar.

This add-on patches three methods on `MozElements.CalendarMultidayBaseView`,
per window:

| Method | Change |
| --- | --- |
| `doAddItem` | Adds a per-column test: a timed event whose start is at or before the column's midnight and whose end is at or after the next midnight goes to the header, not the grid. |
| `doRemoveItem` | Asks both the header and the grid of each column to drop the item, so a modified event is removed correctly even if its new times would route it elsewhere. |
| `setSelectedItems` | Asks both containers to highlight, so selecting a promoted event from the unifinder still highlights its header chip. |

`calendar-multiday-view.js` is loaded directly by `messenger.xhtml` and exports
its view class as `MozElements.CalendarMultidayBaseView`, so patching the
prototype takes effect immediately on the live `#day-view` and `#week-view`
elements. After patching, each view is asked to `refreshItems(true)` so whatever
is already on screen is re-placed.

Coverage is judged against the day column's *own* midnights in the view's
timezone, so days that are 23 or 25 hours long across a daylight saving
transition come out right.

Promoted chips are made undraggable because
`CalendarHeaderContainer.onDropItem` calls `cal.item.setToAllDay(item, true)`,
which would discard the event's real start and end times.

### Compatibility guard

The calendar views are internal Thunderbird code with no compatibility promise.
The API this patch depends on is byte-identical across Thunderbird 151, 152,
153, 154 and 155, which is where `strict_min_version` comes from.

`install()` checks that every method it relies on is still present, and logs an
error and leaves the prototype untouched if not, so a future refactor makes
this add-on stop working rather than break the calendar.

### Loaders

`src/allday-header-patch.js` is a plain subscript rather than an ES module so
that both loaders can share it via `Services.scriptloader.loadSubScript`:

- `experiments/allDayHeader/implementation.js` loads it from the experiment
  API's `onStartup`, from the add-on's `jar:` URL.
- `autoconfig/loader.js` loads it from AutoConfig, from the `file:` URL in the
  `extensions.calendar-allday-header.root` pref.

Both call the subscript loader with `allowUnsafeURL: true`, because only
`chrome:` and `resource:` URLs are trusted otherwise and the load fails with
`Trying to load untrusted URI`.

### Why experiment APIs restrict installation

Whether an experiment add-on may load comes down to `canUseAPIExperiment()` in
Thunderbird's `Extension.sys.mjs`:

```js
canUseAPIExperiment() {
  return (
    this.type == "extension" &&
    (this.isPrivileged || lazy.AddonSettings.EXPERIMENTS_ENABLED)
  );
}
```

A privileged signature is *not* required if `EXPERIMENTS_ENABLED` is true. That
constant reads `extensions.experiments.enabled` (defaulting to true), but only
on builds where `AppConstants.MOZ_REQUIRE_SIGNING` is false, or which are
Nightly or Developer Edition. On any other build `AddonSettings` hard-codes it
to false, and `ExtensionData.getIsPrivileged` only grants `isPrivileged` to
add-ons that are signed with a privileged certificate (which
addons.thunderbird.net can do), built into the application, or temporarily
installed.

## Reading Thunderbird's source

The patch is written against Thunderbird's own source. To read the code it
patches, extract the calendar files from the application's `omni.ja`
(`.tb155/` is gitignored):

```sh
unzip -o -q -d .tb155 \
  /path/to/Thunderbird.app/Contents/Resources/omni.ja
less .tb155/chrome/calendar/content/calendar-multiday-view.js
```

The interesting parts are `doAddItem`, `doRemoveItem` and `setSelectedItems` on
`CalendarMultidayBaseView`, `computeEventLayoutInfo` on
`MozCalendarEventColumn`, and `addEvent` on `CalendarHeaderContainer`.

## Layout

```
manifest.json                              MailExtension manifest
src/allday-header-patch.js                 the patch; loader-agnostic
experiments/allDayHeader/schema.json       experiment API schema
experiments/allDayHeader/implementation.js WebExtension loader
autoconfig/loader.js                       AutoConfig loader
test/                                      tests
build.sh                                   package as .xpi
```

## CI and releases

- `.github/workflows/build.yml` runs on every push to `main` and every pull
  request. It checks that `manifest.json` and the experiment schema are valid
  JSON and that every file the manifest references exists, syntax-checks the
  JavaScript, runs the tests, builds the `.xpi` and uploads it as a workflow
  artifact.
- `.github/workflows/autorelease.yml` runs when a `vX.Y` or `vX.Y.Z` tag is
  pushed. It checks that the tag matches the `manifest.json` version, runs the
  tests, builds the `.xpi`, and publishes a GitHub release with the `.xpi` plus
  `SHA256SUMS` and `MD5SUMS`.
- Dependabot keeps the GitHub Actions versions up to date.

To cut a release:

```sh
# bump "version" in manifest.json, commit, then
git tag v1.0.1
git push origin v1.0.1
```
