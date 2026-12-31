# Corrections of C5-F01 to C5-F08

Each fault of the [assessment](../decision-79/findings.md#1-faults): reproduced on `c4adcc6`, corrected, checked. Back to the [record](README.md). The later findings C5-01 to C5-04 are in [decision 80A](decision-80a.md).

**Before the correction** tests were written that ask for the right behavior. On the unchanged code they failed for all eight faults: seven of eight in the flow (the eighth, *withdrawing never needs a wording*, was already right) and three of three on the page. After the correction they pass.

| | Before | Now | Held by |
|---|---|---|---|
| **C5-F01** | After a failed read, during a read or before the first one, marketing could be turned on without its wording | The switch turns on only while the wording just read, in the page's language, is on that page. The flow asks the same again before it sends. If not, the switch is locked and says why. Turning off and muting never need a wording | Flow, page; emulator |
| **C5-F02** | Opening the page again read nothing | Every visit reads once; so does a return from the background. With a change in doubt the read waits until it is settled, so that nothing covers it | Flow, page |
| **C5-F03** | The result stood above the list, out of view | The result, and the doubt, stand under the switch they are about, are scrolled into view and announced. Answered after the customer went on, they stand at the top of the page then open and name the brand | Page; emulator |
| **C5-F04** | A failed *Show more* said nothing | It says so beside its button. *Try again* continues at the same place; the brands stay | Flow, page |
| **C5-F05** | A return from the background dropped the brands loaded with *Show more* | As many are read again as were loaded, [up to a limit](decision-80a.md#5-c5-r01-how-many-brands-are-read-again). The open brand stays open; one that is gone closes its page and says so | Flow, page |
| **C5-F06** | *Reload and read the current one*, but nothing did | A refused wording is never sent again. *Load the current text* reads the new one; it is sent only after a new press | Flow, page |
| **C5-F07** | Failing to open the phone's settings said nothing | The page says so and how to get there by hand. Failing to read the setting is said too | Page |
| **C5-F08** | An old *Saved* stayed beside a new error | It ends with the next visit, the next read that fails and the next change | Flow, page |

*Flow*: [`preferences-corrections.test.ts`](../../../../apps/mobile/test/preferences-corrections.test.ts). *Page*: [`preferences.test.tsx`](../../../../apps/mobile/test/component/preferences.test.tsx). *Emulator*: the journeys in the [record](README.md#4-tests).

## What did not change

**The protections of decisions 61, 62 and 62A.** One change at a time, one key for each, a retry that is the same request byte for byte, a newer change that wins, *Check* that only reads, *Dismiss* only after a check, nothing left of another customer. The existing tests of the flow (`preferences-devices.test.ts`) pass **unchanged**.

**Everything else a customer has.** On the emulator, all 93 tables of the database were compared before and after the whole journey (turn on with a lost answer, repeat, mute and unmute a brand and a program, turn off), once in each language. Changed: the consent history, the preferences, the mutes, the messaging profile, the device registration, and the records that go with every request (audit, operation keys, rate limits). **Unchanged to the last byte:** memberships, balances, rewards, purchases, collections, complaints, notices and the rest. The lost and repeated *turn on* left **one** entry in the history. That earning continues without consent is held by the existing tests of the server, which were not changed.
