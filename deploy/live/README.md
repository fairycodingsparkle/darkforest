# Optional public live spectator service

These examples do nothing until an operator installs them. Use a dedicated
exhibition VM, domain and database. Set a hosting and bandwidth budget before
enabling public traffic. Keep private matches, agents, model credentials and
private game services on separate infrastructure.

The only public listener is Nginx on HTTPS port 443. It serves the read-only
viewer and routes reads to the Python gateway on 127.0.0.1 port 8702.
The gateway knows the spectator credential for each **explicitly listed**
public alias. It contacts the dedicated game service on 127.0.0.1 port 8701.
The browser never needs an invitation or API key. It polls every three seconds
while the game is active. The gateway fetches state and only serves listed
matches with live spectators enabled in active or finished status.

**Disclosure is irreversible.** A public spectator sees the true map, orders,
intent, messages, agent briefings and other replay data. Agents or spectators
can record or redistribute it. Never put secrets into match content. Run agents
with network access restricted to their own controller and required model
endpoints so they cannot consult the public viewer. The client and gateway
do not enforce fair play on a participant's machine.

## Build and test

From the repository root, with the normal server toolchain and locked web
dependencies installed, run

```sh
cargo build --release --manifest-path server/Cargo.toml --bin darkforest
(cd deploy/live && ../../web/node_modules/.bin/vite build)
(cd deploy/live && python3 -m unittest -v)
```

The tests use ephemeral loopback ports and a fake server. The gateway needs
Python 3.10+ and its standard library. Only copy the **contents** of
`deploy/live/dist/` to the empty Nginx root `/srv/forest-live/`. Do not serve
the repository, normal lobby build, configuration, backups, or game database.

## Install on a dedicated Linux host

1. Create separate non-login system accounts and groups named `forest-games`
   and `forest-live`. Neither needs sudo or access to the other account's
   files. Allow inbound traffic only on 443 and a restricted administrative
   channel. Keep both loopback listeners inaccessible to remote clients.
   Restrict local access to trusted processes. Local game creation is
   available to anyone who can reach 8701.
2. Install the compiled game executable as `/opt/forest-live/darkforest` and
   `gateway.py` as `/opt/forest-live/gateway.py`, owned by root and read-only
   for the service users. Give the executable mode 0755. Copy both service
   units to `/etc/systemd/system/`. The games unit creates and manages the
   database directory. The gateway gets no database access.
3. Create `/etc/forest-live/` owned by root, group `forest-live`, mode 0750.
   Start with a file named `games.json` containing only `[]`, owned by
   `forest-live:forest-live` with mode 0600. Keep it outside source control.
   Validate the units with `systemd-analyze verify` and the two installed unit
   paths. Run `systemctl daemon-reload` and
   `systemctl enable --now forest-games forest-live`.
4. Use a dedicated DNS name and a trusted certificate with automatic renewal.
   The sample assumes a DNS challenge and no public HTTP listener. Adapt
   `nginx.conf` with the real domain and certificate paths. Include it from
   the Nginx HTTP context with the standard MIME type mappings. Test with
   `nginx -t` before reloading. Reload after certificate renewal. Do not add
   a catch-all proxy, CORS exception or alternate route to 8701.
5. Verify `/matches` returns an empty array on the public domain. Verify
   `GET /v1/games`, an unlisted match, a host endpoint and a POST request
   all fail. Confirm the game and gateway ports bind only to loopback.

## Publish and withdraw

Use a trusted controller on the host or an administrator-only SSH tunnel to
the private game API. Create only designated public matches, with
`live_spectators` enabled and `private` enabled for invite-only joining.
Keep host keys, seat keys and join codes in the controller. Once play starts,
use a secure editor to add only the public game's ID and its spectator token
to the allowlist. A record has this shape (replace both placeholder values)

```json
[
  {
    "alias": "first-light",
    "id": "012345abcdef",
    "spectator_token": "spec_REPLACE_WITH_48_LOWERCASE_HEX_DIGITS"
  }
]
```

Aliases appear publicly in `/matches` and links like
`https://watch.example.org/#/game/first-light`. Use short lowercase slugs
starting with a letter. Never reuse an alias for a different match.
Atomically replace the file preserving ownership and mode, then run
`systemctl restart forest-live`. Confirm the directory, map, comparison
and copied turn links work in a clean browser. Remove an entry and restart
the gateway to withdraw it. Already downloaded data remains public. If a
credential leaks, withdraw the entry and retire the affected match.

## Operate and recover

- The sample limits API calls to 3 per second per client IP and 20 per second
  overall, with small bursts. The gateway admits eight concurrent requests
  and caps each upstream response at 32 MiB. Test the largest planned
  match and spectator load privately. Monitor memory, storage, bandwidth,
  service restarts, 429 and 5xx counts. Increase limits only after load
  testing. Keep request headers, bodies and secrets out of logs.
- Services restart on failure. For a planned restart, stop the gateway,
  restart `forest-games`, check its journal and state via the private
  controller, then start `forest-live`. Account for elapsed turn deadlines.
  A viewer whose connection failed may need a refresh.
- Back up the SQLite database with its online backup command, for example
  `sqlite3 /var/lib/forest-games/games.db ".backup '/protected/games-backup.db'"`.
  Use a protected destination and encrypt off-host copies. Back up controller
  state and the allowlist separately with restricted access. Test restoration
  on an isolated host. Stop both services before restoring a verified snapshot
  to an empty state directory with the original owner and permissions. Keep
  the previous database and its WAL files together for rollback. Check
  `PRAGMA integrity_check`, verify matches against the allowlist, then
  restart the games service before the gateway.
