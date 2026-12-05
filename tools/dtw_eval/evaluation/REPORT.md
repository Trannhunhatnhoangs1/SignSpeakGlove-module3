# Open-end Early-exit DTW: dataset evaluation

Unique valid recordings: 483. Excluded 5 invalid files and 2 duplicates.
Host sizeof(DtwMatcher): 18736 bytes (target ABI may differ).

One training medoid per label, symmetric full-reference DTW for medoid selection.
No threshold tuning on held-out samples. First early-exit is the operational decision;
if none, use final accepted result. Continue replay only for final-result comparison.

| Experiment | Correct | Rejected | Early exits | Wrong early exits | Mean saved ms (all samples) |
|---|---:|---:|---:|---:|---:|
| letters | 93/115 (80.9%) | 15 | 82 | 6 | 454.8 |
| dynamic | 0/7 (0.0%) | 7 | 0 | 0 | 0.0 |
| mixed_experimental | 94/122 (77.0%) | 21 | 83 | 6 | 429.8 |

## Per-label accuracy

| Label | Letters | Dynamic | Mixed experimental |
|---|---:|---:|---:|
| A | 3/5 | - | 3/5 |
| B | 4/5 | - | 4/5 |
| C | 3/5 | - | 3/5 |
| D | 3/5 | - | 3/5 |
| DD | 2/5 | - | 2/5 |
| E | 2/5 | - | 2/5 |
| G | 4/5 | - | 4/5 |
| H | 4/5 | - | 4/5 |
| I | 4/5 | - | 4/5 |
| K | 4/5 | - | 4/5 |
| L | 5/5 | - | 5/5 |
| M | 5/5 | - | 5/5 |
| N | 5/5 | - | 5/5 |
| O | 3/5 | - | 3/5 |
| P | 5/5 | - | 5/5 |
| Q | 5/5 | - | 5/5 |
| R | 4/5 | - | 4/5 |
| S | 5/5 | - | 5/5 |
| T | 5/5 | - | 5/5 |
| U | 5/5 | - | 5/5 |
| V | 4/5 | - | 4/5 |
| X | 4/5 | - | 4/5 |
| Y | 5/5 | - | 5/5 |
| xin_chao | - | 0/7 | 1/7 |

## Limits

- Recording-level split: no subject/session IDs. This does not prove performance on new users or sessions.
- Already-cut CSV windows: timing is relative to CSV start, not real onset; no ESP32 timing measurement.
- No unknown/rest/transition recordings: rejection counts do not establish unknown-detection accuracy.
- Mixed static/dynamic bank is experimental; live segmentation is not evaluated.
- Weighting is fixed. No adaptive weights, band/slope constraints, n-gram or BLE. The firmware is outside this offline evaluation.
- If this holdout is used for tuning, it becomes validation data; collect a fresh final test set.
