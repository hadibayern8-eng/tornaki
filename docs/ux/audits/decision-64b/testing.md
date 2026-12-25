# Testing

## Before the correction (`9f708f5`)

| Check | Result |
|---|---|
| Visibility measured in six settings on the emulator | MDA-055 reproduced at 360 × 640 in both languages, not at 411 × 914 ([figures](visual-comparison.md#measured-visibility)) |
| New privacy tests on the old `sign-in-flow.ts` | 3 failed, as intended; 46 passed |
| Number opened again after leaving it | Still there ([picture](evidence/before/number-abandoned-411-en.png)) |

## After the correction (`b77d466`)

| Check | Result |
|---|---|
| `npx vitest run --project unit apps/mobile packages/i18n packages/tokens` (17 files) | 339 passed |
| `pnpm --filter @tornaki/mobile test:components` (10 files) | 108 passed, 16 of them new |
| Types, lint and format of the app | Passed |
| Evidence index against Git | Passed |

One existing assertion changed, because the approved behavior did: Back from the number entry now leaves an empty number. No other assertion was changed or removed. The new component tests are in `apps/mobile/test/component/screen-messages.test.tsx`. They state the geometry, because Jest has no layout; the real layout is measured on the emulator. The complete suites run in GitHub's CI.

## Journeys on the emulator

360 × 640, 411 × 914 and 411 × 914 with text 1.5, each in English and Arabic: the real API, a temporary database, fake providers.

| Checked in each setting | Result |
|---|---|
| Number entry: field and main button whole above the keyboard | 6 of 6 |
| Refused number: message whole when it appears and with the keyboard, field and button too | 6 of 6 |
| Code entry: starts empty, field and button whole | 6 of 6 |
| Wrong code with the attempts left: whole when it appears and with the keyboard, field and button too | 6 of 6 |
| Delivery not confirmed: the same | 6 of 6 |
| Wrong code while delivery is not confirmed: the same for the wrong code | 6 of 6 |
| Keyboard closed and opened again: same position | 6 of 6 |
| Back from the code: number kept | 6 of 6 |
| Back from the number, opened again: empty | 6 of 6 |
| Signed in and out: number empty | 6 of 6 |
| Scrolled by hand with the keyboard open: stays there, all actions reachable | 2 of 2 at 360 × 640. In the other settings nothing needs scrolling |
| Ten openings of the keyboard at 360 × 640: same position each time | English and Arabic |

**How visibility is measured.** Android reports the part of each element inside the scrolling page. The check compares it with the element's full height and requires it to lie between the header and the keyboard. The 360 × 640 pictures in both languages and a sample of the others were also looked at.

## Failed attempts, and why

| What failed | Cause | Outcome |
|---|---|---|
| Three new component tests on their first run, then two | The test helper and one wrong expectation: a message that is already whole must not move the page | Tests corrected; the app was right |
| The scroll check passed at 411 × 914 although the keyboard had closed | The check did not look at the keyboard | Check corrected and repeated. A swipe on a page with nothing to scroll closes the keyboard. The unchanged app does the same, so this is not new |

## Not checked

- iOS simulator, iPhone and physical Android phones (outside this decision).
- 360 × 640 together with enlarged text. A component test covers a page too small for everything.
- Screen readers by ear, and scrolling done by a screen reader.
- The phone's own Back button (MDA-004, deferred at the time to a later stage).
- Known and unchanged: Jest's warning that a worker did not exit by itself.
