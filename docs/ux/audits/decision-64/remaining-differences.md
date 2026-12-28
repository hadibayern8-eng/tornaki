# Remaining differences

Sign-in now follows Astra's design closely, but **not completely**. Every difference is listed here with its reason. None is approved unless the last column says so.

**Answered by owner decision 64A (D9, December 25, 2026).** All eight questions below are answered, and centred labels and the system font are accepted. Numbers 4 and 6 also led to corrections. The current list, with the condition of each approval, is in [decision 64A](../decision-64a/remaining-differences.md#approved-by-the-owner); the tables below are kept as delivered.

## Your decision was needed

**Correction (decision 69, December 28, 2026):** number 2 rests on a misreading. In Astra's files the icon opens the **language page**, not Discover. The link itself stays approved; when that ends is a [question for the owner](../decision-69/README.md#c3-d04). The text below is as delivered. **Answered by [decision 70](../decision-70/README.md) (D6, D7, D8):** the language link is a permanent difference and opens the language page before sign-in; *Resend code* and the country choice exist.

| # | Difference | Why | Effect | Recommendation |
|---|---|---|---|---|
| 1 | **Recover access** is not shown (CUS-01-004) | Tornaki has no approved way to recover a customer account. A button that does nothing is not allowed | One button instead of two at the bottom | Approve for now; decide the recovery flow later |
| 2 | A **language link** stands where Astra draws a compass, and on the inner screens too | The compass opens Discover without an account, which does not exist. Customers need Arabic before they sign in | One text link in the header | Approve until Discover exists |
| 3 | No **country field** and no *Change country* (CUS-01-007) | A country list was excluded from this pilot | The customer types +961 themselves; a hint shows how | Approve for the pilot; build the list with the next sign-in work |
| 4 | No **Resend code** (CUS-01-009) | The app never had it (MDA-016). It needs timing rules on the screen | The customer goes back one step to ask again. The *delivery not confirmed* message still says "resend it in a minute", as before, although there is no such button | Next sign-in work |
| 5 | A wrong code keeps the title *Check WhatsApp*; Astra changes it to *Incorrect code* | The red message already says it, with the attempts left | Wording only | Approve |
| 6 | The code screen does not say *Never share it* | It names the masked number instead, as before | A safety hint is missing | Add it in the next text review |
| 7 | Arabic label **رقم الهاتف المحمول** instead of رقم الهاتف | It is the wording used on the website and across the product | Wording only | Approve |
| 8 | Arabic title and text are 1 point **larger** than in the pictures | Astra's type file and pictures disagree; the larger was used | Slightly easier to read | Approve |

## Small and technical

| Difference | Reason | Approval |
|---|---|---|
| Working text uses the phone's own font | Approved typography | Decision 20 |
| Texts in rows sit in the middle by height; Astra draws them 3 to 6 dp higher | It stays centred when the text grows | Open |
| Field 82 high and its text 19 bold; the proposal file says 80 and 18 | The pictures show 82 and 19 | Starting values, D14 |
| The link button (C10) is plain text; Astra's component sheet shows it in the same white box as the secondary button | The sheet draws all components as boxes. Sign-in uses it only for the language link | Open |
| The clock icon marks an information banner | As Astra draws it | — |
| While the app starts, the sign-in title with still shapes appears instead of a launch picture | The launch screen is CUS-01-001, not part of the pilot | Open |
| Everything starts about 13 dp lower than in the picture | The emulator's status bar is taller than the drawn one | — |
| The synthetic sign-in step has no design | It exists for development only | — |
| The *or* line between providers and number is gone | Astra has none | — |
| The phone's own Back button leaves the app from an inner step | Unchanged; it belongs to navigation (MDA-004) | Open, later stage |

## Not part of this pilot

Every screen after sign-in keeps its earlier look. The contrast between the new sign-in and the old wallet is visible and expected.
