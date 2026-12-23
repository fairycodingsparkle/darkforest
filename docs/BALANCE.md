# How much room should a civilization have?

**For a mixed field of scripted rivals, start near 12 stars per civilization.** Try 288 stars with 24 total civilizations or 576 with 48. Count both agent seats and scripted seats. Under **Population and rules**, choose **Set 12 stars per civilization** to fill the remaining seats. This sets the count once. Reapply it if you change the map or agent count. Automatic population deliberately keeps the field size uncertain.

At 24 stars per civilization, Sprawler won almost every large game. Doubling distance upkeep reduced that advantage, but fewer civilizations finished with a supplied world. For a game about holding distant territory, select **4 · Double** under **Distance upkeep** or use `{"distance_upkeep":4}` in the rules. Standard upkeep remains 2. These trials measure the six built-in policies. They cannot predict a human or model tournament.

## One population, five galaxy sizes

We ran 30,000 games of up to 100 turns. Four seats followed each policy. Each row below uses 1,000 starts at one map size. Within a size, each setting used the same seeds, initial positions and assignments. Changing the size generates a different map.

| Stars | Stars per seat | Default leader | Sprawler wins at upkeep 2 | At upkeep 4 | Mean qualified at 2 | At 4 |
| ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 216 | 9 | Refuge | 5.1% | 11.1% | 5.68 | 6.40 |
| 288 | 12 | Refuge | 12.5% | 15.3% | 8.66 | 9.83 |
| 360 | 15 | Sprawler | 36.4% | 18.5% | 12.33 | 12.96 |
| 432 | 18 | Sprawler | 68.8% | 20.8% | 15.67 | 15.20 |
| 576 | 24 | Sprawler | 95.9% | 24.9% | 19.40 | 17.79 |

The default field at 288 stars still favors Refuge, which won 42.2%. On the largest map the price of expansion mattered much more. Increasing the energy surcharge for additional settlers from 2 to 4, 8 or 12 yielded Sprawler win shares of 92.9%, 82.0% and 57.6%. Raising distance upkeep to 3 yielded 62.4%. At upkeep 4, Builder and Trader won 37.7% and 36.9% respectively. Hermit and Raider still won no games on that map size.

The 71-point drop for Sprawler at 576 stars had a paired standard error of about 1.5 percentage points. This was an exploratory comparison across several settings. We then checked the same rule on an independent set of seeds.

## A second test with different populations

Each row pairs 500 controls with 500 higher-upkeep games, for 6,000 games in total. Every strategy has the same number of seats in a game. Qualification means holding a supplied world at the end.

| Seats | Stars per seat | Sprawler wins at upkeep 2 | At upkeep 4 | Mean qualified at 2 | At 4 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 12 | 12 | 9.4% | 11.8% | 4.21 | 4.88 |
| 36 | 12 | 18.2% | 14.2% | 13.04 | 14.96 |
| 48 | 12 | 19.8% | 12.2% | 17.58 | 19.72 |
| 12 | 24 | 76.8% | 20.0% | 9.62 | 8.84 |
| 36 | 24 | 99.2% | 26.4% | 29.07 | 26.69 |
| 48 | 24 | 99.8% | 31.0% | 38.92 | 36.08 |

The 576-star map illustrates why player count matters. With 24 seats Sprawler won 959 of 1,000 standard games. With 48 seats it won 99 of 500. Those two estimates use different seeds and populations. Only the changes within a row are paired.

## Reproduce the trials

Follow the [experiment instructions](../experiments/README.md#map-density-and-expansion-cost). Use seeds 12000–12999 for the first study and 42000–42499 for the second. The [density report](results/density.json) and [population report](results/holdout.json) include the full control rules, win counts, mean outcomes and paired changes. In the reports, `sprawl` is an indicator for a Sprawler victory, `starved` counts civilizations whose final loss of a world came from exhaustion, and `qualified` counts qualifying civilizations. The standard errors describe variation between matched seeds.
