/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/* global ExtensionAPI, Services */

const { ExtensionSupport } = ChromeUtils.importESModule(
  "resource:///modules/ExtensionSupport.sys.mjs"
);

const MESSENGER_WINDOW_URL = "chrome://messenger/content/messenger.xhtml";

// How long to keep waiting for the calendar's custom elements to be defined in
// a freshly opened window before giving up.
const INSTALL_RETRY_DELAY_MS = 250;
const INSTALL_RETRY_LIMIT = 40;

// eslint-disable-next-line no-unused-vars
var allDayHeader = class extends ExtensionAPI {
  #patch = null;
  #listenerId = null;
  #patchedWindows = new Set();
  #pendingTimers = new Map();

  onStartup() {
    // The core patch is a plain subscript rather than an ES module so that the
    // AutoConfig loader in autoconfig/loader.js can share it.
    //
    // `allowUnsafeURL` is required: the add-on's root is a jar: URL inside the
    // profile, which the subscript loader otherwise rejects with "Trying to
    // load untrusted URI". This is the same call Thunderbird uses to load this
    // very file (see SchemaAPIManager.loadModule in ExtensionCommon.sys.mjs).
    const scope = {};
    Services.scriptloader.loadSubScriptWithOptions(
      this.extension.rootURI.resolve("src/allday-header-patch.js"),
      { target: scope, allowUnsafeURL: true }
    );
    this.#patch = scope.AllDayHeaderPatch;

    this.#listenerId = `${this.extension.id}-allday-header`;
    ExtensionSupport.registerWindowListener(this.#listenerId, {
      chromeURLs: [MESSENGER_WINDOW_URL],
      onLoadWindow: win => this.#onLoadWindow(win),
      onUnloadWindow: win => this.#onUnloadWindow(win),
    });
  }

  onShutdown(isAppShutdown) {
    if (this.#listenerId) {
      ExtensionSupport.unregisterWindowListener(this.#listenerId);
      this.#listenerId = null;
    }

    for (const [win, timer] of this.#pendingTimers) {
      win.clearTimeout(timer);
    }
    this.#pendingTimers.clear();

    if (isAppShutdown) {
      // Nothing to tidy up, and touching the views now would be wasted work.
      return;
    }

    for (const win of this.#patchedWindows) {
      this.#patch.uninstall(win);
    }
    this.#patchedWindows.clear();
    this.#patch = null;
  }

  getAPI() {
    // The patch installs itself from onStartup, so the only thing worth
    // exposing to the WebExtension side is a diagnostic.
    return {
      allDayHeader: {
        isActive: async () => this.#patchedWindows.size > 0,
      },
    };
  }

  #onLoadWindow(win) {
    if (win.document.readyState == "complete") {
      this.#tryInstall(win, 0);
      return;
    }
    win.addEventListener("load", () => this.#tryInstall(win, 0), {
      once: true,
    });
  }

  #onUnloadWindow(win) {
    const timer = this.#pendingTimers.get(win);
    if (timer) {
      win.clearTimeout(timer);
      this.#pendingTimers.delete(win);
    }
    // The window is going away, so there is no point restoring its prototype.
    this.#patchedWindows.delete(win);
  }

  /**
   * Install the patch, retrying while the window's calendar scripts are still
   * being evaluated.
   *
   * @param {Window} win - A messenger window.
   * @param {number} attempt - How many attempts have already been made.
   */
  #tryInstall(win, attempt) {
    this.#pendingTimers.delete(win);
    if (win.closed || !this.#patch) {
      return;
    }

    if (this.#patch.install(win)) {
      this.#patchedWindows.add(win);
      return;
    }

    if (attempt >= INSTALL_RETRY_LIMIT) {
      console.error(
        "allday-header: MozElements.CalendarMultidayBaseView never appeared; " +
          "the day and week views were left unpatched."
      );
      return;
    }

    this.#pendingTimers.set(
      win,
      win.setTimeout(
        () => this.#tryInstall(win, attempt + 1),
        INSTALL_RETRY_DELAY_MS
      )
    );
  }
};
