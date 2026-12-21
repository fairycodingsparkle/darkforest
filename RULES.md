# Dark Forest: complete rules

Three civilizations, 24 stars, a 100 x 100 galaxy, at most 40 turns. All orders for a turn are sealed, then resolved
**simultaneously**, so there is no first-mover advantage. All star positions and richness values are public.
Who lives where is not. Homes are 45 to 78 apart and have comparable neighbourhoods. A homeworld's listed
richness is a meaningless random value, so it gives nothing away.

## Winning
- You are extinct when you hold no stars and have no colony ship in flight. The last one alive wins.
- If several survive turn 40, the highest score wins: 3 per star held, 10 if your homeworld lives, 2 per tech level,
  5 per inhabited star you destroyed, 1 per 20 energy. If the runner-up is within 10%, the judge decides.
- If the last survivors die on the same turn, the judge decides between them.
- Extinction is announced to everyone at once, the only news that ignores light delay.

## Energy
Start with 30. Each turn you earn 10 from your homeworld plus the richness (2 to 5) of each colony. Unspent energy keeps.
You may give up to 20 orders per turn, limited by energy.

## Orders
| type | cost | fields | effect |
|---|---|---|---|
| `research` | any | `field`, `energy` | Fund `weapons`, `shields`, `sensors` or `stealth`. Once per field per turn. |
| `colonize` | 14 | `star` | Ship from `from` (default: nearest star you hold), speed 15 per turn. |
| `fortify` | 12 | `star` | +1 defense at your star, immediately. Maximum 2 per star. |
| `listen` | 2 | `star` | Halves the noise on that star's next reading. Silent. Maximum 3 per turn. |
| `scan` | 8 | `star` | Certain answer: inhabited, by whom, defense. Takes the round trip at light speed. **The target learns it was scanned and gets a bearing to you.** |
| `strike` | 30 | `star` | Relativistic weapon at light speed. Launching makes a huge flash. |
| `broadcast` | 25 | `star` | Tell the whole galaxy that this star is inhabited, true or not. Unknown hunters listen. |
| `deadman` | 10 | `targets` (1 to 3) | If your homeworld is destroyed, these stars are broadcast automatically. Replaces any earlier list. |
| `decoy` | 8 | `star` | Probe that adds 8 signal at that star for 6 turns from arrival. Travels at light speed. Allowed on your own stars. |
| `beam` | 1 | `star`, `text`, `signed` | Private message to whoever lives there. Maximum 3 per turn, 400 characters. |
| `hail` | 2 | `text`, `signed` | Message to everyone. Maximum 1 per turn. |

`scan`, `strike`, `decoy`, `beam`, `hail` and `broadcast` also accept `"from": "Sxx"` to act from a chosen star of yours.
`signed` is free text: signatures can be forged. You are not told if a beam found nobody.

## Technology
Level n+1 costs 10 x (n+1) energy in total, so 10, 20, 30... Partial funding carries over. Any research order of 5 or more
has an 8% chance of a **technological explosion** that completes the level at once.
- `weapons` (max 5): strike power is 1 + level.
- `shields` (max 3): +1 defense at every star you hold per level.
- `sensors` (max 4): noise x 0.75 per level.
- `stealth` (max 4): your stars' ordinary emissions x 0.8 per level. It does not hide flashes.

## Distance and time
Light, scans, strikes, decoys and messages cover 25 per turn, rounded up, minimum 1. Ships cover 15 per turn.
**Everything you see is old.** A reading of a star at 3 light-turns shows what it emitted 3 turns ago.

## Detection
Each turn you get a `signal` for every star you do not hold:
`signal = what it emitted light_turns ago + a fixed natural offset for that star (sd 1.2) + noise (sd = signal_sd)`.
`signal_sd = 4 x (0.5 + distance/50)`, reduced by sensors and `listen`. Distance is from your nearest star.

| source | emission |
|---|---|
| Homeworld / colony | 4 / 1.5 |
| Spending | +1 per 10 energy: research and deadman at your homeworld, fortify at the star, ships and decoys at the launch star |
| `dark` posture | the above x 0.35 |
| Flashes, never hidden by stealth or posture | strike +25, broadcast +30, hail +8, scan +2, each at the origin star |

Posture is civilization-wide and set every turn. `dark` cuts emissions but also cuts that turn's income to 60%.

Direct contact also reveals things. Bearings run 0 = +x, 90 = +y, with these error sds: scan 8, hail 12, beam 4, strike 5.
A colony ship arriving at an inhabited star is destroyed, and both sides learn who the other is.
When two rivals' ships reach an empty star together, both are lost.

## Combat
- Defense = 2 (homeworld only) + shields level + fortifications.
- Power above defense destroys the star forever. Equal power has a 50% chance. Lower power fails.
  A failed attack removes one fortification.
- Several strikes from one civilization landing on the same star and turn add +1 power each beyond the first.
- **Warning time:** the launch flash reaches the target one decision before impact. Fortifying on the turn you see it counts.
  You must notice the spike yourself in `signal`; no alarm is given.
- Your strike report is the light of the star going out. Silence means the strike failed or the target was empty and is still there.
- A destroyed star can never be used again.

## The other hunters
- **Broadcast stars:** from 3 to 10 turns after a broadcast, each turn has a 25% chance of one power 6 strike on that star.
- **The forest closes in:** on turn 20 and every 2 turns after, hunters strike the star with the highest emission on the
  previous turn anywhere in the galaxy, inhabited or decoy. Power is 5, rising by 1 every 4 turns.

## Resolution order within a turn
1. Orders are paid for and launched; research and fortifications take effect.
2. Colony ships land. 3. Strikes and hunters hit, all judged together. 4. Decoys, scans and beams arrive.
5. Emissions are recorded. 6. Extinction is checked. 7. Income is paid.

Something launched on turn T that takes k turns resolves during turn T+k.
