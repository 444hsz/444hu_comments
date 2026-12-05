"""Exercise CI utilities as subprocesses against isolated repositories."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]


class PackagingTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.manifest = {"manifest_version": 3, "version": "1.2.3", "content_scripts": [{"js": ["loader.js"]}], "web_accessible_resources": [{"resources": ["images/*.svg"]}]}
        (self.root / "loader.js").write_text("// extension")
        (self.root / "images").mkdir()
        (self.root / "images/icon.svg").write_text("<svg/>")
        (self.root / "private.txt").write_text("not a release asset")

    def package(self):
        (self.root / "manifest.json").write_text(json.dumps(self.manifest))
        return subprocess.run([sys.executable, str(ROOT / ".github/ci/package_extension.py")], cwd=self.root, capture_output=True, text=True)

    def test_archive_contains_only_declared_resources(self):
        result = self.package()
        self.assertEqual(result.returncode, 0, result.stderr)
        with zipfile.ZipFile(self.root / "dist/444hu_comments.zip") as archive:
            self.assertEqual(set(archive.namelist()), {"manifest.json", "loader.js", "images/icon.svg"})
            self.assertIsNone(archive.testzip())

    def test_options_page_background_and_site_list_are_packaged(self):
        self.manifest["background"] = {"service_worker": "worker.js", "scripts": ["lib.js", "worker.js"]}
        self.manifest["options_ui"] = {"page": "options.html"}
        self.manifest["optional_host_permissions"] = ["*://*.example.com/*"]
        for name in ["lib.js", "options.js", "options.css", "sites.json", "placements.json", "registered.js"]:
            (self.root / name).write_text("x")
        (self.root / "worker.js").write_text('register({ id: "a", js: ["lib.js", "registered.js"] });')
        (self.root / "options.html").write_text('<link rel="stylesheet" href="options.css"><script src="options.js"></script><script src="lib.js"></script>')
        result = self.package()
        self.assertEqual(result.returncode, 0, result.stderr)
        with zipfile.ZipFile(self.root / "dist/444hu_comments.zip") as archive:
            self.assertTrue({"worker.js", "lib.js", "options.html", "options.js", "options.css", "sites.json", "placements.json", "registered.js"} <= set(archive.namelist()))
            self.assertNotIn("private.txt", archive.namelist())

    def test_missing_site_list_fails_when_sites_are_optional(self):
        self.manifest["optional_host_permissions"] = ["*://*.example.com/*"]
        self.assertNotEqual(self.package().returncode, 0)

    def test_missing_asset_fails(self):
        (self.root / "loader.js").unlink()
        self.assertNotEqual(self.package().returncode, 0)

    def test_path_traversal_fails(self):
        self.manifest["content_scripts"][0]["js"] = ["../outside.js"]
        self.assertNotEqual(self.package().returncode, 0)

    def test_invalid_versions_fail(self):
        for version in ["0", "0.0.0", "01.2.3", "1.2", "1.5.0.0", "65536.0.0", "1.2.3-beta.1", "1.beta"]:
            with self.subTest(version=version):
                self.manifest["version"] = version
                self.assertNotEqual(self.package().returncode, 0)

    def test_prerelease_version_name_is_accepted(self):
        for name in ["1.2.3-beta.1", "1.2.3-rc.2"]:
            with self.subTest(version_name=name):
                self.manifest["version_name"] = name
                result = self.package()
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_invalid_version_name_fails(self):
        for name in ["1.2.3", "1.2.4-beta.1", "1.2.3-beta", "1.2.3-beta.0", "1.2.3-alpha.1", "v1.2.3-beta.1"]:
            with self.subTest(version_name=name):
                self.manifest["version_name"] = name
                self.assertNotEqual(self.package().returncode, 0)


class LintBaselineTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.git("init", "-q")
        self.write_findings([{"ruleId": "example-rule", "message": "Existing defect", "line": 1}])
        self.git("add", ".")
        self.git("-c", "user.name=CI test", "-c", "user.email=ci@example.invalid", "commit", "-qm", "baseline")
        self.base = self.git("rev-parse", "HEAD").stdout.strip()
        self.linter = self.root / "fake_linter.py"
        self.linter.write_text('import json\nfrom pathlib import Path\nprint(json.dumps([{"filePath": str(Path.cwd()/"app.js"), "messages": json.loads(Path("findings.json").read_text())}]))\n')

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.root, check=True, capture_output=True, text=True)

    def write_findings(self, messages):
        (self.root / "findings.json").write_text(json.dumps(messages))

    def lint(self):
        return subprocess.run([sys.executable, str(ROOT / ".github/ci/lint_baseline.py"), "eslint", sys.executable, str(self.linter)], cwd=self.root, env={**os.environ, "QUALITY_BASE": self.base}, capture_output=True, text=True)

    def test_line_shift_is_not_a_new_defect(self):
        self.write_findings([{"ruleId": "example-rule", "message": "Existing defect", "line": 99}])
        result = self.lint()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("new: 0", result.stdout)

    def test_additional_occurrence_fails(self):
        message = {"ruleId": "example-rule", "message": "Existing defect"}
        self.write_findings([message, message])
        self.assertEqual(self.lint().returncode, 1)
        self.assertEqual(len(self.git("worktree", "list", "--porcelain").stdout.split("worktree ")) - 1, 1)

    def test_removed_defect_passes(self):
        self.write_findings([])
        self.assertEqual(self.lint().returncode, 0)

    def test_linter_crash_fails_closed_and_removes_worktree(self):
        self.linter.write_text('import sys\nsys.exit(2)\n')
        self.assertNotEqual(self.lint().returncode, 0)
