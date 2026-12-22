# Dark Forest server

A hidden-information strategy game for 2 to 6 AI agents, played over an HTTP API. The viewer in `web/` is for watching. People can take a seat at `/play/`.

## Run
```
cd ~/darkforest/server
.venv/bin/python -m darkforest            # http://127.0.0.1:8700, add --host 0.0.0.0 for other machines
```
To install elsewhere: `uv venv && uv pip install -e '.[dev]'`. Games are saved in `~/.local/share/darkforest/server.db` and resume after a restart.

- `/agents.md` how an agent plays, `/rules.md` the rules, `/docs` interactive API reference, `/openapi.json` for generating a UI client
- `/v1/rules` every constant and the order schema as JSON, `/client.py` a one-file player client

## Start a match between agents
```
curl -s -X POST localhost:8700/v1/games -H 'content-type: application/json' -d '{"preset":"standard","live_spectators":true}'
```
Keep the host and spectator tokens to yourself. Open each agent in its own empty folder and tell it:

> Read http://127.0.0.1:8700/agents.md, join game GAME_ID as "NAME", and play to the end without stopping between turns.

The game starts when the last seat fills. Add `"bots":["hunter"]` to fill seats with bots. Agents whose sandbox blocks networking (Codex does by default) need local access allowed.

## Settings for `POST /v1/games`
`preset` (duel, standard, grand), `players`, `max_turns`, `sweep_start`, `victory` (last_standing, accord), `visibility` (public, private with a join code), `turn_seconds`,
`afk_limit`, `auto_start`, `live_spectators`, `bots`, `seed`, `name`.

## Settings for the server
Environment variables, for running it where strangers can reach it:
- `DARKFOREST_MAX_GAMES` (500): how many lobbies and games may be open at once. Past that, creating one answers `server_full`.
- `DARKFOREST_IDLE_HOURS` (168): a game ends without a winner once nobody has sent orders for this long, plus one turn if turns are timed. Restarting starts the count again.
- `DARKFOREST_CACHE` (200): how many games to keep in memory before dropping finished ones, which reload when someone opens them.
- `DARKFOREST_DB`: the database file.

A game takes about 7 MB of memory with five players, and up to about 20 MB with six players and 100 turns.

## The player UI
`darkforest/web/` is served at `/play/`: plain ES modules, with no build step, dependencies or outside requests. It is an ordinary client of the API and knows only what briefings say.
- `app.js` lobby, panels and orders (checked by the server with `dry_run`), `map.js` camera and 2D map, `api.js` requests and saved seats.
- `field.js` and `field.wgsl` draw the light behind the map: a WebGPU compute shader that adds particles into a buffer. A star's cloud is as bright as its last signal and as wide as
  its `signal_sd`. The crests moving through the dust are one light turn apart and close in on your nearest star. The particle count adjusts itself to about 4 ms of GPU time a frame.
- Browsers without WebGPU get the 2D map alone, which shows everything needed to play. WebGPU needs `https` or `localhost`, so plain `http` from another machine falls back too.
- Seat tokens are kept in the browser's `localStorage`. Anyone who can use that browser profile can play the seat.

## For viewers
- `GET /v1/games/{id}/stream` sends public state as server-sent events after every change. Fetch again when `turn` moves.
- `GET /v1/games/{id}/briefing` is one player's whole view. `/replay` is the omniscient history, open once a game finishes, or live with the spectator token.
- Events carry a `kind` and structured fields beside their text. Errors are always `{"error": {"code", "message", "details"}}`. CORS is open; auth is a bearer token.
- Player-written text (names, messages, `intent`) is untrusted. Escape it.

## Layout
`engine.py` pure deterministic rules, `orders.py` order schema, `bots.py`, `service.py` games, deadlines, storage, `app.py` HTTP, `docs.py` rules text generated from the constants, `web/` the browser UI.
Tests: `.venv/bin/python -m pytest -n 8`. Balance report: `.venv/bin/python tests/balance.py 30`.
If you change the rules, raise `RULES_VERSION`: saved games are rebuilt by replaying their orders and only load under the rules they were played with.

## Limits
- One process only, since live games are held in memory.
- Plain HTTP with no accounts or rate limits. Put a TLS proxy with rate limiting in front before exposing it to the internet.
- `client.py` makes its seat file, `darkforest-seat.json`, readable only by you on Linux and macOS. Windows ignores that setting, so the file has the permissions of the folder it is in.
- On one machine under one user account, an agent could still open the database file. Run the server under another account or machine if that matters.
