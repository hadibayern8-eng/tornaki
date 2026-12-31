# Decision 80A · Four findings corrected before acceptance

The final corrective pass of Stage C5, after the independent review of `314945b`. Back to the [record of decision 80](README.md).

**Accepted by [decision 81](../decision-81/README.md#1-stage-c5-accepted)** at `8af57f0`, for development, with the new text 24, the first of the two choices in section 3, the second as a rule, and the limit of section 5 for now.

**State before acceptance (December 31, 2026):** implemented, awaiting independent verification. **Neither decision 80A nor Stage C5 is accepted.** C6 to C8, stages D, E and F, phase 06 checkpoint 4 and OPS-DB-01 stay on hold; OD-06 is undecided. Every pilot and production requirement stays as it was.

**C5-01 to C5-04** are the findings of this review. They are not C5-F01 to C5-F08, the [faults of decision 79](../decision-79/findings.md#1-faults).

## 1. What the owner approved

| | Approved for development |
|---|---|
| D1 | 28 of the [29 texts](words.md) of decision 80; text 24 is replaced (section 4) |
| D2 | The [five visual differences](astra.md#approved-by-decision-80a). What only a phone can show stays to be checked there |
| D3 | The limit on reading brands again, C5-R01, for now, with an exact description (section 5) |
| D4 | The business decisions of decision 80 stay |
| D5 | Still required, at the times already set: the Arabic read by a native reader, legally approved consent wording, real notification permissions, recovery across a restart |

## 2. The findings

Each was first asked for in a test on the unchanged code of `314945b`.

| | Confirmed | What happened | Cause |
|---|---|---|---|
| **C5-01**, high | Fully, both sequences | After *Check what is saved*, the wording shown before stayed usable, although the same answer brought a newer one or said that there is none | `check()` took the brands from the answer and ignored its wordings. Beyond the report: a list read in several pages kept the wordings of its **first** page, and an older page of *Show more brands* could bring an old wording back |
| **C5-02**, medium | Fully, both sequences | *Saved: … is on* stood beside a switch that was off, or beside a failed read | A read that had waited for the change kept its message whatever that read said |
| **C5-03**, medium | Fully | Opened again, the page was satisfied with the read of the visit before, and waited for it | `open()` returned any read on its way |
| **C5-04**, medium | **The gap in the flow: yes. A way for a customer to reach it: none found** | The flow accepted the wording of either language | It looked for the wording's number among both. The page itself always offered the text of its own language |

## 3. The corrections

All in [`preferences-flow.ts`](../../../../apps/mobile/src/preferences-flow.ts), which stays the one owner of these operations, and one effect in [`PreferencesPages.tsx`](../../../../apps/mobile/src/preferences/PreferencesPages.tsx).

| | Now |
|---|---|
| **C5-01** | Every answer that lists brands, that of *Check* included, brings its wordings and whether consent is possible. The read that **began last** decides, as it does for the brands. No request was added. The new text is shown, and only a new press agrees to it |
| **C5-02** | After each read the message is compared with what is then known. It stays if they agree and ends if they do not. If the read that waited fails, a success ends too. A refusal and a change in doubt stay |
| **C5-03** | Leaving ends the claim of any read on its way. Each visit reads once for itself; an answer to an earlier visit is dropped, also a failure. Within a visit nothing is read twice, and going between list, brand and device reads nothing |
| **C5-04** | The page tells the flow in which language it is drawn, together with drawing it, and that it is gone. A grant needs the current wording **of that language**; without a page there is none. Page and flow ask the same function, `consentWording` |

**A change in doubt is not a new grant.** *Retry* sends the same body under the same key, also after a change of language or a newer wording; the server judges it. *Check* only reads.

**Two choices worth knowing**

- A success that arrives **while** a read is already running stays if that read then fails. It is newer than the read, so nothing contradicts it.
- If the last read of the list failed, *Check* does not unlock consent by itself: the page still offers to read again. That is the careful side.

**Unchanged:** the server and its contracts, the database, packages, native settings, workflows, the website, the cashier's pages, the shared rules in `packages/domain`, one change at a time, and the warnings on Profile and before signing out.

## 4. Text 24

`messages.device.denied`, on the page about this device when its notifications are blocked.

| | Before | Now |
|---|---|---|
| English | Your preferences are saved. Allow alerts from device settings if desired. | Notifications are disabled on this device. You can enable them in your device settings. |
| Arabic | تفضيلاتك محفوظة. يمكنك السماح بالتنبيهات من إعدادات الجهاز. | الإشعارات معطّلة على هذا الجهاز. يمكنك تفعيلها من إعدادات الجهاز. |

A blocked phone says nothing about whether a change was saved. The title, the button to the settings and the other states are unchanged. This version cannot receive notifications, so the state exists only in tests with a simulated permission. **No new picture was taken**, and none of decision 80 shows this text.

## 5. C5-R01: how many brands are read again

Accepted for now; no other paging was built. A visit, a return from the background, *Try again* and *Dismiss* read the list again from its start:

| | |
|---|---|
| **Usually** | As many brands as were loaded, in pages of up to 50 and **at most 4 requests: 200 brands**. Of 220 loaded brands 200 remain |
| **While a brand's page is open** | Reading goes on until that brand is found, also under the page about this device: with brand 220 open, 5 requests and all 220 remain. At most **50 requests**, one after the other. A brand not found by then counts as gone: its page closes and says so |
| **The rest** | *Show more brands* continues where the list ends, 20 at a time |
| **Check what is saved** | Its own limit: 50 pages of 20, 1,000 brands. Beyond them it says that it did not find the brand; *Retry* still works |

**What remains:** somebody with more than 200 loaded brands has to press *Show more brands* again after a visit or a return, and the place in the list may move. With very many brands an open page can cost up to 50 requests. Nothing is lost: a brand that is not loaded keeps its settings on the server.

## 6. Tests

Targeted, by the [policy](../../../testing/test-strategy.md#local-testing-policy). Every answer is held and released by a gate in the test, never by waiting. What is checked is the request that left, with its wording and key, and how many reads were made.

**Before and after.** The final tests were run against the flow of `314945b`, which got only an empty `present()` so that a missing function is not counted as a fault.

| | New tests in the flow | Failed on `314945b` | Now |
|---|---|---|---|
| C5-01 | 8 | 7 | Pass |
| C5-02 | 27 | 15 | Pass |
| C5-03 | 6 | 4 | Pass |
| C5-04 | 11 | 7 | Pass |
| C5-R01 | 1 | 0: describes what is | Pass |

The tests that passed before hold protections that had to stay: results that agree, a refusal, a change in doubt, the same request again after a change of language, no second read within a visit. On the page, 7 of 7 new tests of the findings failed before and pass now; two more hold text 24 in both languages.

| Check | Result |
|---|---|
| Flow: [`preferences-corrections.test.ts`](../../../../apps/mobile/test/preferences-corrections.test.ts), [`preferences-devices.test.ts`](../../../../apps/mobile/test/preferences-devices.test.ts) | 92 passed |
| Pages: [`preferences.test.tsx`](../../../../apps/mobile/test/component/preferences.test.tsx), and navigation, Profile and signing out | 127 passed |
| Texts, navigation, answers of the server, index of pictures, the customer's area | Successful |
| Types, lint, format, documentation links | Successful |
| Maestro on the Android emulator, one run each | 3 passed: [`navigation-p65`](../../../../apps/mobile/e2e/phase06/navigation-p65.yaml), [`profile-p73`](../../../../apps/mobile/e2e/phase06/profile-p73.yaml), [`profile-p73-ar`](../../../../apps/mobile/e2e/phase06/profile-p73-ar.yaml), which decision 80 had adapted and not run |

**One existing file was adapted:** `preferences-devices.test.ts` now says in which language its page is drawn. Nothing it expects changed.

**Not run on this computer:** complete suites, PostgreSQL, browser and Docker tests, and the ten journeys of decision 80, whose pages did not change. The full regression of the pushed commit runs on GitHub and is reported to the owner.

## 7. Limits

Those of [decision 80](README.md#5-limits) stay. The five visual differences, the blocked permission and everything native were not seen on a physical phone or in an installed build.
