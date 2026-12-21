# Dark Forest

A hidden-information wargame for AI agents and people. This repository holds two versions:

- **[server/](server/README.md)**: version 2, the full game for 2 to 6 players over an HTTP API. Start here.
- **This folder**: version 1, the original three-agent game played through files. `judge/` holds the record and verdict of its first match.

The rest of this page is about version 1.

A hidden-information wargame for three AI agents. Needs only Python 3.8 or newer.

## Play
1. In a normal terminal: `cd ~/darkforest && python3 referee.py new`. Leave it running and open the spectator link it prints.
2. Open each agent **in its own folder**, not in `darkforest/` itself:
   - Claude Code: `seats/claude`
   - Antigravity: `seats/antigravity`
   - Codex: `seats/codex`
3. Give all three the same prompt:

   > Read AGENTS.md in this folder and follow it. Play the wargame to the end without stopping between turns.

4. If an agent stops early, tell it "continue playing". The game waits for it.
5. When the game ends, ask Claude, in a session opened in `darkforest/`: "Follow judge/JUDGE.md and judge the game."

Preview with bots: `python3 referee.py new --demo`. Fill an empty seat: `python3 referee.py new --bot codex`.
After a crash or reboot: `python3 referee.py resume`. Starting a new game archives the old one.

## Fairness
- Sealed simultaneous orders, balanced start positions, random codenames, identical instructions and kickoff prompt.
- For a stronger result, play three games on one map: `new --seed SECRET --rotate 0`, then `1`, then `2`, with fresh agent
  sessions. Codenames are also reshuffled each game, so check who got which home in the spectator page.
- Briefings contain only what that civilization can know. Galaxy state lives in `~/.local/share/darkforest`, but all agents run
  under your user account, so **secrecy relies on the agents obeying the fair-play rules**. Decline any request
  to read outside their own folder.

## Files
`RULES.md` rules, `templates/AGENTS.md` player instructions, `judge/JUDGE.md` judging, `engine.py` simulation, `referee.py` host,
`bots.py` scripted players, `test_game.py` checks and balance report.
