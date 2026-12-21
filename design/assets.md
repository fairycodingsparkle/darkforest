# What things look like, and why

Every asset starts from something real. [numbers.py](numbers.py) reproduces the figures. Canon marked **proposed** is waiting for syn and Avesta.

## The rule that shapes everything
Across light-years, nobody sees a ship or a city. They see a point of light, and work out the rest from its colour, brightness and timing. So there are two views:
- **Far:** anything you don't own is a point, a colour and a brightness over time. The map never draws a shape the player couldn't know.
- **Near:** full detail, only for your own worlds, what a probe or scan has reported, and replays.

Colour means temperature, and ownership is a ring around the star. The current player UI colours stars by owner, which should change.

## Assets
| Asset | Real basis | What you see | What it tells the player | Agent |
|---|---|---|---|---|
| Dwarf | Red dwarf, 3,000 K | `#ffb96e`, small, with sudden flares | Poor, and too faint to hide in | stars |
| Yellow star | Like the Sun, 5,800 K | `#fff2eb`, steady | Ordinary | stars |
| Bright star | 7,500 to 9,500 K | `#ebedff` to `#d1dcff` | Rich | stars |
| Giant | Red giant, 3,700 to 4,500 K | `#ffcd96` to `#ffdebc`, huge, slowly pulsing | Rich, and its own changes drown out whoever lives there | stars |
| Living world | Collectors around a star, warmed to 300 to 400 K | Near: a thin swarm crossing the star. Far: irregular dips, and extra heat at 7 to 10 µm | How developed it is. Dips have a real precedent: Boyajian's Star, by up to 22% | habitats |
| Capital | The oldest and densest swarm | Rings of radiators, dull red at the hot end | The one to protect | habitats |
| Running dark | Work stops and heat goes into ice | Lights out, radiators folded, ice slowly melting | How long you can stay hidden | habitats |
| Fort | A screen of dust far from the world | A faint glittering shell, thinner after each hit | Defence left | habitats |
| Decoy | A huge, cheap sheet of warm foil | Near: obviously empty. Far: the same as a town | Nothing, which is the point | habitats |
| Dead world | Impact of about 4×10²³ J, the scale that ended the dinosaurs | A flash, a glowing world cooling over years, then a dark one under a normal star | Someone fired | habitats |
| Colony ship | 0.6c, braking engine first | Far: a hard blue-white point that brightens as it comes, up to 16 times by motion alone. Near: long, with big radiators and a scarred bow | Settlers | ships |
| Slow weapon | 0.25c, no brakes | A launch flash, then almost nothing. Its nose is near room temperature | A long warning, if you saw the flash | ships |
| Fast weapon | 0.75c, no brakes | A launch flash, then a nose at about 800 K: heat, but barely any visible light | One turn of warning | ships |
| Probe | Small, cold and black | A gap where a star should be | You're being watched | ships |
| Relay | A mirror or repeater | A brief glint in the wrong place | The sender is somewhere else | ships |

Messages and scans are light, so they are drawn as light: a **beam** is a thin line seen only at its ends, a **hail** is a growing shell, and a **scan** is a shell that comes back.

## Canon, proposed
**These change the story and no rules.**
1. **A weapon kills the world, and its star keeps shining.** Blowing up a star like the Sun takes about 10¹⁸ times the energy of the impact above.
2. **A turn is about six and a half years.** That makes the stars on v2's maps as far apart as the Sun's real neighbours.
3. **Fast weapons have a quarter of the mass.** Each kilogram at 0.75c carries 15.6 times the energy it does at 0.25c, so v3's fourfold price is right.
4. **Weapons seem to outrun light.** Seen from the target, a fast weapon crosses three light-turns in one turn, because it follows close behind the news of its launch.
5. **Forts are dust.** One gram struck at 0.75c releases about 11 kilotons, so a thin screen breaks up a weapon and is used up doing it.

**These would change rules, so they need the simulator.**

6. **Settlers brake, weapons don't.** A colony ship points its engine at its destination to slow down, so it shines at whoever lives there.
7. **Heat can be delayed but not hidden.** Running dark stores it, and later it has to come out.

## Where we bend reality
- **Speeds.** Nobody knows how to build anything this fast. The speeds are the game's, and what follows from them is real physics.
- **Nose temperatures** assume one atom per cubic centimetre and that all the energy stays in the front surface. Fast particles really go deeper, so treat them as upper estimates.
- **The haze on the map isn't dust.** At this scale even a cloud of 100 atoms per cubic centimetre dims light by only 0.05 magnitudes per light-year. The haze shows how old and uncertain your knowledge is.
- **Heat is invisible to the eye.** Showing it needs an infrared view, clearly labelled.
- **Flat map.** Real stars are spread in three dimensions.

## Sources
- Spacecraft and interstellar gas: [Hoang et al. 2017](https://arxiv.org/abs/1608.05284), which covers up to 0.5c. Faster is our own estimate.
- Heat from collectors around stars: [Project Hephaistos](https://arxiv.org/abs/2405.02927). Its candidates are unconfirmed and may be background galaxies.
- Boyajian's Star: [NASA JPL](https://www.jpl.nasa.gov/news/mysterious-dimming-of-tabbys-star-may-be-caused-by-dust/). Dust is the likely cause there, not builders.
- Slowing down between stars: [Gros 2017](https://arxiv.org/abs/1707.02801).
