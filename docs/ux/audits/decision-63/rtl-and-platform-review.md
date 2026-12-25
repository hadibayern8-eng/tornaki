# Arabic and platforms

English and Arabic were judged separately. The Arabic pictures are in the [comparisons](evidence/comparisons/README.md).

## Arabic

| Point | Result |
|---|---|
| Reading direction, alignment, button order | **Correct** on every captured screen |
| Logo and language link | Correct: they change sides, and the logo is not mirrored |
| Phone numbers, codes, sale references, QR | Correct: they stay left to right |
| Digits | Correct: Western digits everywhere (decision 22) |
| Dates | Readable: `2027/02/23، 10:00 م` |
| Amounts in the app | Correct: kept apart from the Arabic text |
| **Progress bars** | **Wrong:** fixed left to right (MDA-039). The design fills from the right |
| **Offer amount on the website** | **Wrong:** shows `$US 3,50` (MDA-040) |
| Headings | System bold instead of Noto Naskh Arabic Bold (MDA-001) |
| Line spacing | Tight, because no line height is set (MDA-015) |
| Text such as "stamp(s)" | Understandable, but written for both singular and plural in both languages. A wording refinement |
| Long names | They wrap; no text was lost in the captures. Very long names were not tested |
| Changing language | Immediate, and keeps the screen and the data. The choice is lost on restart (MDA-017) |

## Android

| Size | Result on the wallet |
|---|---|
| 411 × 914 dp | Three programs visible; frame and tabs take the upper third |
| 360 × 640 dp | One program visible (MDA-043) |
| 480 × 1067 dp | Works; content is not limited in width |
| Text size 1.5 | No text lost; frame and tabs take about 40% of the screen |

Also seen on the emulator: content passes under the clock and the gesture bar (MDA-005), and the first tap with the keyboard open is lost (MDA-019). For screen readers, the code field carries the name of its button (MDA-048) and the QR countdown speaks every second (MDA-038). When the keyboard is open, a field low in the purchase form can be covered; the app has no rule for it.

## iOS: source review only

Nothing here was observed.

- The same source serves both systems. Every structural finding is expected on iOS too.
- The fixed 48 dp top space is likely too small for phones with a Dynamic Island.
- No bottom inset: low buttons may sit under the home indicator.
- No swipe back.
- The fonts and icons proposed work on both systems.

iOS evidence will come later, by the route in the [visual acceptance standard](visual-acceptance-standard.md#ios).
