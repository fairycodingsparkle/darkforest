# What things look like, and why

Every asset starts from something real, and shows a quantity from the version 3 rules. [numbers.py](numbers.py) reproduces the figures. Anything marked **proposed** isn't agreed yet.

## The rule that shapes everything
Across light-years, nobody sees a ship or a city. They see a point of light, and work out the rest from its colour, brightness and timing. So there are two views:
- **Far:** anything a civilization doesn't own is a point, a colour and a brightness over time. When the viewer shows one civilization's view, it never draws a shape that civilization couldn't know.
- **Near:** full detail, for a civilization's own worlds, whatever a probe or ping has reported, and the viewer's view of the whole galaxy.

Colour means temperature, and ownership is a ring around the star.

## Stars
| Asset | Real basis | What you see | What it stands for |
|---|---|---|---|
| Red dwarf | 3,000 K, by far the most common | `#ffb96e`, small, with sudden flares | Scenery |
| Sun-like star | 5,800 K | `#fff2eb`, steady | Scenery |
| Hot star | 7,500 to 9,500 K | `#ebedff` to `#d1dcff` | Scenery |
| Red giant | 3,700 to 4,500 K, rare | `#ffcd96` to `#ffdebc`, huge, slowly pulsing | Scenery |
| Matter | Belts of rock and ice | A full belt that thins to nothing | `matter`, from 300 to 0 |

The rules treat every star alike, so its type must never look like information.

## Settlements
| Asset | Real basis | What you see | What it stands for |
|---|---|---|---|
| World | Collectors around a star, warmed to 300 to 400 K | Near: a swarm crossing the star. Far: irregular dips, and extra heat at 7 to 10 µm. Boyajian's Star is the real precedent, with dips of up to 22% | `development`, 1 to 8 |
| Capital | The oldest and densest swarm | Rings of radiators, dull red at the hot end | `capital`, which can move |
| Idle world | Work stops, but warm things cool slowly | Lights out, radiators fading | `active` below `development` |
| Fort | A screen of dust far from the world | A faint glittering shell, thinner after each hit | `forts`, 0 to 3 |
| Burn | Heat wasted on purpose | Near: bare heaters and nobody home. Far: the same as a town | `burn` |
| Starving world | The belt is gone | The swarm going dark a piece at a time, over years | Unsupplied, losing one development a turn |
| Dead world | An impact of about 4×10²³ J, the scale that ended the dinosaurs | A flash, a glowing world cooling over years, then a dark one under an unchanged star | `world_lost` |

## Craft
Everything flies at one of three speeds, and light behaves differently at each.

| | Slow, 0.25c | Half, 0.5c | Fast, 0.75c |
|---|---|---|---|
| Launch cost | 1× | 2× | 4× |
| Warning over three light-turns | 9 turns | 3 turns | 1 turn |
| How fast it seems to come at you | 0.33c | 1c | 3c |
| Its light, seen from ahead | 3× brighter | 9× brighter | 49× brighter |
| Its nose | 290 K | 520 K | 820 K |

| Asset | What you see |
|---|---|
| Settlers | Far: a braking engine pointed at their new home, growing brighter **(proposed)**. Near: long, with big radiators and a scarred bow |
| Weapon | A launch flash, then almost nothing. No brakes, because it isn't stopping |
| Probe | Small, cold and black: a gap where a star should be |
| Relay | A repeater that glints from the wrong place. Works for 40 turns |

Messages and pings are light, so they are drawn as light. A **beam** is a thin line seen only at its ends, a **call to everyone** is a growing shell, and a **ping** is a shell that comes back.

## Canon
1. **A weapon kills the world, and its star keeps shining.** Version 3 says the same. Blowing up a star like the Sun takes about 10¹⁸ times the energy of the impact above.
2. **A turn is about six years** (proposed). That makes the stars on version 3's maps as far apart as the Sun's real neighbours.
3. **Faster craft are lighter** (proposed). The launch costs work out if a half-speed craft has 42% of a slow one's mass, and a fast one 26%.
4. **Fast weapons seem to outrun light** (proposed). Seen from the target, one crosses three light-turns in a single turn, because it follows close behind the news of its launch.
5. **Forts are dust** (proposed). One gram struck at 0.75c releases about 11 kilotons, so a thin screen breaks up a weapon and is used up doing it.
6. **Settlers brake, weapons don't** (proposed, would change rules).
7. **Heat fades, and never just stops** (proposed, would change rules).

## Where we bend reality
- **Speeds.** Nobody knows how to build anything this fast. The speeds are the game's, and what follows from them is real physics.
- **Nose temperatures** assume one atom per cubic centimetre and that all the energy stays in the front surface. Fast particles really go deeper, so treat them as upper estimates.
- **The haze on the map isn't dust.** At this scale even a cloud of 100 atoms per cubic centimetre dims light by only 0.05 magnitudes per light-year. The haze shows how old and uncertain knowledge is.
- **Heat is invisible to the eye.** Showing it needs an infrared view, clearly labelled.
- **Flat map.** Real stars are spread in three dimensions.

## The light field
`field.js` and `field.wgsl` draw a sky of light in WebGPU, with no framework. A star's cloud is as bright as its last reading and as wide as that reading is uncertain. It was written for version 2's map and hasn't been fitted to the viewer yet.

## Sources
- Spacecraft and interstellar gas: [Hoang et al. 2017](https://arxiv.org/abs/1608.05284), which covers up to 0.5c. Faster is our own estimate.
- Heat from collectors around stars: [Project Hephaistos](https://arxiv.org/abs/2405.02927). Its candidates are unconfirmed and may be background galaxies.
- Boyajian's Star: [NASA JPL](https://www.jpl.nasa.gov/news/mysterious-dimming-of-tabbys-star-may-be-caused-by-dust/). Dust is the likely cause there, not builders.
- Slowing down between stars: [Gros 2017](https://arxiv.org/abs/1707.02801).
