"""The commit and digest of the build in the settings, and scripts/verify-build.py."""

import json
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import expect

from helpers import URL

ROOT = Path(__file__).resolve().parent.parent


def verify(source):
    return subprocess.run(
        [sys.executable, "-I", str(ROOT / "scripts" / "verify-build.py"), source],
        capture_output=True,
        text=True,
        check=False,
    )


def test_settings_show_the_digest_of_the_served_files(web):
    page = web.page
    result = verify(URL)
    assert result.returncode == 0, result.stderr
    digest = result.stdout.split("digest: ")[1].strip()
    commit = json.loads((ROOT / "web" / "dist" / "build.json").read_text())["commit"]

    page.get_by_role("button", name="Settings").first.click()
    info = page.locator(".settings .build-info")
    expect(info).to_contain_text(digest)
    expect(info).to_contain_text(commit)


def test_settings_link_the_third_party_licenses(web):
    page = web.page
    page.get_by_role("button", name="Settings").first.click()
    with page.context.expect_page() as opened:
        page.get_by_role("link", name="Licenses of included software").click()
    licenses = opened.value
    text = licenses.locator("body").inner_text()
    for package in ("@vue/runtime-core", "jsqr", "vite", "rolldown", "Rust standard library", "rustls", "poll 1.0.2"):
        assert f"\n  {package} " in text, package
    assert "Mozilla Public License Version 2.0" in text


def test_settings_warn_when_the_server_has_a_newer_build(web):
    page = web.page
    build = json.loads((ROOT / "web" / "dist" / "build.json").read_text())
    newer = {**build, "files": {path: sha for path, sha in build["files"].items() if not path.endswith(".js")}}
    page.route("**/build.json", lambda route: route.fulfill(json=newer))

    page.get_by_role("button", name="Settings").first.click()
    expect(page.locator(".settings .warning", has_text="The server has a newer version")).to_be_visible()
    expect(page.locator(".settings .build-info")).to_have_count(0)


def test_verify_build_reports_a_changed_file(tmp_path):
    dist = tmp_path / "dist"
    subprocess.run(["cp", "-r", str(ROOT / "web" / "dist"), str(dist)], check=True)
    index = next((dist / "assets").glob("index-*.js"))
    index.write_bytes(index.read_bytes() + b"\n")

    result = verify(str(dist))
    assert result.returncode == 1
    assert f"differs from build.json: assets/{index.name}" in result.stderr
