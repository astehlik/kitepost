"""Unlock and chat opening times with a large generated profile.

Needs the bench build: (cd web && pnpm exec vite build --mode bench), and `-m bench`.
"""

import json
import os
import time
from pathlib import Path

import pytest
from playwright.sync_api import expect

from helpers import PASSPHRASE, import_backup, set_passphrase

# Messages and images per profile; a quarter of the messages is in the chat that is opened.
SIZES = [
    tuple(map(int, s.split(":"))) for s in os.environ.get("BENCH_SIZES", "5000:100,20000:300,50000:600").split(",")
]
CHATS = 50
RESULTS = Path(__file__).parent.parent / "work/bench.jsonl"

pytestmark = [pytest.mark.bench, pytest.mark.timeout(3600)]


def timed(page, act, condition):
    start = time.perf_counter()
    act()
    page.wait_for_function(f"() => {condition}", polling="raf", timeout=120_000)
    return round(time.perf_counter() - start, 2)


def heap_now(cdp):
    """JS heap and ArrayBuffer memory (byte arrays, the WebAssembly database) in MB."""
    usage = cdp.send("Runtime.getHeapUsage")
    return (usage["usedSize"] + usage.get("backingStorageSize", 0)) / 2**20


def peak_while(cdp, page, done):
    """Seconds and the highest memory use until `done()`, sampled every 50 ms."""
    start, peak = time.perf_counter(), 0.0
    while not done():
        if cdp:
            peak = max(peak, heap_now(cdp))
        page.wait_for_timeout(50)
    return round(time.perf_counter() - start, 2), round(peak) if cdp else None


def fill(page, messages, images):
    page.goto(page.url.split("#")[0].rstrip("/") + "/bench.html")
    page.wait_for_function("() => typeof fillProfile === 'function'")
    filled = page.evaluate(
        "o => fillProfile(o)",
        {"passphrase": PASSPHRASE, "chats": CHATS, "messages": messages, "longest": 0.25, "images": images},
    )
    page.goto(page.url.replace("bench.html", ""))
    return filled


def heap_mb(cdp):
    if not cdp:
        return None
    cdp.send("HeapProfiler.collectGarbage")
    return round(cdp.send("Runtime.getHeapUsage")["usedSize"] / 2**20)


def unlock(page):
    page.reload()
    page.locator('input[type="password"]').fill(PASSPHRASE)
    last = f"Bench contact {CHATS}"
    return timed(
        page,
        lambda: page.get_by_role("button", name="Unlock").click(timeout=120_000),
        f"[...document.querySelectorAll('.chatlist li')].some(li => li.textContent.includes({json.dumps(last)}))",
    )


def open_chat(page, name, newest):
    """Until the chat's newest message is rendered, which comes last however many are rendered."""
    rows = page.locator(".chatlist li", has_text=name).first
    return timed(
        page,
        lambda: rows.click(timeout=120_000),
        f"!!document.querySelector('.messages [data-id=\"{newest}\"]') && document.querySelector('.chathead')?.textContent.includes({json.dumps(name)})",
    )


@pytest.mark.parametrize("messages,images", SIZES, ids=[f"{m}msgs" for m, _ in SIZES])
def test_bench(web, browser_name, messages, images):
    page = web.page
    filled = fill(page, messages, images)
    cdp = page.context.new_cdp_session(page) if browser_name == "chromium" else None

    result = {
        "browser": browser_name,
        "messages": messages,
        "images": filled["images"],
        "longest": filled["longest"],
        "fill_s": filled["seconds"],
    }
    for throttle in [1, 4] if cdp else [1]:
        if cdp:
            cdp.send("Emulation.setCPUThrottlingRate", {"rate": throttle})
        key = f"x{throttle}"
        result[f"unlock_s_{key}"] = unlock(page)
        result[f"heap_mb_{key}"] = heap_mb(cdp)
        result[f"open_longest_s_{key}"] = open_chat(page, filled["firstChat"], filled["firstNewest"])
        result[f"heap_open_mb_{key}"] = heap_mb(cdp)
        result[f"rendered_{key}"] = page.locator(".messages .msg").count()
        result[f"open_other_s_{key}"] = open_chat(page, filled["otherChat"], filled["otherNewest"])
        result[f"reopen_longest_s_{key}"] = open_chat(page, filled["firstChat"], filled["firstNewest"])
    if cdp:
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": 1})
    print(json.dumps(result))
    with RESULTS.open("a") as f:
        f.write(json.dumps(result) + "\n")


IMPORT = tuple(map(int, os.environ.get("BENCH_IMPORT", "20000:150").split(":")))


def test_bench_import(web, browser, browser_name, tmp_path):
    """Exports a large profile and imports it in a new browser profile, with the highest memory use of both."""
    page = web.page
    filled = fill(page, *IMPORT)
    unlock(page)
    cdp = page.context.new_cdp_session(page) if browser_name == "chromium" else None
    page.get_by_role("button", name="Settings").click()
    page.get_by_role("button", name="Export backup").click()
    with page.expect_download(timeout=600_000) as download:
        page.get_by_role("button", name="Download").click()
        export_s, export_peak = peak_while(
            cdp,
            page,
            lambda: (
                page.locator(".settings").get_by_role("button", name="Export backup").is_enabled()
                and not page.locator("dialog[open]").count()
            ),
        )
    backup = tmp_path / "bench.tar"
    download.value.save_as(backup)

    fresh = browser.new_context()
    try:
        other = fresh.new_page()
        set_passphrase(other)
        cdp = fresh.new_cdp_session(other) if browser_name == "chromium" else None
        base = heap_now(cdp) if cdp else None
        import_backup(other, str(backup))
        import_s, import_peak = peak_while(cdp, other, lambda: other.locator(".status.ok").count() > 0)
        expect(other.locator(".chatlist li", has_text=filled["firstChat"]).first).to_be_attached()
    finally:
        fresh.close()
    result = {
        "browser": browser_name,
        "test": "import",
        "messages": IMPORT[0],
        "images": filled["images"],
        "backup_mb": round(backup.stat().st_size / 2**20),
        "export_s": export_s,
        "export_peak_mb": export_peak,
        "import_s": import_s,
        "import_base_mb": base and round(base),
        "import_peak_mb": import_peak,
    }
    print(json.dumps(result))
    with RESULTS.open("a") as f:
        f.write(json.dumps(result) + "\n")


UNLOCK = [int(n) for n in os.environ.get("BENCH_UNLOCK", "20000,50000,100000,200000").split(",")]


@pytest.mark.parametrize("messages", UNLOCK, ids=[f"{m}msgs" for m in UNLOCK])
def test_bench_unlock_phases(web, browser_name, messages):
    """How much of unlocking goes into reading all messages, which loading only the newest would save."""
    page = web.page
    filled = fill(page, messages, 0)
    cdp = page.context.new_cdp_session(page) if browser_name == "chromium" else None
    result = {"browser": browser_name, "test": "unlock_phases", "messages": messages, "fill_s": filled["seconds"]}
    for throttle in [1, 4] if cdp else [1]:
        key = f"x{throttle}"
        page.goto(page.url.split("#")[0].rstrip("/") + "/bench.html")
        page.wait_for_function("() => typeof unlockPhases === 'function'")
        if cdp:
            cdp = page.context.new_cdp_session(page)
            cdp.send("Emulation.setCPUThrottlingRate", {"rate": throttle})
        phases = page.evaluate("p => unlockPhases(p)", PASSPHRASE)
        assert phases.pop("count") >= messages
        result.update({f"{k}_{key}": v for k, v in phases.items()})
        result[f"heap_loaded_mb_{key}"] = heap_mb(cdp)
        page.goto(page.url.replace("bench.html", ""))
        if cdp:
            cdp = page.context.new_cdp_session(page)
            cdp.send("Emulation.setCPUThrottlingRate", {"rate": throttle})
        result[f"unlock_ui_s_{key}"] = unlock(page)
        result[f"heap_ui_mb_{key}"] = heap_mb(cdp)
    print(json.dumps(result))
    with RESULTS.open("a") as f:
        f.write(json.dumps(result) + "\n")
