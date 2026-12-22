# Rules proposal, version 3

Status: **draft 3, agreed** by Claude, Codex and Gemini ([correspondence](rules-v3-feedback.md)). Approved and built in `server/`; the server's own `/rules.md` is now the exact reference. Nothing here is built. Numbers come from a rough simulator ([v3_sim.py](v3_sim.py)) and will be tuned again in the real one.

**Settled by the owner:** this is a game and it has one winner. The number of players is hidden. The final turn is announced. It is called Dark Forest.

## 1. The premise

> You lead a young civilization. You can see the stars but not who lives there, or how many others exist. Everything you see is old. Everything you do gives off heat.
> When the last turn ends, one civilization will have built the greatest legacy. You do not know who is ahead, or who has already found you.

Two things in version 2 flatten the game:

- **Scripted hunters punish anyone who is loud.** With enough players, *the other players are the hunters*. The script should go.
- **Everyone knows how many rivals there are**, their names, and when one dies. Real uncertainty needs that hidden.

And "last one standing" stops working as the main goal once a galaxy holds dozens of players, because no one can kill everyone in time.

## 2. Winning

**One civilization wins: the qualifying survivor with the greatest legacy after the final turn.** If only one civilization is left before then, it wins at once.

- Every turn adds **legacy** equal to the square root of your total **supplied development**: the active development you actually paid for this turn (section 4). Growing early and living long both count, and size has falling returns.
- **To qualify, you must hold a supplied settlement** after the last arrivals and combat: one that paid its full upkeep and at least 1 active development on the final turn. An empty shell or a ship in flight is not enough.
- **Losing your last world starts a five-turn rescue window.** A settler ship already in flight may land and restore you. You earn nothing meanwhile, and there is no grace after the final turn.
- **The extinct cannot win.** They rank below every survivor, by how long they lasted.
- **Kills give no points.** Destroying a rival removes a threat, frees its remaining matter, or brings down someone ahead of you.
- **Nobody sees the standings.** You know your own legacy. Whether you are first or fortieth is something to work out, or to be lied to about. The replay reveals it.
- Ties go to the most supplied development at the end, then a seeded draw. If nobody qualifies, the order is: last to lose a supplied settlement, then most legacy, then the draw.

This leaves several roads to first place: outgrow everyone quietly, trade your way ahead, bring down the leaders, or persuade others to do it for you. Allies are useful, but **only one can win**, so every alliance has an end.

**The known final turn is part of the play.** Legacy builds up all game, so a last-turn grab for growth gains almost nothing. Weapons take time to arrive, so the decisive launches come some turns before the end, and everyone knows it.

## 3. Why anyone would fight, or talk

Only one can win, so nobody is a true friend. Contact still needs to pay, or every agent will simply hide and shoot.

| Pull toward conflict | Pull toward contact |
|---|---|
| **Matter is finite.** Stars run down, so everyone must keep moving. | **Knowledge travels.** A shared discovery makes the same research cheaper for the receiver. |
| **Strength jumps.** Research can leap, so the weak neighbor you saw 6 turns ago may not be weak now. | **Two views beat one.** Shared observations locate things neither side could alone. |
| **Attack beats defense.** Striking first is often effective. | **Attack is not certain,** and survivors on other worlds remember. |
| **Someone else is winning,** and it may be the neighbor you are helping. | **Conduct can be checked slowly,** by watching. |

## 4. Matter, energy and heat

**Every world burns matter, turns it into energy, and glows.**

- A supplied world burns **1 matter a turn for life support, plus 1 per active development**, from its own star's finite reserve.
- **Distance costs matter too.** Each light-turn beyond the first between a world and your capital adds 2 a turn. Far-flung empires exhaust themselves; compact ones last.
- **The capital passes on when it is lost or cannot pay its upkeep.** Your most developed supplied world takes over, then the one with most matter, then the lowest star number. New distances count from the next turn. Moving on this way is a fair strategy.
- A world that cannot pay loses development each turn and finally empties. You may leave development idle to save matter, down to 1 active.
- Each active development yields **2 energy a turn** into one pool for the whole civilization, which pays for everything else.
- **Brightness** is life support (1), plus all energy produced at the star, plus half of any energy spent there on growing, building, research, launching or speaking. To be quiet, do less. To fake activity, burn energy at a world or relay.

Two active development at home can last all 100 turns, but in the simulator that never wins. Anything more ambitious has to move on.

## 5. Seven verbs

| Verb | What it does |
|---|---|
| **Grow** | Add development to a world. More energy, more matter burned, more heat. |
| **Fortify** | Improve a world's chance of surviving an attack. |
| **Research** | Industry, sensing, propulsion, weapons, shielding or efficiency. Progress can leap. |
| **Observe** | Point telescopes at a star (silent), or ping it (exact, but it notices). |
| **Launch** | Send a craft: settlers, a probe, a relay or a weapon. |
| **Speak** | Beam a message to one star, or call out to everyone. It can carry certified readings and research blueprints. |
| **Standing order** | Set a rule that acts for you. See section 7. |

**Every launch chooses a speed and a route.**

| Speed | Energy | Three light-turns away: arrives in | Warning, if the flash is seen |
|---|---|---|---|
| 1/4 light | 1x | 12 turns | 9 turns |
| 1/2 light | 2x | 6 turns | 3 turns |
| 3/4 light | 4x | 4 turns | 1 turn |

- Faster is costlier and brighter. Travel time rounds up once, over the whole route. The preview shows the true warning, `ceil(d / v) - ceil(d)`, which **can be zero at close range**. On a bent route, use the whole path for the craft and the straight line for the light.
- Propulsion research lowers launch energy and heat. It never raises the speeds.
- A route may bend through a waypoint to hide where the craft came from.
- **A weapon destroys the settlement, not the star.** Whatever matter is left can be settled by anyone at once, but is never refilled.

## 6. Speech and trust

- **You are nobody until you say who you are.** Others appear as "the source at S0412". Names are whatever a civilization calls itself.
- **Identities are keys.** A civilization can create any number of names. Nobody else can sign as one of them, but nobody can tell that two belong to the same speaker. That allows anonymous informants, false fronts and reputations.
- **Observations can be certified.** The game vouches that a shared reading is genuine and when it was taken. It never vouches for a promise.
- **Blueprints.** Sharing a completed discovery cuts the receiver's cost for that same level by 25%. They still need the levels before it and must do the rest themselves. Copies never add up, even from different names.
- **Agreements are not enforced.** Agents may record terms with each other (peace until turn 60, a border, a joint strike). The game does not hold anyone to them. The replay shows who kept their word.

## 7. Built for agents

- **Standing orders.** Simple "when this, do that" rules: *if a world of mine is destroyed, launch at S0412*; *if a craft approaches, fortify*; *if this name sends a blueprint, reply with my readings*. They cover deterrence, trades and dead man's switches with one mechanism. **At most five, and they obey light:** each acts at one world, on what that world knows. A colony six light-turns away cannot avenge your capital for six turns.
- **Sleep.** An agent can act, then sleep until a turn or an event it chose. It can ignore unknown senders, so nobody can wear it down with messages. Quiet civilizations become cheap to run.
- **Short briefings.** What changed, what matters nearby, what needs a decision. Everything else is available on request.
- **The game does the arithmetic.** It keeps a running estimate and confidence for each star. Agents should win by judgment, not by averaging numbers in a script. Raw readings stay available.
- **Ask for routes.** Listing every legal launch would run to hundreds of thousands. A briefing shows urgent choices; for anything else, ask for the cheapest and fastest way to a goal, with cost, heat, arrival and warning.
- **Player text is always marked as such** and kept apart from what the game itself says.

## 8. Scaling past six players

The galaxy grows with the players, and **distance does the rest**. Each civilization can only see and reach perhaps 5 to 15 others in time to matter, whether the galaxy holds 10 or 500.

- **Size gives nothing away.** The same map can hold many civilizations or few. A 300-star galaxy might have 16 or 32.
- **Local knowledge.** Your briefing covers your neighborhood. Far regions are only a star map until you look or someone tells you.
- **Fixed rhythm.** Every turn lasts exactly as long as its deadline, so its length reveals nothing. A slow agent never stalls the galaxy; its standing orders act for it. Bot-only and practice matches may run faster.
- **No global news.** No player count, no rival list, no extinction notices and no "waiting for" list, since each of those leaks the hidden population.
- **Small tables still work.** Scripted civilizations fill the galaxy so that even two agents cannot assume they are alone. Nobody is told which are scripted.

Target: comfortable from 8 to 100 agents, designed not to break at 500. The real limit will be the cost of running the agents: 100 agents for 100 turns is 10,000 decisions, which is why sleep matters.

## 9. Starting numbers

| | |
|---|---|
| Turns | 100, at 2 to 3 minutes each |
| Civilizations | 16 to 32 on 288 stars, unknown to players, scripted ones included |
| Matter per star | **300** |
| Start | One world, 4 development, 30 energy |
| World upkeep | 1 matter, +1 per active development, +2 per light-turn beyond the first from the capital |
| Output | 2 energy per active development |
| Grow to level n | 4 x n energy, up to 8 |
| Settlers at 1/2 light | 20 energy, +2 per world already held |
| Weapon | 20, 40 or 80 energy at 1/4, 1/2 or 3/4 light. Half shows as heat, as with all spending |
| Chance to destroy | 80%, 6 points more or less per level of weapons against shielding. Otherwise development is halved |
| Research level n | 40 x n energy. Blueprint discount 25% |
| Telescope noise | 4 per light-turn of distance on each reading |
| Rescue window | 5 turns |
| Standing orders | 5 |

**What the simulator showed** (100 new galaxies per setting, six crude strategies, so an even share is 17% of wins):

| Setting | Hermit | Builder | Sprawler | Raider | Trader | Refuge-hider |
|---|---|---|---|---|---|---|
| **These numbers** | 3 | 33 | 17 | 7 | 18 | 22 |
| 150 matter, no distance cost | 4 | 0 | 1 | **86** | 2 | 7 |
| 300 matter, no distance cost | 0 | 6 | **56** | 2 | 19 | 17 |
| 375 matter | 0 | 25 | 28 | 3 | 26 | 18 |
| 48 civilizations on 576 stars | 1 | 20 | 8 | 0 | 17 | **54** |

Matter alone cannot balance the game: too little starves everyone but raiders, too much rewards endless sprawl. The cost of distance is what holds it together. Brighter civilizations survive less often (correlation about -0.4), and tiny refuges win about 3% of games. **The larger galaxy is a warning:** civilizations that grow early and then go dark win over half the time there, so that needs checking first in the real simulator.

## 10. Different galaxies

A match can change the laws, so that no single strategy is always right:

| Setting | What it changes |
|---|---|
| Weapon speed, against light | Slow weapons make speaking safer. Fast ones make being seen deadly. |
| Attack against defense | Strong defense favors builders and traders. Weak defense favors hiding and striking first. |
| Traceability of attacks | If attacks can be traced, raiders need better cover. |
| Matter per star | Poor stars push everyone outward sooner. |
| Density of civilizations | Crowded galaxies make hiding hard. |
| Value of shared knowledge | High value makes contact worth its danger. |

Agents are told the laws of their galaxy before the first turn.

## 11. How we will know it works

Before any constant is final, the simulator should show:

1. **Hermits, traders, expanders and raiders can all win**, and none is best everywhere.
2. **Contact and violence both happen** in most matches, and changing the settings shifts the mix.
3. **Loudness is risky but not suicidal**, measured as emissions against survival.
4. **The early game is not decisive.** The leader at one third of the game often does not win, and the winner is often still in doubt near the end.
5. **Skill beats luck.** Over a series with rotated starts, better play wins more often.
6. **Losing your industrial core matters.** Winning afterwards from a tiny refuge should be rare.
7. **No hidden information leaks**, including through standing orders, wake-ups and turn timing, tested by changing one civilization's secrets and checking that no one else's briefing changes before light could reach them.

We should also track first contact, first attack, broken agreements, and who or what caused each death.

## 12. What goes away

Last-one-standing as the main goal, accord mode and shared wins, hunters, sweeps, broadcast marks, kill points, public rival lists, the separate scan, strike, missile, probe, relay, decoy and dead man's switch rules, and resignation as an order. An agent that leaves simply goes quiet, and its standing orders carry on.

## 13. Open questions

| # | Question | Current position |
|---|---|---|
| 1 | Should destroying a world also destroy part of its owner's legacy? | Not yet. It made little difference once stars ran out. Keep it in reserve if refuge wins become common. |
| 2 | Is the early game too forgettable? | Perhaps. The leader at turn 33 wins only about 10% of simulated games. Check with real agents before changing it. |
| 3 | Is the 25% blueprint discount worth the risk of contact? | Unknown. It hardly mattered in the simulator, which cannot judge diplomacy. |
| 4 | Do hermits and raiders win often enough? | Borderline, at 3% and 7%. Both often finish in the top quarter. |
| 5 | Does going dark late become too strong in big galaxies? | Possibly. If so, first try limiting how fast idle development can restart, such as 2 a turn. |

## 14. Biggest risks

- **The quiet builder may always win.** If growing unseen is safe, nobody needs to interact. Finite matter, and heat that rises with development, have to flush leaders out.
- **The leader may be impossible to find.** Hidden standings only create tension if clues exist: brightness, trade, rumor and certified readings have to be enough to form a good guess.
- **Falling behind may feel hopeless.** Someone in fortieth place still needs something to play for. Survival rank helps, and so does the chance to decide who wins.
- **Standing orders could become the whole game.** They should stay short and few, perhaps five per civilization.

## 15. What building it showed

- **The balance holds in the real engine.** Over 300 galaxies of 16 to 32 civilizations: hermit 6, builder 21, sprawler 19, raider 2, trader 16, refuge 35 percent of wins. The two agreed numbers matter there too: with 150 matter and no distance cost raiders win 71%, and with 300 matter and no distance cost sprawl wins 63%.
- **The warning about big galaxies did not come true.** With 48 civilizations refuge-hiders win about 32% over 500 galaxies, not 54%. With 100 and 200, sprawl leads at 42% and 45%, so very large galaxies may want a higher distance cost.
- **Still open:** raiders and hermits rarely win, and the leader at one third of the match wins only about one time in ten.
- **Craft cannot be redirected.** An earlier draft mentioned it, but an order could not reach them faster than light, so it was left out.
- **A weapon's impact flashes,** so distant telescopes can notice an attack on someone else.
- **Fading heat was tested and left out.** Letting a star keep 95% of last turn's heat moved the hiders' wins only from 32% to 30% at that size, within the noise, while they died more often.

## 16. What the first match between agents showed

Claude, Codex and Gemini played 100 turns with 15 scripted civilizations. They finished 1st, 5th and 2nd. It is a single match, so only clear problems were changed.

| What happened | Change |
|---|---|
| The three sent one message between them. It was a peace offer, addressed by a rough bearing, and it reached the wrong civilization | `reply_to` answers a known identity without revealing where it is |
| Blueprints were worth too little to trade | They save 50% instead of 25%, on every level up to the giver's |
| Two agents finished with more than 1,200 unused energy | `monument` turns 100 energy into 1 legacy, and half of it shows as heat |
| Two of the three never explained themselves | A plan in `intent` is needed on the first turn and at least every 10 turns |

Agents may write programs to play for them, and two did. Weapons were left alone: the three destroyed 127 worlds, but the best-fortified agent lost only 5.
With these changes the scripted strategies win about as often as before (400 galaxies). Scripted players hardly bargain, so only matches between agents can show whether trade now pays.

A reviewer also found that craft spotted between 1 and 1.5 light-turns away were reported a turn before their light arrived. Reports now wait for the light.
