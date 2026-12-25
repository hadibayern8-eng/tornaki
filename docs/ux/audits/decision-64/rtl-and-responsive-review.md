# Arabic, screen sizes and large text

Seen on the Android emulator. iOS and real phones were not used.

## Arabic

| Check | Result |
|---|---|
| Reading direction, alignment, order of icon, text and arrow | Mirrored, as in Astra's Arabic pictures |
| Back arrow and row arrows | Turn around. Other icons and the logo do not |
| Phone number and code | Digits stay left to right, and the value sits at the right under its label, as drawn |
| The masked number inside an Arabic sentence | Keeps its order, with the plus sign at its left |
| Arabic line height | Its own value for each text role, larger than in English; marks are not cut |
| Switching language | Keeps the step and what was typed; sends nothing |
| Busy indicator | At the start of the button, so at the right |

## Sizes

| Size | Result |
|---|---|
| 411 × 914 dp | Actions at the bottom, as drawn |
| 360 × 640 dp | Every step fits without scrolling while the keyboard is closed. With the keyboard open, the number step showed most of the send button and the rest by scrolling. **Corrected by [decision 64A](../decision-64a/visual-comparison.md):** the whole button is visible |
| Text size 1.5 | Rows, fields and buttons grow; nothing is cut or overlaps, and every step still fits without scrolling |
| Wide screens | The column stops at 544 dp. Not captured |

## Measured against Astra

English and Arabic, start screen, in dp, read from the pixels of both pictures. Astra's frame is 390 wide, the emulator 411.

| Distance | Astra EN | App EN | Astra AR | App AR |
|---|---|---|---|---|
| Title to the sentence below (top to top) | 43.5 | 44.6 | 51.0 | 53.0 |
| Row height inside its border | 59.0 | 57.5 to 57.9 | 59.0 | 57.5 to 57.9 |
| From one row to the next | 68.0 | 67.8 to 68.2 | 68.0 | 67.8 to 68.2 |
| Row icon from the edge | 38.0 | 38.1 | 38.5 | 38.5 |
| Row text from the edge | 72.5 | 73.9 | 73.5 | 74.3 |
| Row arrow from the far edge | 36.0 | 36.6 | 35.5 | 36.2 |
| Button height | 57.0 | 55.2 | 57.0 | 55.2 |
| Button from the side | 15.5 | 16.4 | 15.5 | 16.4 |
| Last button from the bottom | 44 | 44.2 | 44 | 44.2 |
| How far the button corner cuts in | 21.0 | 21.0 | 21.0 | 21.0 |

Colours of the background and of the main button are identical in both pictures: `#FFF8F1` and `#492341`. The row and button figures differ by up to 2 dp because the two pictures draw borders and soft edges differently; both are set to 60 and 56.
