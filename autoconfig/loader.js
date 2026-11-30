/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/**
 * AutoConfig loader for the all-day header patch.
 *
 * An unsigned add-on that uses `experiment_apis` is only granted privilege
 * when it is loaded *temporarily* (see `ExtensionData.getIsPrivileged` in
 * Thunderbird's Extension.sys.mjs), which means the WebExtension build of this
 * patch does not survive a restart unless it is signed with a privileged
 * certificate. AutoConfig runs privileged JavaScript at every startup without
 * needing any signature, so it is the practical way to keep the patch loaded.
 *
 * Expects the pref `extensions.calendar-allday-header.root` to hold a
 * directory URL for this repository, with a trailing slash. See README.md for
 * the mozilla.cfg snippet and the nixpkgs `extraPrefs` wiring.
 */

/* global Services */

"use strict";

(() => {
  const ROOT_PREF = "extensions.calendar-allday-header.root";
  const MESSENGER_WINDOW_URL = "chrome://messenger/content/messenger.xhtml";
  const INSTALL_RETRY_DELAY_MS = 250;
  const INSTALL_RETRY_LIMIT = 40;

  const root = Services.prefs.getCharPref(ROOT_PREF, "");
  if (!root) {
    console.error(
      `allday-header: ${ROOT_PREF} is not set, so the patch cannot be loaded.`
    );
    return;
  }

  // `allowUnsafeURL` is required for a file: URL; without it the subscript
  // loader rejects anything that is not a chrome: or resource: URL with
  // "Trying to load untrusted URI".
  const scope = {};
  Services.scriptloader.loadSubScriptWithOptions(
    `${root}src/allday-header-patch.js`,
    { target: scope, allowUnsafeURL: true }
  );
  const patch = scope.AllDayHeaderPatch;

  /**
   * Install the patch, retrying while the window's calendar scripts are still
   * being evaluated.
   *
   * @param {Window} win - A messenger window.
   * @param {number} attempt - How many attempts have already been made.
   */
  function tryInstall(win, attempt) {
    if (win.closed) {
      return;
    }
    if (patch.install(win)) {
      return;
    }
    if (attempt >= INSTALL_RETRY_LIMIT) {
      console.error(
        "allday-header: MozElements.CalendarMultidayBaseView never appeared; " +
          "the day and week views were left unpatched."
      );
      return;
    }
    win.setTimeout(() => tryInstall(win, attempt + 1), INSTALL_RETRY_DELAY_MS);
  }

  Services.obs.addObserver(
    {
      observe(subject) {
        const win = subject;
        win.addEventListener(
          "load",
          () => {
            if (win.document.location.href == MESSENGER_WINDOW_URL) {
              tryInstall(win, 0);
            }
          },
          { once: true }
        );
      },
    },
    "domwindowopened"
  );

  // Catch any messenger window that opened before this ran.
  const windows = Services.wm.getEnumerator("mail:3pane");
  while (windows.hasMoreElements()) {
    tryInstall(windows.getNext(), 0);
  }
})();
