# Pictures

Revision 02 beside the app, as whole emulator screenshots. The judgment is the implementer's; independent verification is outstanding.

| Board | English | Arabic |
|---|---|---|
| **Revision 02 beside the app** | [Board](evidence/comparisons/revision-02-en.png) | [Board](evidence/comparisons/revision-02-ar.png) |
| The code page in its other states | [Board](evidence/comparisons/code-states-en.png) | [Board](evidence/comparisons/code-states-ar.png) |
| Pages revision 02 does not draw | [Board](evidence/comparisons/own-pages-en.png) | [Board](evidence/comparisons/own-pages-ar.png) |
| Small screen with large text | [Board](evidence/comparisons/small-large-text-en.png) | [Board](evidence/comparisons/small-large-text-ar.png) |
| Before and after | [Board](evidence/comparisons/before-after-en.png) | [Board](evidence/comparisons/before-after-ar.png) |
| C3-R01 on the emulator | [Board](evidence/comparisons/c3-r01.png) | The same |

Every single picture, with its state, size, language and commit: [index](evidence/index.csv). The pictures were taken while the last corrections were made. What changed between them is the keyboard, the language report and, with large text only, the gaps in the number field; the large-text pictures at 360 dp are from the last version.

## What differs from revision 02

**On purpose, because a rule asks for it**

| Difference | Reason |
|---|---|
| No sentence of agreement; *We'll send a six-digit code via WhatsApp* stands in its place | [R1](design-mapping.md#conflicts): waits for the owner |
| WhatsApp named, and *Never share your verification code with anyone* | R2 |
| The number masked as `+961•••••56` | R3: the server's form |
| A clock instead of seconds when the wait is longer than a minute | R4 |
| Darker example number | R5: legible for weak eyes |
| A line that names the full number the code goes to | Decision 70, V6 |

**Of the platform**

| Difference | Reason |
|---|---|
| Letters: Roboto and the phone's Arabic instead of the drawing's fonts | The app uses the phone's fonts for functional text |
| Keyboard | The phone's own; the drawing shows an example |
| Vertical places differ by some points | Other screen height; the space above the keyboard is shared between the parts |
| Colors differ slightly | The project's palette |

**Added where the drawing is silent**

| Addition | Why |
|---|---|
| Plum edge of the number field in use, red edge when refused | The state must be visible |
| Messages above the field or the boxes | Revision 02 draws no error |
| Ended codes keep two buttons at the bottom | Decision 70, V1 to V3 |

## Large text on a small screen

At 360 × 640 dp with text 1.5 not everything fits on one page. Everything can be reached by scrolling: with the keyboard open *Verify* lies partly under it, and on *New code not confirmed* the second button begins at the edge. No text is cut. The wordmark does not grow with the text.

## What was looked at

Clipped text, order and direction in Arabic, numbers and codes from left to right, buttons under the keyboard, movement when a wait ends or a request runs, the edge of the field in use. Faults found and corrected: [record, part 4](README.md#4-faults-found-on-the-way).
