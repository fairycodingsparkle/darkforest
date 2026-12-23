"""Record a finished Dark Forest replay using the local viewer and Chromium."""

import argparse
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from urllib.parse import urlsplit

from playwright.sync_api import Error, sync_playwright


DIST = Path(__file__).resolve().parents[2] / "web" / "dist"
ORIGIN = "http://127.0.0.1"
SIZE = {"width": 1280, "height": 720}
STYLE = """
nav, .rail, .zoom, .eyes, .timeline button, .bar { display:none !important }
.timeline { justify-content: center }
.voice { bottom: 88px; width: 76% }
.voice q { font-size: 1.8rem }
#clip { position: absolute; z-index: 10; inset: 0 0 auto; padding: 24px 32px 64px;
  background: linear-gradient(#070b0a, transparent); font: 600 1.5rem 'IBM Plex Sans'; }
#clip::before { content: 'DARK FOREST   /   '; color: var(--accent); letter-spacing: .12em; }
body.ending :is(.timeline, .voice) { display: none }
body.ending #clip { inset: 0; display: grid; align-content: center; justify-items: center;
  background: rgb(7 11 10 / .65); font: 2.8rem 'IBM Plex Serif'; text-align: center; }
body.ending #clip::before { content: 'FINAL RESULT'; font: 600 1rem 'IBM Plex Sans'; }
"""


def validate(replay):
    game = replay["game"]
    if game["status"] != "finished" or not re.fullmatch(r"[\w-]+", game["id"], re.ASCII):
        raise ValueError("Supply a finished match replay with a valid game id.")
    turns = replay["turns"]
    if len(turns) != game["outcome"]["last_turn"] + 1 or any(t["turn"] != i for i, t in enumerate(turns)):
        raise ValueError("The replay must include every turn from setup to the result.")
    return game


def capture(dist, replay, folder):
    game = validate(replay)
    api = "/v1/games/" + game["id"]

    def serve(route):
        # Fulfil every request in memory. No HTTP listener or game credentials are needed.
        url = urlsplit(route.request.url)
        if url.scheme == "http" and url.netloc == "127.0.0.1":
            if url.path == api:
                return route.fulfill(json=game)
            if url.path in (api + "/replay", f"/season/{game['id']}.json"):
                return route.fulfill(json=replay)
            if url.path == "/" or url.path.startswith("/assets/"):
                path = (dist / (url.path[1:] or "index.html")).resolve()
                if path.is_relative_to(dist) and path.is_file():
                    return route.fulfill(path=path)
        route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        context = browser.new_context(viewport=SIZE, record_video_dir=folder, record_video_size=SIZE,
                                      service_workers="block")
        context.route("**/*", serve)
        page = context.new_page()
        page.set_default_timeout(15000)
        page.goto(f"{ORIGIN}/#/game/{game['id']}")
        page.locator(".insights").wait_for()
        if not page.locator(".moment").count():
            raise ValueError("No highlights found for this match.")
        page.evaluate("document.fonts.ready")
        page.add_style_tag(content=STYLE)
        page.evaluate("""name => {
            const heading = document.createElement('div')
            heading.id = 'clip'
            heading.textContent = name
            document.body.append(heading)
        }""", game["name"])
        page.wait_for_timeout(700)
        started = time.monotonic()
        page.locator(".tour").evaluate("""button => {
            const observer = new MutationObserver(() => {
                if (button.ariaPressed === 'false') {
                    observer.disconnect()
                    document.body.classList.add('ending')
                    document.querySelector('#clip').textContent = document.querySelector('.title h1').textContent
                }
            })
            observer.observe(button, {attributes: true, attributeFilter: ['aria-pressed']})
            button.click()
        }""")
        page.locator('.tour[aria-pressed=true]').wait_for(state="attached")
        page.locator('.tour[aria-pressed=false]').wait_for(state="attached", timeout=90000)
        page.evaluate("""() => {
            document.querySelector('[aria-label="Whole map"]').click()
            const slider = document.querySelector('input[aria-label="Turn"]')
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, slider.max)
            slider.dispatchEvent(new Event('input', {bubbles: true}))
        }""")
        page.wait_for_timeout(2400)
        duration = time.monotonic() - started
        context.close()
        video = page.video.path()
        browser.close()
    return video, duration


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay", type=Path, help="complete finished /replay JSON")
    parser.add_argument("output", type=Path, help="new MP4 file")
    parser.add_argument("--dist", default=DIST, type=Path, help="built viewer directory")
    args = parser.parse_args()
    if args.output.exists() or args.output.suffix.lower() != ".mp4":
        parser.error("Choose a new .mp4 output path.")
    if not (args.dist / "index.html").is_file() or not shutil.which("ffmpeg"):
        parser.error("Build the viewer and make ffmpeg available on PATH first.")
    try:
        replay = json.loads(args.replay.read_text(encoding="utf-8"))
        with tempfile.TemporaryDirectory() as folder:
            video, duration = capture(args.dist.resolve(), replay, folder)
            subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-n", "-sseof", f"-{duration:.3f}",
                            "-i", str(video), "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                            "-movflags", "+faststart", str(args.output.resolve())], check=True)
    except (Error, OSError, ValueError, TypeError, KeyError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
