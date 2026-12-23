"""Optional browser smoke test. Supply a local static site directory and install Playwright Chromium."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright


def check(browser, origin, width):
    page = browser.new_page(viewport={"width": width, "height": 900},
                            permissions=["clipboard-read", "clipboard-write"])
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: errors.append(req.url) if not req.url.startswith(origin + "/") else None)
    page.on("response", lambda response: errors.append(response.url) if response.status >= 400 else None)
    page.goto(origin)
    page.locator(".replayLink").first.wait_for()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not page.locator(".profile").first.is_visible()
    series_links = page.locator(".seriesList a")
    for i in range(1, series_links.count()):
        series_links.nth(i).click()
        page.locator(f".seriesList a[aria-current=page][href='#/series/{i}']").wait_for()
        page.locator(".replayLink").first.click()
        page.locator(".bar h1").wait_for()
        page.go_back()
        page.locator(f".seriesList a[aria-current=page][href='#/series/{i}']").wait_for()
        page.locator(".seriesList a").first.click()
        page.locator(".seriesList a[aria-current=page][href='#/']").wait_for()
    page.get_by_text("Reveal standings").click()
    assert page.locator(".profile").first.is_visible()
    page.locator(".replayLink").first.click()
    button = lambda name: page.get_by_role("button", name=name, exact=True)
    show = page.get_by_label("Show final result and future events")
    show.wait_for()
    assert not page.locator(".story").count()
    assert " wins" not in page.locator(".bar h1").inner_text()
    show.check()
    page.locator(".story").wait_for()
    assert " wins" in page.locator(".bar h1").inner_text()
    show.uncheck()
    page.get_by_label("Playback speed").select_option("4")
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("End")
    page.locator(".story").wait_for()
    page.keyboard.press("Home")
    assert page.get_by_role("slider", name="Turn").input_value() == "0"
    page.keyboard.press("ArrowRight")
    page.keyboard.press("ArrowRight")
    assert page.get_by_role("slider", name="Turn").input_value() == "2"
    page.keyboard.press("ArrowLeft")
    page.keyboard.press("Space")
    button("Pause").wait_for()
    page.keyboard.press("Space")
    button("Play").wait_for()
    button("Compare").click()
    page.locator(".insights tbody").wait_for()
    button("Copy turn link").click()
    link = page.evaluate("navigator.clipboard.readText()")
    assert link.startswith(origin + "/#/game/") and "?turn=1" in link and "watch" not in link
    button("Diplomacy").click()
    button("Highlights").click()
    button("Play highlights").click()
    page.wait_for_timeout(500)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.goto(link.replace("turn=1", "turn=2&eyes=0"))
    page.locator(".eyes [aria-pressed=true]").last.wait_for()
    page.wait_for_timeout(350)
    assert page.locator(".eyes [aria-pressed=true]").inner_text() != "Truth"
    assert not errors, errors
    print(width, "px  OK", link)
    page.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=args.folder)) as http:
        Thread(target=http.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            for width, flags in [(1360, ["--enable-unsafe-swiftshader"]), (390, ["--disable-webgl"])]:
                browser = p.chromium.launch(args=flags)
                check(browser, f"http://127.0.0.1:{http.server_port}", width)
                browser.close()
        http.shutdown()
