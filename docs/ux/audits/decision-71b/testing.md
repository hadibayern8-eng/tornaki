# Testing

Run on December 29, 2026 on a Windows computer with temporary PostgreSQL 16 databases (the project uses 17, which CI runs). The CI result of the pushed commit is reported to the owner.

Only what this work touches was run here. The whole repository runs in CI.

## Automated

| Check | Result |
|---|---|
| All unit tests | 4,849 passed, 91 files, with this record's own index |
| All mobile component tests | 388 passed, 16 suites |
| Sign-out against the real API (`sign-out.int`) | 14 passed |
| Codes and message language against the real API (`sign-in-resend.int`, `messaging-language.int`) | 29 passed |
| `phase05-queues.int`, the corrected test | 13 passed, **10 runs in a row**, on two databases |
| `phase05-history.int` and `program-detail.int`, which use the same test data | 31 passed, 2 runs |
| Type check, lint, format | Clean, for the files of the repository |
| Production dependency audit, the command of CI | Passed: 0 high, 2 moderate, 0 low |
| Frozen installation; Expo configuration; Android bundle | Passed. The bundle holds no `node-forge` |

### New tests

| What | Where |
|---|---|
| The cause of an unfinished cleanup in every situation, its words in both languages, and **no request** from a retry | `recovery-messages.test.ts` |
| The page itself: title, message, button | `component/SignInScreen.test.tsx` |
| The four cases of a shared calling code, case 4 as it is today | `country-search.test.ts` |
| Exactly 275 cases in each of the four groups | `phase05-queues.int.test.ts` |

### Tests that changed

The state and its function have new names, so several tests carry them. Two expectations changed in meaning, both because the old one was the fault: a refused save is reported as `unsaved` and no longer as a lost answer, and after a restart the neutral words are expected. No check was removed, no time limit raised.

### `node-forge` in Expo's own functions

With throwaway keys, on 1.4.4 and on 1.5.0: key pair, self-signed certificate, signing request, development certificate, signing and verifying. The results were the same.

## Android's disk, really refused

On the emulator, as root, the folder of the app's settings files was made read-only while the app ran. The local API stood behind a proxy that counted requests. No stored value was read or copied.

| Situation | How it was produced | Page |
|---|---|---|
| New sign-in | Disk refuses before the sign-in: at 411 dp by a code from the fake WhatsApp, at 360 dp by a synthetic person | *Couldn’t save your sign-in* |
| Renewed session | Disk refuses before the refresh | *Your session couldn’t be saved* |
| Sign-out | Disk refuses before *Sign out* | *Sign-out is not complete* |
| Found after a restart | The server's answer to a sign-out was delayed, the app stopped, and started again on a refusing disk | *Cleanup is not complete* |

Each in English and Arabic, at 411 dp with text 1.0 and at 360 dp with text 1.5: 16 runs. In all of them:

- one more try on the refusing disk left the same page and the same words;
- once the disk worked, the button led to sign-in;
- **no request** left the phone from the appearance of the page to the end of the cleanup.

The version before (`288ee30`) showed *Sign out* and *Sign-out is not complete* in the first three situations, in all four settings. The fourth was not captured there.

**Simulated, in tests only:** a refused save whose cleanup succeeds at once, late answers, a lost renewal, a session refused by the server, two callers at the same time.

## Maestro

`smoke`, `phase06/entry-p71a` and `phase06/entry-p71a-ar` passed, on the emulator in Expo Go, with the real local API and the fake providers. No flow was changed.

## Failed on the way

None of these was a fault of the app, and no check was weakened.

| What | Cause |
|---|---|
| `phase05-queues.int`, two runs, 13 failed each | The temporary database had another name than `tornaki_test`, the only one the tests accept |
| Type check of `recovery-messages.test.ts` | Missing return types in the new test, found in two rounds; added |
| `pnpm lint` on this computer: 40 errors | All in untracked leftovers of earlier work under `.local/`. Clean without that folder, which CI does not have |
| Picture script, twice at 360 dp on the version before | It waited for provider buttons that the older, longer notice pushes below the edge. The script now waits for the page |

**Not observed:** iPhone, a physical phone, an installed build, real providers, real WhatsApp, a screen reader.
