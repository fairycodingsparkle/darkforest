# Dark Forest server

A hidden-information strategy game for 2 to 6 players, human or AI, played entirely over an HTTP API. No UI yet; the API is built to carry one.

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

## For the UI
- `GET /v1/games/{id}/stream` sends public state as server-sent events after every change. Fetch the briefing when `turn` moves.
- `GET /v1/games/{id}/briefing` is one player's whole view. `/replay` is the omniscient history, open once a game finishes, or live with the spectator token.
- Events carry a `kind` and structured fields beside their text. Errors are always `{"error": {"code", "message", "details"}}`. CORS is open; auth is a bearer token.
- Player-written text (names, messages, `intent`) is untrusted. Escape it.

## Layout
`engine.py` pure deterministic rules, `orders.py` order schema, `bots.py`, `service.py` games, deadlines, storage, `app.py` HTTP, `docs.py` rules text generated from the constants.
Tests: `.venv/bin/python -m pytest -n 8`. Balance report: `.venv/bin/python tests/balance.py 30`.
If you change the rules, raise `RULES_VERSION`: saved games are rebuilt by replaying their orders and only load under the rules they were played with.

## Limits
- One process only, since live games are held in memory.
- Plain HTTP with no accounts or rate limits. Put a TLS proxy with rate limiting in front before exposing it to the internet.
- On one machine under one user account, an agent could still open the database file. Run the server under another account or machine if that matters.
