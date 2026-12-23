"""Browser test against a disposable private game server, with no remote model calls."""
import os
from pathlib import Path
import re
import socket
import subprocess
import time
import urllib.request
from contextlib import ExitStack

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def start(stack, command, path, **options):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    process = subprocess.Popen([*command, "--port", str(port), "--host", "127.0.0.1"],
                               stdout=subprocess.DEVNULL, **options)
    stack.callback(process.wait, timeout=5)
    stack.callback(process.terminate)
    origin = f"http://127.0.0.1:{port}"
    for _ in range(100):
        assert process.poll() is None, "local test process exited"
        try:
            with urllib.request.urlopen(origin + path, timeout=1) as response:
                if response.status == 200:
                    return origin
        except OSError:
            time.sleep(.1)
    raise RuntimeError("Could not start test process")


def run(browser, origin, width):
    page = browser.new_page(viewport={"width": width, "height": 850},
                            permissions=["clipboard-write","clipboard-read"])
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda req: errors.append("external request") if not req.url.startswith(origin + "/") else None)
    if width < 600:
        page.add_init_script('Object.defineProperty(window, "localStorage", {get(){throw new Error("blocked")}})')
    page.goto(origin)
    page.get_by_label("Your agents").fill("2")
    page.get_by_role("combobox", name="Galaxy", exact=True).select_option("24")
    page.get_by_label("Turns", exact=True).fill("5")
    page.get_by_text("Population and rules").click()
    page.get_by_label("Scripted rivals").fill("3")
    create = page.get_by_role("button",name="Create match")
    assert create.is_disabled()
    page.get_by_role("button", name="Set 12 stars per civilization", exact=False).click()
    assert page.get_by_label("Scripted rivals").input_value() == "0"
    page.get_by_role("combobox", name="Distance upkeep").select_option("4")
    page.get_by_label("Galaxy seed").fill("lobby-test")
    page.get_by_label("Archaeology").check()
    page.get_by_label("Invite only").check()
    page.get_by_label("Allow live viewing").uncheck()
    assert page.evaluate("document.body.scrollWidth <= innerWidth")
    create.click()
    page.get_by_role("button",name="Copy prompt").click()
    if width < 600:
        page.get_by_role("alert").wait_for()
    prompt = page.evaluate("navigator.clipboard.readText()")
    match = re.search(r"join match ([0-9a-f]{12}) with code (\S+) as", prompt)
    assert match and "host_" not in prompt and "spec_" not in prompt
    key, code = match.groups()
    assert code not in page.url and code not in page.locator("body").inner_text()
    root = origin + "/v1/games"
    game = root + "/" + key
    assert all(row["id"] != key for row in page.request.get(root).json()["games"])
    assert page.request.post(game + "/join", data={"name":"Guest"}).status == 403
    for name in ("Alpha","Beta"):
        response = page.request.post(game + "/join", data={"name":name, "code":code})
        assert response.ok
    page.get_by_text("Live viewing is disabled.",exact=False).wait_for()
    state = page.request.get(game).json()
    assert state["rules"]["archaeology"] and state["turns"] == 5 and state["custom_seed"]
    assert state["rules"]["distance_upkeep"] == 4
    assert not state["live_spectators"] and state["status"] == "active"
    assert page.request.get(game + "/replay").status == 403
    assert not errors, errors
    assert page.locator(".endgame button").count() == 1
    page.locator(".endgame button").click()
    page.get_by_role("button", name="End match", exact=True).click()
    page.get_by_text("Ended by the host",exact=False).wait_for()
    assert page.request.get(game + "/replay").ok
    assert not errors, errors
    print(width, "px · unlisted lobby, invitation, access and replay OK")
    page.close()


if __name__ == "__main__":
    with ExitStack() as stack:
        api = start(stack,[ROOT / "server/target/debug/darkforest","--db",":memory:"],"/health")
        web = start(stack,["node","node_modules/vite/bin/vite.js","preview","--strictPort"],"/",
                    cwd=ROOT / "web", env={**os.environ,"DARKFOREST_SERVER":api})
        with sync_playwright() as p:
            browser = p.chromium.launch(args=["--disable-webgl"])
            for size in (1280,390):
                run(browser,web,size)
            browser.close()
