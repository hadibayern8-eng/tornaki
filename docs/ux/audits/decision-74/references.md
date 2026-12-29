# References and evidence

Back to the [record](README.md).

## Which picture of Astra counts

Astra's files were read, not changed. The Android pictures were compared; the iOS pictures show the same content.

| Screen | English | Arabic | Revision |
|---|---|---|---|
| CUS-05-076 Delete account | [final design](../../mobile/final-design/03-Customer/deletion/CUS-05-076-delete-android-en.png) | [final design](../../mobile/final-design/03-Customer/deletion/CUS-05-076-delete-android-ar.png) | None |
| CUS-05-077 Verify it's you | [final design](../../mobile/final-design/03-Customer/deletion/CUS-05-077-reauth-android-en.png) | [final design](../../mobile/final-design/03-Customer/deletion/CUS-05-077-reauth-android-ar.png) | None of its own. For the code field, revision 02 of sign-in counts: six boxes |
| CUS-05-078 Submit deletion? | [final design](../../mobile/final-design/03-Customer/deletion/CUS-05-078-deleteconfirm-android-en.png) | [final design](../../mobile/final-design/03-Customer/deletion/CUS-05-078-deleteconfirm-android-ar.png) | None |
| CUS-05-079 Request received | [final design](../../mobile/final-design/03-Customer/deletion/CUS-05-079-deletestatus-android-en.png) | [**revision 01**](../../mobile/revisions/01/files/03-Customer/deletion/CUS-05-079-deletestatus-android-ar.png) | Revision 01 changes only the digits of the Arabic date. Its sentence about processing stays and is replaced by C4-D04 |
| CUS-01-012 Control check | [final design](../../mobile/final-design/03-Customer/authentication/CUS-01-012-proof-android-en.png) | [final design](../../mobile/final-design/03-Customer/authentication/CUS-01-012-proof-android-ar.png) | Outside C4.2, see [readiness](readiness.md#3-differences-from-astra-that-approved-rules-require) |

## What was observed, and how

| Evidence | Kind |
|---|---|
| [28 pictures](evidence/index.csv) of the unchanged app, Android emulator, English and Arabic, 411 × 914 dp and 360 × 640 dp with text 1.5 | **Observed** |
| Lost answers, and an answer with a missing part | **Simulated** by the project's fault proxy between app and server |
| A sign-in older than ten minutes, on the emulator | **Simulated**: its time was set back in the test database |
| [Ten checks](evidence/server-checks.tsv) of the unchanged server with PostgreSQL 16, run once with a [temporary test](evidence/server-checks-source.txt) that is not part of the suite | **Observed** |
| Pictures of decisions [72](../decision-72/evidence/index.csv) and [73](../decision-73/evidence/index.csv) for loading, failure, sending and the daily limit | **Reused**. Those of 72 show the page before it moved |
| iPhone, physical phones, installed build, real Google, Apple, Facebook and WhatsApp, screen readers | **Not observed** |
| Every page and rule proposed for C4.2 | **Not built, not observed** |

### The ten server checks

| | Question | Answer |
|---|---|---|
| P01 | A recorded request repeated with its own key after ten minutes | Refused. The status still shows it; one record |
| P02 | Eight sessions send at the same time | One request, one audit record, one notice |
| P03 | The session ended before the request | Refused; nothing recorded, nothing left behind |
| P04 | The eleventh try in a day | Refused by the limit. The status still shows the request |
| P05 | Does the ordinary renewal of a session count as proof? | **No** |
| P06 | What would a renewed sign-in time open? | **Linking a method, removing one, and releasing the number** |
| P07 | What does the ordinary sign-in do instead? | Opens a second session; the first stays. A mistyped number creates an account |
| P08 | Can a contact number serve as proof today? | No; it is refused in every way |
| P09 | Does the database take a third purpose for codes? | No: two rules refuse it |
| P10 | Fresh on opening, too old on sending | Refused; nothing recorded |

**An observation on the way.** In two of the four views a lost answer led to two requests about 60 ms apart, before anybody pressed *Try again*. The app sends one; most likely Android's network layer repeats a request whose connection broke. It was not traced. Both carried the same key, and one request was recorded.

**A mistake on the way.** Two Arabic pictures showed a doubt left over from the state before. They and four others were taken again after a restart of the app.

The simulated crash (C4-F13) shows the development error page. How an installed build looks after it was not observed.
