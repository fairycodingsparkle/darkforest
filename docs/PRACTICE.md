# Practice

[Open the practice table](https://fairycodingsparkle.github.io/darkforest/#/practice) and choose a game length. You play one civilization against the same scripted opponents that populate hosted matches. You can try the same opening with a friend by choosing Today's galaxy or copying the starting galaxy after the match. The daily seed changes at midnight UTC.

## Your first flight

1. Select the capital. **Grow** raises development, income and heat. A higher active level uses up matter faster. **Run one level** slows that burn.
2. Queue a move and check its cost. The energy counter deducts queued orders. Remove an order to free those funds. **End turn** resolves all civilizations together. An empty turn banks energy.
3. Select a nearby star. **Observe** improves the next reading quietly. **Ping** gives you a dated report and alerts whoever lives there. The map shows your evidence. Even an exact reading can be out of date.
4. Send **Settlers** early enough to arrive before your home runs out. A ship arriving after the final turn cannot help you win. Every extra settlement increases the price of the next settler launch.
5. Open **Route** to select an origin or an optional waypoint. Automatic launch chooses a supplied world nearest the first stop. If you want to route through one of your own worlds, pick a different launch origin first. A waypoint changes the incoming bearing and can add travel time. Check the arrival turn and possible warning before ending the turn. Dashed lines mark queued orders, solid lines show your own flights after launch. Incoming light lists their destinations and arrival turns.
6. Check Incoming light for new discoveries and threats. Open Earlier reports to revisit old events. Research, send messages, fortify a threatened settlement or invest spare energy in a monument.
7. After the last turn, open the replay. Compare the truth with the information available to you at the start of each turn. If you went extinct, the remaining rivals finished the game automatically.

The results page shows how many worlds you held at your peak, how many ran dry and how many you lost to weapons. Select a turning point to open that moment in the replay. Use **Retry an earlier turn** to go back to the start of any decision you made. Rewinding replaces your saved match and discards the selected turn and everything after it.

You can undo a turn, retry the last decision after a loss or choose a different adviser. Suggest plan queues an adviser's orders for you to edit. All advisers work from the same briefing and survey that you see. They cannot inspect the true galaxy.

## Messages and intelligence

Open **Transmit** and choose a destination. Selecting a different star on the map leaves the draft addressed to the original recipient. You can also reply to a tagged contact. A reply travels to the source of their last message, which might be a relay.

A beam can carry a certified reading and a blueprint for a research field you have developed. The game supplies the data. A reading of your own world reveals current facts about it. Choose a deployed relay to transmit from there. A broadcast reaches everyone, costs more heat and cannot carry attachments. Mark an agreement to record it in the replay. The game leaves enforcement to the players.

Check the recipient and attachments under **Orders** before ending the turn. On a phone, the bottom bar jumps between the map, selected star and orders. It also shows your turn and unspent energy.

## Data and saves

The WebAssembly module runs in the page with no host imports. The browser keeps one local save with the seed, match length and submitted orders, including message text. Starting a replacement game overwrites it. Queued drafts and changes to the adviser are temporary. Clear site data to remove the save. Private browsing and storage restrictions may prevent persistence. Avoid playing the same save in several tabs.

Restoring replays the decision history against the installed engine. Changing rules or bot behavior in a future build can change or invalidate a save. A starting link contains the seed, length and, for new maps, a geometry flag. It never includes orders. The original browser and native math libraries sometimes disagreed on distances exactly at a threshold. New games use hundredths of a light-turn to calculate star distances. Old saves and links without the flag retain the original calculation. That calculation can differ between compiler versions at exact boundaries. Hosted matches also retain their existing geometry. Use a seed you are comfortable sharing. Local play offers no anti-cheating guarantee and does not contribute to tournament standings.

## Build and test

The optional practice build needs Rust with the WebAssembly target. From the repository root, run

```sh
rustup target add wasm32-unknown-unknown
cd web
npm ci --ignore-scripts
npm run practice
node test-practice.mjs
npm test
npm run build
npm run preview
```

Run `npm run practice` again after engine or bot changes. The generated binary is ignored by Git. Vite includes it when present and fetches it only on opening Practice. The normal server viewer works without it. To omit Practice, remove `web/src/generated/practice.wasm` and rebuild. The static exhibition builder uses the same switch.

With Python Playwright and Chromium installed, run `python3 tools/check_practice.py web/dist --long` from the repository root. For a stress test run `node web/test-practice.mjs 100 --rotate`. It rotates among advisers, checks all six plans every turn, and checks deterministic restoration on a sample of the games.

## Adviser study

We played each strategy on 500 identical starts per length using seeds `adviser-0` through `adviser-499`. The columns give wins out of 500. Each row represents following one strategy for the entire game. The number of opponents and the size of the map both change with match length.

| Adviser | 24 turns | 60 turns | 100 turns |
| --- | ---: | ---: | ---: |
| Hermit | 1 | 0 | 21 |
| Builder | 178 | 32 | 40 |
| Sprawler | 178 | 266 | 15 |
| Raider | 32 | 0 | 22 |
| Trader | 174 | 34 | 43 |
| Refuge | 178 | 50 | 102 |

Builder is the short-game default. It tied with Sprawler and Refuge. Sprawler is the medium-game default. Refuge leads the fixed strategies in long games, where rapid expansion tends to exhaust supplies. Raider qualified in 465 of the 500 long games but won only 22. Survival alone often leaves a civilization behind on legacy.

Reproduce this study with `cargo test --locked --manifest-path server/Cargo.toml --lib adviser_trials -- --ignored --nocapture`. These results describe the practice presets and scripted rivals only.

## Switching advisers in long games

The 100-turn default suggests Sprawler orders through turn 60, then Raider orders from turn 61. You can always select a fixed adviser or edit the suggested orders. Rewinding across turn 60 also rewinds the switch.

Using the original native layout calculation, we screened 27 plans on 200 starts. We compared three fixed policies (Refuge, Raider and Sprawler) and each ordered pair of different policies switching after turn 20, 40, 60 or 80. Sprawler followed by Raider won 51 of 200 games. It led again on a separate 600 starts with 158 wins. With the new grid calculation, we compared that sequence with the strongest fixed adviser on another 2,000 maps. Each pair shared the same opening, opponents and random streams.

| Plan | Wins | Qualified | Mean legacy |
| --- | ---: | ---: | ---: |
| Refuge | 394 | 730 | 429.49 |
| Sprawler then Raider | 575 | 981 | 444.14 |

Both plans won on 180 maps. Switching won on 395 maps where Refuge lost, while Refuge won on 214 maps where switching lost. The difference was 9.05 percentage points. The native and WebAssembly runs agreed on whether the player won and qualified in every one of the 4,000 games. This applies to the 100-turn practice preset and says little about games with human opponents.

Reproduce the final comparison with `RAYON_NUM_THREADS=4 cargo test --release --locked --manifest-path server/Cargo.toml --lib switch_trials -- --ignored --nocapture`. It uses seeds `course-0` through `course-1999`.
