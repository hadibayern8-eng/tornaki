# Decision 65 · Mobile application structure (Stage B)

What was wrong with the frame of the signed-in screens, what replaced it, and the evidence. The decision itself (D1 to D6) is in [status](../../../delivery/status.md#mobile-application-structure-stage-b--december-25-2026).

**State: implemented and checked on the Android emulator. Corrected by decisions [65A](../decision-65a/README.md), [65B](../decision-65b/README.md) and [65C](../decision-65c/README.md). Not accepted by the owner.** Stages C and D, and phase 06 checkpoint 4, stay on hold.

| Read | For |
|---|---|
| This page | The seven findings: cause, correction, tests |
| [Mobile navigation](../../../architecture/mobile-navigation.md) | Where Back leads from every screen, and why some are held |
| [Visual comparison](visual-comparison.md) | Astra, before and now, side by side; measurements |
| [Remaining differences](remaining-differences.md) | What still differs from Astra, known limits, questions for the owner |
| [Testing](testing.md) | What was run, what failed on the way, what was not checked |

## In one minute

- Every screen now fills the page: header, title, content, actions. The *You are signed in* panel is gone.
- Back works everywhere, and the phone's Back does the same as the arrow. An open purchase or reward cannot be left by accident with Back. *Correction:* the button *Back to programs* and a changed field still could, until [decision 65A](../decision-65a/README.md).
- Customers have a bottom bar with the three areas that work today. Staff never see it.
- The content inside the frame looks as before. Redesigning it is stage C and D.
- No package, server, database, workflow or business rule changed.

## The findings

| Finding | Cause | Correction | Where |
|---|---|---|---|
| **MDA-002** Every screen inside the sign-in panel | The sign-in result had become the frame of everything after it | Each screen draws itself with `CustomerScreen` or `StaffScreen`. Sign-out moved: customers find it on Account, staff at the end of each screen. The person's name stays visible | `AppScreen.tsx`, `SignedInFrame.tsx`, all signed-in screens |
| **MDA-003** No screen hierarchy | Each feature had added its own tabs and links | One header, one parent for each screen, one bottom bar | `CustomerHome.tsx`, `ui/BottomBar.tsx`, `ui/ScreenHeader.tsx` |
| **MDA-004** Android's Back leaves the app | Nothing listened to it | One listener. The flow store says where Back leads, or that the screen is held | `ui/back.tsx`, `checkout-flow.ts`, `collection-flow.ts`, `customer-flow.ts` |
| **MDA-005** Content under the system bars | A fixed distance at the top that scrolled away | Header, bar and page end use the measured edges. Nothing scrolls under them | `ui/Screen.tsx` |
| **MDA-019** First tap lost with the keyboard open | Inner scroll areas used the default keyboard rule | They are gone; the one scroll area passes taps through | `ui/Screen.tsx` |
| **MDA-045** Redraw every second | A timer at the top of the customer area | The timer lives in the code's countdown. Long lists draw only the rows near the visible part | `CustomerHome.tsx`, `ui/Screen.tsx` |
| **MDA-048** Field and button share a name | The field took the button's text | Each field is named by its label, on every form. Repeated buttons name their program aloud | `CollectionScreen.tsx`, `CashierTiles.tsx`, `ui/Button.tsx` |

## Risks, and what guards them

| Risk | Guard |
|---|---|
| A purchase or payment lost or repeated when a screen changes | Back only reads. Open operations hold Back; each keeps its key until a definite answer arrives. Every other control: since decision 65A. Tests count what the server recorded |
| Two navigation systems | None was added: the existing stores answer where Back leads |
| A late answer shown to another person or on another sale | Each answer carries its sale; every store ends with its session |
| Sign-in changed by the shared parts | The tests of decisions 64A and 64B still pass; Back was checked again on the emulator |

One gap was closed on the way. Before, a payment without an answer that was left through shift close and opened again was sent with a **new** key. The server's own version check already prevented a second payment. Now the app also keeps the original key.

## Evidence

| Folder | Content |
|---|---|
| [evidence/android/](evidence/android/) | Emulator screenshots of the new app. QR and collection codes are covered afterwards; nothing else is altered |
| [evidence/before/](evidence/before/) | The app at `f365c0a`, at 360 × 640 |
| [evidence/comparisons/](evidence/comparisons/) | Astra, before and now, side by side |
| [evidence/index.csv](evidence/index.csv) | Each screenshot with screen, state, role, language, size, text size, commit, reference and board |

The *before* pictures at 411 × 914 are those of the [decision 63 audit](../decision-63/evidence/android/); they are linked, not copied. All people, shops, numbers and codes are synthetic.
