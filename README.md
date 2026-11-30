# All-Day Header for Multi-Day Events

A Thunderbird add-on that stops timed multi-day calendar events from painting a
bar down the entire day column, and shows them in the day's all-day header
instead, but only on the days they actually cover from end to end.

## The problem

Create an event from Tuesday 12:00 to Thursday 19:00 without ticking "All day",
then look at the week view. Wednesday gets a bar filling the whole column, top
to bottom, hiding everything behind it. Wednesday *is* entirely occupied, so
there is no time information in that bar at all. It is just noise.

## Features

```
            before                              after
      Tue      Wed      Thu             Tue      Wed      Thu
hdr:  ·        ·        ·          hdr:  ·      [Event]     ·
     -------------------------          -------------------------
09    ·        ▓▓▓▓     ·           09    ·        ·        ·
12   ┌────┐    ▓▓▓▓    ┌────┐       12   ┌────┐    ·       ┌────┐
15   │Evt │    ▓▓▓▓    │Evt │       15   │Evt │    ·       │Evt │
19   │    │    ▓▓▓▓    └────┘       19   │    │    ·       └────┘
23   └────┘    ▓▓▓▓     ·           23   └────┘    ·        ·
```

- **Fully covered days move to the header.** Wednesday moves to the all-day
  header. Tuesday and Thursday keep their partial bars, so the real start and
  end times stay visible where they mean something.
- **Looks native.** A promoted event is rendered by exactly the same code that
  renders a genuine all-day event, so its chip looks identical.
- **Selection still works.** Selecting a promoted event (for example from the
  event list) highlights its chip in the header.
- **Daylight saving aware.** Coverage is judged against each day's own
  midnights in your calendar's timezone, so the 23- and 25-hour days around a
  daylight saving transition come out right.
- **Fails safe.** If a future Thunderbird changes the calendar code this add-on
  relies on, it logs an error and does nothing rather than breaking your
  calendar.

Only the day and week views are affected. The month and multiweek views already
show one chip per day and never had the problem.

## Compatibility

Tested on Thunderbird 151 through 155. Earlier versions, including the 128 and
140 ESRs, are untested and not supported.

## Installation

This add-on needs Thunderbird's *experiment APIs*, because Thunderbird has no
regular add-on API for the calendar views. Whether Thunderbird allows a normal,
permanent install of such an add-on depends on how your copy of Thunderbird was
built.

### Builds with add-on signing turned off

This covers most Linux distribution packages, nixpkgs, and unbranded and
Nightly builds.

1. Download the latest `tb-all-day-event-header-<version>.xpi` from the
   [Releases page](https://github.com/daylamtayari/tb-all-day-event-header/releases/latest).
2. In Thunderbird open ☰ ▸ **Add-ons and Themes**.
3. Click the gear icon ▸ **Install Add-on From File…** and pick the downloaded
   `.xpi`.

It keeps working across restarts. If it installs but does nothing, open
Settings ▸ General ▸ **Config Editor…** and check that
`extensions.experiments.enabled` is `true`.

### Official Mozilla builds

Official builds (from thunderbird.net) only allow experiment add-ons that are
signed with a privileged certificate, built into the application, or loaded
temporarily. You have two options.

**Load it temporarily each session.**

1. Download the `.xpi` from the
   [Releases page](https://github.com/daylamtayari/tb-all-day-event-header/releases/latest).
2. Tools ▸ Developer Tools ▸ **Debug Add-ons**.
3. **Load Temporary Add-on…** and pick the `.xpi`.

This lasts until you quit Thunderbird.

**Or load it at every startup with AutoConfig.** `autoconfig/loader.js`
applies the same patch through Thunderbird's AutoConfig mechanism, which runs at
every startup and needs no signature at all.

1. Clone or download this repository somewhere permanent.
2. Create `mozilla.cfg` in Thunderbird's application directory (its first line
   must be a comment):

   ```js
   // AutoConfig
   (() => {
     const root = "file:///absolute/path/to/tb-all-day-event-header/";
     pref("extensions.calendar-allday-header.root", root);
     Services.scriptloader.loadSubScript(root + "autoconfig/loader.js", this);
   })();
   ```

3. Point Thunderbird at it by setting `general.config.filename` to
   `mozilla.cfg` and `general.config.obscure_value` to `0` in a file under
   `defaults/pref/` in the application directory.
4. Restart Thunderbird.

If the loader reports that `Services.scriptloader` is unavailable, the
AutoConfig sandbox is in the way: also set `general.config.sandbox_enabled` to
`false` as a default pref (it cannot be set from `mozilla.cfg` itself).

### Which build do I have?

```sh
unzip -p /path/to/Thunderbird.app/Contents/Resources/omni.ja \
  modules/AppConstants.sys.mjs | grep -o 'MOZ_REQUIRE_SIGNING:[^,]*'
```

`MOZ_REQUIRE_SIGNING: false` means signing is off and the normal install works.
On Linux, `omni.ja` is in the Thunderbird install directory (for example
`/usr/lib/thunderbird/omni.ja`).

### nixpkgs

nixpkgs builds have signing off, so the plain `.xpi` install above is all you
need. If you prefer a declarative setup with AutoConfig, the nixpkgs wrapper
already sets `general.config.filename` and `general.config.obscure_value` and
writes `mozilla.cfg` from its `extraPrefs` argument:

```nix
(thunderbird.override {
  extraPrefs = ''
    (() => {
      const root = "file:///path/to/tb-all-day-event-header/";
      pref("extensions.calendar-allday-header.root", root);
      Services.scriptloader.loadSubScript(root + "autoconfig/loader.js", this);
    })();
  '';
})
```

Keep the checkout outside the store so you can edit it without a rebuild, or put
it in the store and point `root` at that path. `general.config.sandbox_enabled`
can be set through the wrapper's `extraPrefsFiles` if needed.

### Updating

Install the newer `.xpi` the same way. Replacing the `.xpi` in place is also
enough; Thunderbird picks up the change on restart.

## Troubleshooting

Everything this add-on does happens at startup and in the calendar views, so
the Error Console (Tools ▸ Developer Tools ▸ Error Console) is where problems
show up. Its messages are prefixed `allday-header:`.

| Symptom | Cause |
| --- | --- |
| `Using experimental APIs requires a privileged add-on` | Your Thunderbird build does not allow experiment add-ons to be installed permanently. See [Official Mozilla builds](#official-mozilla-builds). |
| `MozElements.CalendarMultidayBaseView never appeared` | The calendar did not load in that window within 10 seconds. The calendar may be disabled. |
| `this Thunderbird's calendar view is missing …` | Your Thunderbird's calendar code has changed in a way this add-on does not recognise. Nothing was patched and your calendar works as normal. |
| Add-on is active, no errors, bars unchanged | Look for `allday-header: patched the day and week views`, logged once per window on success. If it is absent the patch never installed; if it is present the event genuinely does not cover a whole day. |

## Known limitations

- **Promoted chips cannot be dragged.** Dragging a chip in the all-day header
  turns the event into a real all-day event, which would discard its actual
  start and end times. Dragging is therefore disabled on promoted chips; drag
  the event's bar in the time grid on its first or last day instead. Genuine
  all-day chips are unaffected.
- A timed event that runs exactly midnight to midnight on a single day is also
  promoted. It does occupy the whole day, so this seems right, but it is a
  behaviour change beyond the multi-day case.
- Only the day and week views are changed.

## Development

See [DEV.md](DEV.md) for how the patch works, running from source, tests and
project layout.

## License

Released into the public domain under [The Unlicense](LICENSE).

## AI Disclosure

This project was designed and tested by humans but all code was generated by Claude Fable 5.1 and Opus 5.5.
