// Update check for copies installed by hand (unpacked folder or downloaded
// ZIP). No store updates those, so the extension asks GitHub's public release
// list whether a newer version exists, marks the toolbar icon and lets the
// options page explain how to update. Shared by the background worker and the
// options page; it sends nothing about the user, it only reads the list.
(function () {
  var REPO = "gszigethy/444hu_comments";
  var RELEASES_API =
    "https://api.github.com/repos/" + REPO + "/releases?per_page=30";
  var RELEASES_PAGE = "https://github.com/" + REPO + "/releases";
  var RESULT_KEY = "updateCheck"; // last answer, see check()
  var ENABLED_KEY = "updateCheckEnabled"; // false switches the check off
  var ALARM = "444hsz-update-check";
  var PERIOD_MINUTES = 12 * 60;
  var TITLE = "444hsz – beállítások";
  // Order of the same MAJOR.MINOR.PATCH: beta < rc < final.
  var STAGES = { beta: 1, rc: 2 };
  var FINAL = 3;

  // "1.6.0", "v1.6.0-beta.2", and the old four-part "1.5.0.0" / "1.4.0.27".
  // Anything else (such as the old "v1.5.0.0-b3" tags) is not a version.
  function parse(text) {
    var match =
      /^v?(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?(?:-(beta|rc)\.([1-9]\d*))?$/.exec(
        String(text || "").trim(),
      );
    if (!match) return null;
    return {
      parts: [+match[1], +match[2], +match[3], +(match[4] || 0)],
      stage: match[5] ? STAGES[match[5]] : FINAL,
      number: match[6] ? +match[6] : 0,
      prerelease: !!match[5],
    };
  }

  function compare(a, b) {
    for (var i = 0; i < a.parts.length; i++) {
      if (a.parts[i] !== b.parts[i]) return a.parts[i] - b.parts[i];
    }
    if (a.stage !== b.stage) return a.stage - b.stage;
    return a.number - b.number;
  }

  // What the user runs: the pre-release name if there is one (Chrome keeps
  // version_name; Firefox drops it, so a beta there reads as its release).
  function installedVersion(manifest) {
    return manifest.version_name || manifest.version;
  }

  // The release's ZIP: a download through the asset URL is what GitHub counts.
  function zipAsset(release) {
    var assets = Array.isArray(release.assets) ? release.assets : [];
    var zip = assets.filter(function (asset) {
      return /\.zip$/i.test(asset.name || "") && asset.browser_download_url;
    })[0];
    return zip ? zip.browser_download_url : null;
  }

  // The newest release newer than `current`. Pre-releases are offered only
  // to someone who already runs one; drafts and unparsable tags never.
  function newest(releases, current) {
    var installed = parse(current);
    if (!installed || !Array.isArray(releases)) return null;
    var best = null;
    releases.forEach(function (release) {
      var version = release && !release.draft && parse(release.tag_name);
      if (!version) return;
      if ((version.prerelease || release.prerelease) && !installed.prerelease)
        return;
      if (compare(version, installed) <= 0) return;
      if (best && compare(version, best.parsed) <= 0) return;
      best = { parsed: version, release: release };
    });
    if (!best) return null;
    var url = best.release.html_url || RELEASES_PAGE;
    return {
      version: best.release.tag_name.replace(/^v/, ""),
      url: url,
      download: zipAsset(best.release) || url,
    };
  }

  async function isEnabled(chrome) {
    var stored = await chrome.storage.local.get(ENABLED_KEY);
    return stored[ENABLED_KEY] !== false;
  }

  async function setEnabled(chrome, enabled) {
    await chrome.storage.local.set({ [ENABLED_KEY]: !!enabled });
  }

  // The stored answer, only if it is about the version installed now: after
  // a manual update an old "update available" must not linger.
  async function lastResult(chrome) {
    var result = (await chrome.storage.local.get(RESULT_KEY))[RESULT_KEY];
    var current = installedVersion(chrome.runtime.getManifest());
    return result && result.current === current ? result : null;
  }

  async function showBadge(chrome, latest) {
    var action = chrome.action;
    await action.setBadgeText({ text: latest ? "↑" : "" });
    if (latest) {
      await action.setBadgeBackgroundColor({ color: "#d93025" });
      if (action.setBadgeTextColor)
        await action.setBadgeTextColor({ color: "#ffffff" });
    }
    await action.setTitle({
      title: latest ? "444hsz – új verzió: v" + latest.version : TITLE,
    });
  }

  // Asks GitHub, stores { current, latest, checkedAt, error } and sets the
  // icon. A failed request keeps the last known update, so a network hiccup
  // does not hide it. Store installs (update_url) are updated by the store.
  async function check(chrome, fetchFn) {
    var manifest = chrome.runtime.getManifest();
    if (manifest.update_url || !(await isEnabled(chrome))) {
      await chrome.storage.local.remove(RESULT_KEY);
      await showBadge(chrome, null);
      return null;
    }
    var current = installedVersion(manifest);
    var result = { current: current, latest: null, checkedAt: Date.now() };
    try {
      var response = await fetchFn(RELEASES_API, {
        headers: { Accept: "application/vnd.github+json" },
        cache: "no-store",
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      result.latest = newest(await response.json(), current);
    } catch (error) {
      var previous = await lastResult(chrome);
      result.latest = previous ? previous.latest : null;
      result.error = error.message || String(error);
    }
    await chrome.storage.local.set({ [RESULT_KEY]: result });
    await showBadge(chrome, result.latest);
    return result;
  }

  var api = {
    ALARM: ALARM,
    PERIOD_MINUTES: PERIOD_MINUTES,
    RELEASES_API: RELEASES_API,
    RELEASES_PAGE: RELEASES_PAGE,
    parse: parse,
    compare: compare,
    installedVersion: installedVersion,
    newest: newest,
    isEnabled: isEnabled,
    setEnabled: setEnabled,
    lastResult: lastResult,
    check: check,
  };
  globalThis.Hsz444Update = api;
  if (typeof module !== "undefined") module.exports = api;
})();
