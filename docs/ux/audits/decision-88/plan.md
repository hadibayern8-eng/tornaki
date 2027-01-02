# Order of work for Stage D

A proposal. **Nothing here is authorized.** Back to the [record](README.md).

## Which grouping

| | For | Against |
|---|---|---|
| One assignment | One check by CI, one set of pictures | Tiles, form, payment and rewards change at once; a fault in payments is hard to see; too much to verify well |
| **Two, and a small third (recommended)** | Each has its own subject: *up to the code*, *after the scan*, *own wallet*. The third waits for OD-06 without holding up the others | Shared parts must come first |
| Six, as in the roadmap | Small steps | Six times emulator, pictures, records, CI and acceptance; the same file is opened five times |

## The assignments

| | **D1 · From the shop to the code** | **D2 · After the scan, and rewards** | **D3 · Staff account and own cards** |
|---|---|---|---|
| Aim | A fast, unmistakable start of a sale | Payment and handover that cannot be confused | One person, two visible workspaces |
| Screens | Shop choice, bar with shop and role, tiles, one *Verify reward*, entry, review, code, correction, scan registered | Offer waiting, approved, paid, pending, without the offer, void, parked and active sales, shift close, collection, outage | Cashier account, *My cards*, *Cashier workspace* |
| Journeys | J01, J02, J04, J06 to J11, J27 | J12 to J19, J21 to J26, J28 to J30 | J04, J05 |
| Solves | F01, F02, F03, F05, F06, F08, F09, F13, F19; MDA-011, 031, 032, 033 | F04, F07, F10, F12, F14, F15, F16; MDA-034 to 037 | MDA-047 |
| Used again | Stores, keys, held screens, frame, dialog, QR | The same, and D1's bar, code page and result | Profile, sign-out question, both areas |
| Server, database | None; uses one existing address | None | None |
| Owner first | D01, D03, D04, D09 | D05 | D02 |
| Depends on | — | D1 | D1; better after D2 |
| Main risks | An operation without an answer lost while the form is split; the automatic return leaving too early | A wrong void or payment by a changed order of buttons | Changing during a payment; private data on a shared phone |
| Accepted when | Four tiles at 411 × 914 dp; F01 to F03 shown to be solved; nothing is credited by a preview; review works without an answer; the code is at least 250 dp wide there | Every payment state in both languages; *Void* never beside *Confirm paid*; collection as before | Change refused while anything is held; the shift kept; nothing of the one workspace left in the other after sign-out |
| Tests | Stores and components of tiles and checkout; recovery tests unchanged; the preview beside the sale on PostgreSQL; one journey for each language | Recovery, settlement, parking, collection; PostgreSQL files of payment and collection, because money is involved; the older staff journeys it touches | Session, sign-out, access taken away; authorization tests, because areas are mixed |
| Size | Large | Large | Small to medium |
| At one time | Reader of the preview and the shared parts; then tiles and form | Lists and collection beside payment; payment itself by one hand | — |

**The recovery tests are the guard.** They pass unchanged before the first and after the last change of each assignment.

## Time

Rough, for my own work. Basis: the times between the commits of comparable stages, which include tests, emulator and records (C7.2 about 3 h, C8 about 3¾ h, corrections 1¼ to 2 h), and the measured CI run.

| | D1 | D2 | D3 |
|---|---|---|---|
| Building and local tests | The larger half | The larger half | About half |
| Emulator and pictures | About a quarter | About a third: most states | About a quarter |
| Records | The rest | The rest | The rest |
| **Together, elapsed** | **3 to 4 h** | **3 to 5 h** | **1½ to 3 h** |
| Full CI, beside it | About 15 min for each run | The same | The same |

A round of corrections after the verification is likely for D1 and D2, and not included. The shares are judged, not measured. No spending in any of them.

## Recommended next step

The owner's answers to D01, D03, D04 and D09, then **D1**. Its first commit solves F01, so that it can stand alone.

**Beside Stage D, before a pilot:** recovery after a restart (D06), the manager's own purchases (D07), one real run of an invitation (D08), and every open point of [release readiness](../../../delivery/release-readiness.md).
