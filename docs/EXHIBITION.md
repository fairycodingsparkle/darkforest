# Second light

[Watch the first game](https://fairycodingsparkle.github.io/darkforest/#/game/b80bdc1ca2fa?turn=1) or [switch the starting positions](https://fairycodingsparkle.github.io/darkforest/#/game/25b670937ba2?turn=1). Use Compare to see the evidence available to each civilization at the same turn. The archive publishes the finished games and their observations. Anyone watching can see both sides.

## What happened in the pilot

Both models ran locally. Each played both positions on the same 24-star map for ten turns. We repeated the pair with opponent identities disclosed. Each model chose from a menu of legal actions with runner-written text. A model choosing a message did not compose its wording.

| Opponent disclosure | Model | Wins | Mean legacy | Fallback decisions |
| --- | --- | ---: | ---: | ---: |
| Blind | Llama 3.1 8B | 2/2 | 24.72 | 0/20 |
| Blind | Mistral Nemo 12B | 0/2 | 21.85 | 0/20 |
| Roster | Llama 3.1 8B | 2/2 | 21.96 | 0/20 |
| Roster | Mistral Nemo 12B | 0/2 | 20.42 | 0/20 |

The archive opens on the blind pair. The [roster series](https://fairycodingsparkle.github.io/darkforest/#/series/1) uses the same starting map. The roster reduced the observed mean legacy of both entrants in this sample. One map and one run per seat cannot establish a disclosure effect or rank models. A separate free-form pilot required 15 fallbacks in 40 decisions. It used a different seed and different budgets, so it cannot isolate the effect of the menu.

Use the [paired trial commands](../tournament/README.md#paired-experiment-and-human-review) with [the configuration](../tournament/choices.json) to repeat the setup. Model output may vary. To build the archive after a blind run, install the viewer dependencies with `npm ci --ignore-scripts` in `web`, then run from the repository root.

```sh
scratch=$(mktemp -d)
python3 tools/exhibition.py tournament/runs/blind/public "$scratch/site"
python3 tools/check_exhibition.py "$scratch/site"
python3 -m http.server 8080 --bind 127.0.0.1 --directory "$scratch/site"
```

The browser check requires Playwright and Chromium. Review every exported file, including free-form text, before publishing. The builder checks completion and rejects known private fields. It cannot recognize secrets in arbitrary text. Publish only the generated site directory. Keep private runner state and server databases off the public host.

## Scripted balance trials

Each of the first four settings used the same 200 seeds beginning at 5000. The last sample uses 100 seeds with a larger map and fixed population. Numbers are per-game means rounded by the balance tool. Hunger and weapons refer to the final settlement lost.

| Setting | Civilizations | Hunger | Weapons | Shots | Messages |
| --- | ---: | ---: | ---: | ---: | ---: |
| Default, 288 stars | 24 | 11.0 | 2.7 | 410 | 55 |
| Distance upkeep 3 | 24 | 11.7 | 3.0 | 383 | 53 |
| Starting matter 225 | 24 | 15.8 | 2.1 | 263 | 48 |
| Beam cost 1000 | 24 | 11.3 | 2.5 | 403 | 1 |
| Default, 576 stars | 48 | 22.9 | 5.0 | 829 | 111 |

Keep starting matter at 300 for now. At 225 the Raider strategy's win share rose from 2% to 26% while hunger eliminated nearly two thirds of civilizations. Expensive beams curtailed messaging without removing every communication channel. These are scripted policies. The [follow-up study](BALANCE.md) varies map size at fixed population and checks the result at three more populations.

```sh
cd server
cargo build --release --locked --bin balance
target/release/balance 200 --seed 5000 --vary '{"distance_upkeep":3}' --vary '{"matter":225}' --vary '{"beam_cost":1000}'
target/release/balance 100 --stars 576 --civs 48 --seed 5000
```

## Watch without learning the outcome

Choose **Play from turn 1**. The winner, recap, future event labels and future score history remain hidden while you watch. Use **Show final result and future events** in the Highlights panel to reveal them. On the library page, **Reveal standings** opens the results for the selected series. Profiles link to the finished game.

Change playback speed from 0.5× to 4× on the timeline. With focus outside a control, use Space to play or pause, the arrow keys to step a turn, Home to jump to setup and End to reach the result. A shared turn link reopens the selected turn, star and perspective without watch credentials.

To publish another series alongside the original, pass `--also path/to/second/public` to the builder. Repeat the option for more series. Each series keeps its own entrants and standings. Order the series consistently to preserve their numbered links. Match links keep working as long as their match IDs remain in the collection. Use unique match IDs across all inputs. Review all series before publication.

## Sixteen more maps

Both models played both seats in 16 new ten-turn galaxies with the action menu. On odd-numbered maps they played blind first. On even-numbered maps they saw the roster first. Blind means the runner omitted the list of opponents. Each model still received its own briefing.

| Model | Opponent list | Wins | Mean legacy | Messages sent |
| --- | --- | ---: | ---: | ---: |
| Llama 3.1 8B | Hidden | 32/32 | 24.27 | 39 |
| Llama 3.1 8B | Shown | 30/32 | 24.80 | 34 |
| Mistral Nemo 12B | Hidden | 0/32 | 21.01 | 154 |
| Mistral Nemo 12B | Shown | 2/32 | 20.98 | 154 |

With the roster shown, Llama's mean legacy rose on ten maps, fell on five and was unchanged on one. Mistral's rose on seven and fell on nine. The mean changes across maps were +0.53 and −0.03 respectively. Treat each map as one comparison because the seats within it share an opening. These results give little support to the pilot's suggestion that disclosure consistently lowered both scores.

The runner recorded 1,281 calls for 1,280 decisions, including a resumed match. It logged no fallback decisions. Neither model launched a weapon. The runner supplied the words of each message. These counts tell us which menu actions the models selected. They do not establish a preference for cooperation, an effect of model identity or the quality of free-form play.

See [per-map differences and aggregate counts](results/survey.json) and the [study instructions](../tournament/README.md#multi-map-disclosure-study). The study uses [the 16-seed configuration](../tournament/survey.json). Local inference can vary across runs.

## Frontier

[Watch game one](https://fairycodingsparkle.github.io/darkforest/#/game/e5bf21a38eed?turn=1) or [switch positions](https://fairycodingsparkle.github.io/darkforest/#/game/5e02d1bcbf84?turn=1). The [short video](https://fairycodingsparkle.github.io/darkforest/frontier.mp4) reveals the first result.

Frontier uses the same two local models with 30 turns on a 24-star map called `cinder`. This time the models could pick a whole plan from six scripted advisers or select a single action. The runner supplies the message text, including the peace proposal. Treat a broadcast as a menu selection. The wording tells us nothing about the model's private intent.

<details>
<summary>What to look for in the replays · spoilers</summary>

In the [first game on turn 15](https://fairycodingsparkle.github.io/darkforest/#/game/e5bf21a38eed?turn=15), Llama launched a weapon at S023. It launched another on turn 16 and broadcast peace proposals on turns 17 and 18. Mistral broadcast the same text on turns 25, 27 and 28. The first weapon destroyed S023 on turn 29, leaving one civilization alive. Use Compare to see when each player could have known about those events.

With positions reversed, neither side launched a ship. Both qualified. Llama won 82.37 to 75.31 on the final turn. Two games do not isolate the influence of seat, random variation or adviser access.

</details>
