"""Validate Manifest V3 resources and create an installable extension archive."""
import glob
import json
from pathlib import Path
import re
import zipfile

root = Path.cwd()
manifest = json.loads((root / "manifest.json").read_text())
assert manifest["manifest_version"] == 3, "Expected Manifest V3"
# Semantic versioning: "version" is MAJOR.MINOR.PATCH (browsers accept only
# numbers there); a pre-release names itself in "version_name", for example
# 1.6.0-beta.1, and keeps "version" at the release it leads to.
version = manifest["version"]
NUMBER = r"(?:0|[1-9][0-9]{0,4})"
assert re.fullmatch(rf"{NUMBER}\.{NUMBER}\.{NUMBER}", version), f"version must be MAJOR.MINOR.PATCH, got {version!r}"
parts = [int(x) for x in version.split(".")]
assert all(x <= 65535 for x in parts), "Version parts must be at most 65535"
assert any(parts), "Version must be nonzero"
if "version_name" in manifest:
    name = manifest["version_name"]
    assert re.fullmatch(re.escape(version) + r"-(?:beta|rc)\.[1-9][0-9]*", name), f"version_name must be {version}-beta.N or {version}-rc.N, got {name!r}"
resources = {"manifest.json"}
references = list(manifest.get("icons", {}).values())
for script in manifest.get("content_scripts", []):
    references += script.get("js", []) + script.get("css", [])
for group in manifest.get("web_accessible_resources", []):
    references += group.get("resources", [])
action = manifest.get("action", {})
icons = action.get("default_icon", {})
references += list(icons.values()) if isinstance(icons, dict) else [icons]
if action.get("default_popup"):
    references.append(action["default_popup"])
background = manifest.get("background", {})
if background.get("service_worker"):
    references.append(background["service_worker"])
references += background.get("scripts", [])
# Content scripts are registered at runtime from the background script's
# `js: [...]` lists, so the manifest does not name them. Package those too.
for worker in [background.get("service_worker")] + background.get("scripts", []):
    if worker:
        for js_list in re.findall(r"(?:js|css):\s*\[([^\]]*)\]", (root / worker).read_text()):
            references += re.findall(r'"([^"]+\.(?:js|css))"', js_list)
# The options page is HTML: package it together with the files it loads.
options_page = manifest.get("options_ui", {}).get("page")
if options_page:
    references.append(options_page)
    html = (root / options_page).read_text()
    references += [r for r in re.findall(r'(?:src|href)="([^"#?:]+)"', html)]
# The site list is fetched at runtime by the options page and the workers.
if manifest.get("optional_host_permissions"):
    references += ["sites.json", "placements.json"]
for reference in references:
    assert not Path(reference).is_absolute() and ".." not in Path(reference).parts, reference
    matches = [Path(p) for p in glob.glob(reference) if Path(p).is_file()]
    assert matches, f"Missing manifest resource: {reference}"
    resources.update(str(p) for p in matches)
Path("dist").mkdir(exist_ok=True)
with zipfile.ZipFile("dist/444hu_comments.zip", "w", zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(resources):
        archive.write(path, path)
print(f"Packaged {len(resources)} validated files")
