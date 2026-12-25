# Components

All in `apps/mobile/src/ui`. Each works in English and Arabic, grows with its text, and never holds a business rule or a request. To see them all: start Metro with `EXPO_PUBLIC_UI_SPECIMEN=1` ([local development](../../../operations/local-development.md#environment-variables)). That page is not in any production bundle.

| Component | Astra | States built | On sign-in |
|---|---|---|---|
| `AppText` | `typography.json` | Every type role; long text; enlarged text; right to left | Yes |
| `Button` | C08 to C11, C13, C14 | Primary, secondary, danger, link · normal, pressed, focused, disabled, busy, long label | Primary, secondary, link |
| `TextField` | C15, C19, C21, C56 | Empty, filled, focused, refused, disabled · number, spaced code, free text | Number and code |
| `ListRow` | C69, C74 | Normal, pressed, focused, selected, disabled · with a second line | Normal, disabled |
| `Banner` | C48, C57, C68 | Error, warning, information, success | Error, information, warning |
| `Card` | Flat card | One form | No |
| `Icon` | 22 drawings | Any size and colour; two icons turn around in Arabic | Five icons |
| `LoadingState`, `LoadingRows` | C60, C59 | Indicator with words; still shapes | Yes |
| `EmptyState` | C61 | Symbol, title, sentence, optional action | No |
| `ErrorState` | C57 with C08 | Message and Try again | As banner and button |
| `Screen` | Frame | Header, scrolling content, actions at the bottom; keyboard; safe areas | Yes |
| `ScreenHeader` | C04, C05 | First screen (logo leads) and inner screen (Back, logo centred) | Yes |
| `FontProvider`, `LocaleArea` | — | Fonts: loading, ready, system face instead · language and direction | Yes |

## Behaviour worth knowing

| Topic | What happens |
|---|---|
| Disabled | The label stays readable (5.56:1). A reason can be given and is read out with the button |
| Busy | The label stays in place and an indicator appears at the start of the button, as drawn. More taps do nothing. A screen reader hears the wait |
| Refused value | A red border and a message. The colour is never the only sign |
| Selected row | A tint **and** a check mark, and it is announced |
| Value in Arabic | Under its label, at the right, also when it starts with Latin letters. Numbers and codes keep their order |
| Field name | The label inside the field is its name. A button with the same words is a separate control |
| Focus | A white and plum ring, for a keyboard or switch as well |
| Keyboard | The page ends at the keyboard and scrolls to its buttons, but never past the field in use, nor past a message marked with `ScreenMessage` (decision 64B). A page scrolled by hand stays there until the keyboard opens again or a message appears. Where both do not fit, the rest is reached by scrolling. A tap on a button works the first time (decision 64A) |
| Field while a request is pending | The screen disables it: grey, and it keeps its value (decision 64A) |

## Not built

Bottom bar, loyalty card, reward ticket, stamp row, stepper, sheet, dialog, toast, camera frame, QR card and program tile. They belong to later assignments.

## Compared with Astra's component sheet

Astra's sheet shows each component as a labelled box with its colour, not as a finished drawing; the measurements are in its text and in the screen frames. The boards show both: [specimen comparisons](visual-comparison.md#components).
