import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import sites from "../444hsz_sites.js";

const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const list = JSON.parse(readFileSync("sites.json", "utf8")).sites;
const expected = sites.supportedSites(list).map(sites.originPattern).sort();
const hint = `Expected patterns (copy into manifest.json):\n${JSON.stringify(expected, null, 2)}`;

// The import reads 444hsz.com for a moment; it is not a site the extension runs on.
const IMPORT_ORIGIN = "https://444hsz.com/*";

test("optional host permissions are the supported sites plus the import origin", () => {
  assert.deepEqual(
    [...manifest.optional_host_permissions].sort(),
    [...expected, IMPORT_ORIGIN].sort(),
    hint,
  );
});

test("the version follows semantic versioning", () => {
  assert.match(manifest.version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  if (manifest.version_name !== undefined) {
    assert.ok(
      manifest.version_name.startsWith(manifest.version + "-"),
      "version_name must be the version plus a pre-release suffix",
    );
    assert.match(manifest.version_name, /-(beta|rc)\.[1-9]\d*$/);
  }
});

test("nothing is granted at install time", () => {
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.content_scripts, undefined);
  // alarms and storage carry the update check; neither shows a browser warning.
  assert.deepEqual(manifest.permissions, ["alarms", "scripting", "storage"]);
});

test("page resources are web accessible on the same sites, including the site list", () => {
  const [group] = manifest.web_accessible_resources;
  assert.deepEqual([...group.matches].sort(), expected, hint);
  assert.ok(group.resources.includes("sites.json"));
  assert.ok(group.resources.includes("444hsz_multisite_inject.js"));
});

test("the options page and both background styles are declared", () => {
  assert.equal(manifest.options_ui.page, "options.html");
  assert.equal(manifest.options_ui.open_in_tab, true);
  assert.equal(manifest.background.service_worker, "background.js");
  assert.deepEqual(manifest.background.scripts, [
    "444hsz_sites.js",
    "444hsz_update.js",
    "background.js",
  ]);
});
