# Visual comparison

Pictures for decision 66B: only what the corrections changed, before (`379c6de`) and after (`9d724ee`). Everything else keeps its pictures in [decision 66](../decision-66/visual-comparison.md) and [decision 66A](../decision-66a/visual-comparison.md). Every picture is a whole, unaltered emulator screenshot with synthetic data; [index.csv](evidence/index.csv) names its commit, device, size, text size and language. The result is the implementer's; **the owner's visual acceptance is not claimed.**

A board with *before* and *after* shows the same state on the old and the new code. A board with *Astra* shows her effective reference beside the app.

## The time zone (C1-R02)

| State | Size (dp), text size | English | Arabic |
|---|---|---|---|
| Program terms, Asia/Beirut | 360 × 640, 1.0 | [after](evidence/android/zone-360-en.png), [**board**](evidence/comparisons/zone-360-en.png) | [after](evidence/android/zone-360-ar.png), [**board**](evidence/comparisons/zone-360-ar.png) |
| Program terms, Asia/Beirut | 360 × 640, 1.5 | [before](evidence/android/before-zone-360x15-en.png), [after](evidence/android/zone-360x15-en.png), [**board**](evidence/comparisons/zone-360x15-en.png) | [before](evidence/android/before-zone-360x15-ar.png), [after](evidence/android/zone-360x15-ar.png), [**board**](evidence/comparisons/zone-360x15-ar.png) |
| Program terms, Asia/Beirut | 411 × 914, 1.0 | [after](evidence/android/zone-411-en.png), [**board**](evidence/comparisons/zone-411-en.png) | [after](evidence/android/zone-411-ar.png), [**board**](evidence/comparisons/zone-411-ar.png) |
| Program terms, Asia/Beirut | 411 × 914, 1.5 | [before](evidence/android/before-zone-411x15-en.png), [after](evidence/android/zone-411x15-en.png), [**board**](evidence/comparisons/zone-411x15-en.png) | [before](evidence/android/before-zone-411x15-ar.png), [after](evidence/android/zone-411x15-ar.png), [**board**](evidence/comparisons/zone-411x15-ar.png) |
| Program terms, America/Argentina/Buenos_Aires | 360 × 640, 1.0 | [after](evidence/android/zone-long-360-en.png), [**board**](evidence/comparisons/zone-long-360-en.png) | [after](evidence/android/zone-long-360-ar.png), [**board**](evidence/comparisons/zone-long-360-ar.png) |
| Program terms, America/Argentina/Buenos_Aires | 360 × 640, 1.5 | [before](evidence/android/before-zone-long-360x15-en.png), [after](evidence/android/zone-long-360x15-en.png), [**board**](evidence/comparisons/zone-long-360x15-en.png) | [before](evidence/android/before-zone-long-360x15-ar.png), [after](evidence/android/zone-long-360x15-ar.png), [**board**](evidence/comparisons/zone-long-360x15-ar.png) |
| Program terms, America/Argentina/Buenos_Aires | 411 × 914, 1.0 | [after](evidence/android/zone-long-411-en.png), [**board**](evidence/comparisons/zone-long-411-en.png) | [after](evidence/android/zone-long-411-ar.png), [**board**](evidence/comparisons/zone-long-411-ar.png) |
| Program terms, America/Argentina/Buenos_Aires | 411 × 914, 1.5 | [before](evidence/android/before-zone-long-411x15-en.png), [after](evidence/android/zone-long-411x15-en.png), [**board**](evidence/comparisons/zone-long-411x15-en.png) | [before](evidence/android/before-zone-long-411x15-ar.png), [after](evidence/android/zone-long-411x15-ar.png), [**board**](evidence/comparisons/zone-long-411x15-ar.png) |

The flaw showed in one of these views: **`Asia/Beirut`, Arabic, 411 × 914, text 1.5** ([board](evidence/comparisons/zone-411x15-ar.png)). In the others the line happened to end elsewhere, so before and after look alike; they show that nothing else moved.

| Point | Result |
|---|---|
| Order | The zone reads left to right in both languages; every slash is where it belongs |
| Line breaks | `Asia/Beirut` never breaks. `America/Argentina/Buenos_Aires` breaks only after a slash, and only where it does not fit |
| Clipping, overlap, sideways overflow | None found, at 360 × 640 with text 1.5 too |
| Text size | Follows the phone's setting, as before |

## A reward that names another program (C1-04)

The wallet holds *Coffee card* with a reward ready, and *Bakery visits*. The reward's own page is made to answer that it belongs to *Bakery visits* and was collected. On the old code the wallet is pictured while its next read is still on the way; that read puts the card back.

| State | Size (dp), text size | English | Arabic |
|---|---|---|---|
| Two programs, one reward, before it is opened | 411 × 914, 1.0 | [before](evidence/android/before-identity-start-411-en.png) | [before](evidence/android/before-identity-start-411-ar.png) |
| The reward's answer names the other program | 360 × 640, 1.5 | [after](evidence/android/identity-refused-360x15-en.png) | [after](evidence/android/identity-refused-360x15-ar.png) |
| The reward's answer names the other program | 411 × 914, 1.0 | [before](evidence/android/before-identity-refused-411-en.png), [after](evidence/android/identity-refused-411-en.png), [**board**](evidence/comparisons/identity-refused-411-en.png) | [before](evidence/android/before-identity-refused-411-ar.png), [after](evidence/android/identity-refused-411-ar.png), [**board**](evidence/comparisons/identity-refused-411-ar.png) |
| Back in the wallet after that answer | 360 × 640, 1.5 | [after](evidence/android/identity-wallet-360x15-en.png) | [after](evidence/android/identity-wallet-360x15-ar.png) |
| Back in the wallet after that answer | 411 × 914, 1.0 | [before](evidence/android/before-identity-wallet-411-en.png), [after](evidence/android/identity-wallet-411-en.png), [**board**](evidence/comparisons/identity-wallet-411-en.png) | [before](evidence/android/before-identity-wallet-411-ar.png), [after](evidence/android/identity-wallet-411-ar.png), [**board**](evidence/comparisons/identity-wallet-411-ar.png) |
| After Try again with a correct answer | 360 × 640, 1.5 | [after](evidence/android/identity-recovered-360x15-en.png) | [after](evidence/android/identity-recovered-360x15-ar.png) |
| After Try again with a correct answer | 411 × 914, 1.0 | [after](evidence/android/identity-recovered-411-en.png) | [after](evidence/android/identity-recovered-411-ar.png) |

## The next page (C1-05)

| State | Size (dp), text size | English | Arabic |
|---|---|---|---|
| Show more brought a malformed place | 360 × 640, 1.5 | [after](evidence/android/page-refused-360x15-en.png) | [after](evidence/android/page-refused-360x15-ar.png) |
| Show more brought a malformed place | 411 × 914, 1.0 | [before](evidence/android/before-page-refused-411-en.png), [after](evidence/android/page-refused-411-en.png), [**board**](evidence/comparisons/page-refused-411-en.png) | [before](evidence/android/before-page-refused-411-ar.png), [after](evidence/android/page-refused-411-ar.png), [**board**](evidence/comparisons/page-refused-411-ar.png) |
| After Try again twice | 411 × 914, 1.0 | [before](evidence/android/before-page-again-411-en.png) | [before](evidence/android/before-page-again-411-ar.png) |
| The API refused the place | 360 × 640, 1.5 | [after](evidence/android/place-refused-360x15-en.png), [**board**](evidence/comparisons/place-refused-360x15-en.png) | [after](evidence/android/place-refused-360x15-ar.png), [**board**](evidence/comparisons/place-refused-360x15-ar.png) |
| The API refused the place | 411 × 914, 1.0 | [after](evidence/android/place-refused-411-en.png), [**board**](evidence/comparisons/place-refused-411-en.png) | [after](evidence/android/place-refused-411-ar.png), [**board**](evidence/comparisons/place-refused-411-ar.png) |
| After Try again: read from the first page | 360 × 640, 1.5 | [after](evidence/android/place-recovered-360x15-en.png) | [after](evidence/android/place-recovered-360x15-ar.png) |
| After Try again: read from the first page | 411 × 914, 1.0 | [after](evidence/android/place-recovered-411-en.png) | [after](evidence/android/place-recovered-411-ar.png) |

## Difference 22, approved

*Try again* stands directly under the warning, in both languages (D5). Astra draws it at the bottom of the page.

| State | Size (dp), text size | English | Arabic |
|---|---|---|---|
| Refresh at the bottom, no answer | 360 × 640, 1.5 | [after](evidence/android/warning-360x15-en.png), [**board**](evidence/comparisons/warning-360x15-en.png) | [after](evidence/android/warning-360x15-ar.png), [**board**](evidence/comparisons/warning-360x15-ar.png) |
| Refresh at the bottom, no answer | 411 × 914, 1.0 | [after](evidence/android/warning-411-en.png), [**board**](evidence/comparisons/warning-411-en.png) | [after](evidence/android/warning-411-ar.png), [**board**](evidence/comparisons/warning-411-ar.png) |

The other differences are in the [one list](../decision-66/remaining-differences.md).
