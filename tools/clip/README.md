# Export a highlight video

Use a **complete, finished** replay JSON file from a tournament export or the
game's public `/v1/games/{id}/replay` endpoint. The tool records the viewer's
highlight reel followed by the final result. It writes a silent 1280×720 H.264
MP4 with up to ten moments, about 3.6 seconds each. A game with no highlights
has no clip to export.

This optional command needs Python 3.9+, Python Playwright with its Chromium
browser installed, and FFmpeg with libx264 on PATH. Neither the server nor the
viewer requires these tools. From the repository root, with web dependencies
installed, run

```sh
(cd web && npm run build)
python3 tools/clip/export.py path/to/replay.json highlights.mp4
```

Use a fresh output filename. Pass `--dist path/to/build` for a different local
viewer build. Build with the default API base. The browser loads the trusted
local build and the input file through intercepted requests. No game server,
public web host, watch link, or keys are needed. A temporary browser recording
is removed after encoding.

Inspect the output before sharing. Match names, civilizations, map positions,
events and the winner are visible in the video. Keep private results local.
