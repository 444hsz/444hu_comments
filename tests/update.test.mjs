// Loose deepEqual: results come from another vm realm, so prototypes differ.
import assert from "node:assert";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createContext, Script } from "node:vm";

import {
  createChromeStub,
  fetchSites,
  release,
} from "./helpers/chrome_stub.mjs";

async function loadUpdate() {
  const context = createContext({ console });
  const path = new URL("../444hsz_update.js", import.meta.url);
  new Script(await readFile(path, "utf8"), {
    filename: path.pathname,
  }).runInContext(context);
  return context.Hsz444Update;
}

const Update = await loadUpdate();

test("versions sort by semver, the old four-part ones included", () => {
  const ordered = [
    "1.4.0.27",
    "1.5.0",
    "1.5.1",
    "1.6.0-beta.1",
    "1.6.0-beta.2",
    "1.6.0-beta.10",
    "1.6.0-rc.1",
    "v1.6.0",
    "1.10.0",
  ];
  for (let i = 1; i < ordered.length; i++) {
    const [a, b] = [Update.parse(ordered[i - 1]), Update.parse(ordered[i])];
    assert.ok(Update.compare(a, b) < 0, `${ordered[i - 1]} < ${ordered[i]}`);
  }
  assert.equal(
    Update.compare(Update.parse("1.5.0.0"), Update.parse("1.5.0")),
    0,
  );
});

test("anything else is not a version", () => {
  for (const text of [
    "v1.5.0.0-b3",
    "1.6",
    "1.6.0-beta",
    "1.6.0-beta.0",
    "1.6.0-alpha.1",
    "",
    null,
    undefined,
  ]) {
    assert.equal(Update.parse(text), null, String(text));
  }
});

test("the installed version is version_name when the manifest has one", () => {
  assert.equal(Update.installedVersion({ version: "1.6.0" }), "1.6.0");
  assert.equal(
    Update.installedVersion({ version: "1.6.0", version_name: "1.6.0-beta.1" }),
    "1.6.0-beta.1",
  );
});

test("a final release user is offered the newest final release only", () => {
  const releases = [
    release("v1.7.0-beta.1"),
    release("v1.6.0"),
    release("v1.6.1", { draft: true }),
    release("v1.5.0.0-b3", { prerelease: true }),
    release("v1.5.1"),
    release("v1.8.0", { prerelease: true }),
  ];
  assert.deepEqual(Update.newest(releases, "1.5.1"), {
    version: "1.6.0",
    url: "https://github.com/gszigethy/444hu_comments/releases/tag/v1.6.0",
    download:
      "https://github.com/gszigethy/444hu_comments/releases/download/v1.6.0/444hu_comments-v1.6.0.zip",
  });
  assert.equal(Update.newest(releases, "1.6.0"), null);
});

test("a pre-release user is offered newer pre-releases and the final release", () => {
  const releases = [release("v1.6.0-beta.2"), release("v1.6.0-beta.1")];
  assert.equal(Update.newest(releases, "1.6.0-beta.1").version, "1.6.0-beta.2");
  releases.push(release("v1.6.0"));
  assert.equal(Update.newest(releases, "1.6.0-beta.2").version, "1.6.0");
});

test("unusable input finds nothing; a release without a page links the list", () => {
  assert.equal(Update.newest({ message: "rate limited" }, "1.5.0"), null);
  assert.equal(Update.newest([release("v2.0.0")], "dev"), null);
  assert.equal(Update.newest([null], "1.5.0"), null);
  const bare = Update.newest([{ tag_name: "v2.0.0" }], "1.5.0");
  assert.equal(bare.url, Update.RELEASES_PAGE);
  assert.equal(bare.download, Update.RELEASES_PAGE);
  const noZip = Update.newest(
    [
      release("v2.0.0", {
        assets: [{ name: "notes.txt", browser_download_url: "x" }],
      }),
    ],
    "1.5.0",
  );
  assert.equal(noZip.download, noZip.url);
});

async function checkWith(options = {}) {
  const stub = createChromeStub(options);
  let fetched = 0;
  const fetchReleases = fetchSites({}, options.releases ?? []);
  const result = await Update.check(stub.chrome, (url, init) => {
    fetched++;
    return fetchReleases(url, init);
  });
  return { ...stub, result, fetched };
}

test("a newer release is stored and marks the icon", async () => {
  const { result, state } = await checkWith({
    manifest: { version: "1.5.1" },
    releases: [release("v1.6.0")],
  });
  assert.equal(result.current, "1.5.1");
  assert.equal(result.latest.version, "1.6.0");
  assert.equal(state.stored.updateCheck.latest.version, "1.6.0");
  assert.equal(state.badge.text, "↑");
  assert.equal(state.badge.textColor, "#ffffff");
  assert.equal(state.badge.title, "444hsz – új verzió: v1.6.0");
});

test("up to date clears the icon", async () => {
  const { result, state } = await checkWith({
    manifest: { version: "1.6.0" },
    releases: [release("v1.6.0")],
    stored: { updateCheck: { current: "1.5.1", latest: { version: "1.6.0" } } },
  });
  assert.equal(result.latest, null);
  assert.equal(state.badge.text, "");
  assert.equal(state.badge.title, "444hsz – beállítások");
});

test("switched off or installed from a store: no request, nothing shown", async () => {
  for (const options of [
    {
      stored: { updateCheckEnabled: false, updateCheck: { current: "1.5.0" } },
    },
    { manifest: { version: "1.5.0", update_url: "https://store.invalid/" } },
  ]) {
    const { result, state, fetched } = await checkWith({
      ...options,
      releases: [release("v9.0.0")],
    });
    assert.equal(result, null);
    assert.equal(fetched, 0);
    assert.equal(state.stored.updateCheck, undefined);
    assert.equal(state.badge.text, "");
  }
});

test("a failed request keeps the known update for the same version", async () => {
  const known = { current: "1.5.1", latest: { version: "1.6.0", url: "u" } };
  const { result, state } = await checkWith({
    manifest: { version: "1.5.1" },
    releases: 403,
    stored: { updateCheck: known },
  });
  assert.equal(result.error, "HTTP 403");
  assert.equal(result.latest.version, "1.6.0");
  assert.equal(state.badge.text, "↑");
});

test("a failed request forgets an update that was for another version", async () => {
  const { result, state } = await checkWith({
    manifest: { version: "1.6.0" },
    releases: new Error("offline"),
    stored: { updateCheck: { current: "1.5.1", latest: { version: "1.6.0" } } },
  });
  assert.equal(result.error, "offline");
  assert.equal(result.latest, null);
  assert.equal(state.badge.text, "");
});

test("browsers without a badge text colour still get the badge", async () => {
  const stub = createChromeStub({ manifest: { version: "1.5.1" } });
  delete stub.chrome.action.setBadgeTextColor;
  await Update.check(stub.chrome, fetchSites({}, [release("v1.6.0")]));
  assert.equal(stub.state.badge.text, "↑");
  assert.equal(stub.state.badge.textColor, undefined);
});

test("the switch is stored and on by default", async () => {
  const { chrome } = createChromeStub();
  assert.equal(await Update.isEnabled(chrome), true);
  await Update.setEnabled(chrome, false);
  assert.equal(await Update.isEnabled(chrome), false);
  await Update.setEnabled(chrome, true);
  assert.equal(await Update.isEnabled(chrome), true);
});
