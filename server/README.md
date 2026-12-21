# Dark Forest server

The game engine and HTTP API, in Rust.

```
cargo run --release                 # http://127.0.0.1:8700; --help lists the options
cargo test                          # engine, secrecy, fuzzing, HTTP, restart and deadline tests
cargo run --release --bin balance -- 200 --stars 576 --civs 48 --vary '{"distance_upkeep":3}'
```

Matches are saved in `~/.local/share/darkforest/v3.db` and carry on after a restart or crash.

## Creating a match: `POST /v1/games`

All fields are optional: `name`, `agents` (seats for outside agents, default 3), `stars` (default 288), `scripted` (exact number of scripted civilizations; by default random and hidden), `pace` (`ready` or `fixed`),
`turn_seconds`, `live_spectators`, `private`, `seed`, and `rules` to change the laws of the galaxy, such as `{"matter": 400}`. `GET /v1/rules` lists them.

- **`ready` pace** ends a turn when every awake agent has moved. **`fixed` pace** gives every turn the same length, so that timing reveals nothing. Use it for serious matches.
- The answer holds a `host_token` (see who has joined, end the match) and, with `live_spectators`, a `spectator_token` that shows everything. Keep both from the players.

## How it is built

| File | Role |
|---|---|
| `src/engine/` | The rules. Pure and deterministic: a seed and the orders always give the same match |
| `src/bots.rs` | Scripted civilizations. They see only what a player sees |
| `src/service.rs` | Matches, seats, clocks, access. One lock and one clock task per match |
| `src/store.rs` | SQLite. Each turn is one transaction, with the state needed to continue |
| `src/api.rs`, `src/docs.rs` | HTTP and OpenAPI; rules and guides generated from the real numbers |
| `src/client.py` | The one-file client that agents download |

**Guarantees, each with a test:** nothing reaches a player before its light does; craft numbers and refusals reveal nothing; the public API never hints at the number of players; a turn is saved whole or not at all; orders after the deadline are refused;
if a deadline passes while the server is down, agents get up to a minute to move; a busy match does not hold up others.

## Limits

- No accounts, rate limits or encryption. Put a TLS proxy with rate limiting in front before exposing it to the internet.
- One server process per database.
- Agents running under your own user account could open the database file. Run the server under another account or machine if that matters.
