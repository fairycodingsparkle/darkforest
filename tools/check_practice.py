"""Play the browser build from an isolated loopback server. Requires Playwright Chromium."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def check(browser, origin, width, length):
    page = browser.new_page(viewport={"width": width, "height": 860},
                            permissions=["clipboard-read", "clipboard-write"])
    page.set_default_timeout(12000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("request", lambda req: errors.append(req.url) if not req.url.startswith(origin + "/")
            or "/v1/" in req.url or req.method != "GET" else None)
    page.on("response", lambda r: errors.append(r.url) if r.status >= 400 else None)

    def button(text):
        return page.get_by_role("button", name=text, exact=True)

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        assert not errors, errors

    # Existing shared links and new grid-based challenges must both round-trip.
    suffix = "" if length == 24 else "&grid=1"
    page.goto(origin + "/#/practice?seed=lantern&turns=" + str(length) + suffix)
    assert page.get_by_label("Galaxy seed").input_value() == "lantern"
    button("Start practice").click()
    page.get_by_role("heading", name=f"Turn 1 / {length}", exact=True).wait_for()
    fits()
    chart = page.locator(".practiceMap")
    assert chart.locator("svg.galaxy").first.bounding_box()["width"] >= .98 * chart.bounding_box()["width"]
    home = page.get_by_label("Selected star").input_value()
    page.locator(".star.open").first.locator(".hit").click(force=True)
    assert page.get_by_label("Selected star").input_value() != home
    destination = page.get_by_label("Selected star").input_value()
    if width == 390:
        button(destination).click()
        assert page.evaluate("document.activeElement.id") == "practice-star"
    page.locator(".transmit summary").click()
    page.get_by_label("Message", exact=True).fill("Safe passage?")
    assert button("Queue message").is_disabled()
    recipient = page.get_by_role("combobox", name="Recipient", exact=True)
    recipient.select_option("star:" + destination)
    page.get_by_label("Attach reading").select_option(home)
    page.get_by_label("Record as an agreement").check()
    page.get_by_label("Selected star").select_option(home)
    assert recipient.input_value() == "star:" + destination
    button("Queue message").click()
    if width == 390:
        button("Orders (1)").click()
        assert page.evaluate("document.activeElement.id") == "practice-orders"
    plan = page.locator(".turnPlan").inner_text()
    assert "Beam " + destination in plan and "Reading of " + home in plan and "Agreement" in plan, plan
    button("Remove order 1").click()
    page.locator(".transmit summary").click()
    page.get_by_label("Selected star").select_option(destination)
    if width == 390:
        button("Map").click()
        assert page.evaluate("document.activeElement.id") == "practice-map"
    page.locator(".choice").filter(has_text="Observe").click()
    button("Remove order 1").click()
    page.locator(".course summary").click()
    page.get_by_label("Waypoint").select_option(index=1)
    page.get_by_label("Launch speed").select_option("slow")
    page.locator(".choice").filter(has_text="Probe").click()
    preview = page.locator(".flight.planned polyline")
    assert len(preview.get_attribute("points").replace(",", " ").split()) == 6
    button("End turn 1").click()
    page.locator(".flight.probe").wait_for()
    assert not preview.count()
    button("Undo last turn").click()
    page.get_by_label("Selected star").select_option(home)
    page.locator(".choice").filter(has_text="Grow").click()
    button("End turn 1").click()
    page.reload()
    page.get_by_text("Resume lantern", exact=False).click()
    page.get_by_role("heading", name=f"Turn 2 / {length}", exact=True).wait_for()
    button("Undo last turn").click()
    for t in range(1, length + 1):
        plan = button("Suggest plan")
        if plan.is_enabled():
            plan.click()
        button(f"End turn {t}").click()
        if page.get_by_text("Final standings").count():
            break
    page.get_by_text("Final standings").wait_for()
    fits()
    button("Copy starting galaxy").click()
    assert page.evaluate("navigator.clipboard.readText()") == origin + f"/#/practice?seed=lantern&turns={length}" + suffix
    moment = page.locator(".decisions > button").first
    at = moment.inner_text().split()[1]
    moment.click()
    assert page.get_by_role("slider", name="Turn", exact=True).input_value() == at
    button("Results").click()
    button("Watch replay").click()
    assert page.get_by_role("slider", name="Turn", exact=True).input_value() == "0"
    page.locator(".eyes").get_by_role("button", name="You").click()
    page.wait_for_timeout(300)
    assert not button("Copy turn link").count()
    fits()
    button("Results").click()
    if width == 390:
        button("Retry last decision").click()
        button(f"End turn {t}").wait_for()
    else:
        page.get_by_text("Retry an earlier turn").click()
        page.get_by_label("Decision to retry").select_option("3")
        button("Rewind to turn 3").click()
        button("End turn 3").wait_for()
        page.reload()
        page.get_by_text("Resume lantern", exact=False).click()
        button("End turn 3").wait_for()
    fits()
    print(width, "px", length, "turn game OK", flush=True)
    page.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--long", action="store_true", help="include 60 and 100 turn games")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=args.folder)) as http:
        Thread(target=http.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as p:
                for width, flags in [(1280, ["--enable-unsafe-swiftshader"]), (390, ["--disable-webgl"])]:
                    browser = p.chromium.launch(args=flags)
                    for turns in ([24, 60, 100] if args.long else [24]):
                        check(browser, f"http://127.0.0.1:{http.server_port}", width, turns)
                    browser.close()
        finally:
            http.shutdown()
