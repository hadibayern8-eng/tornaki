# Design tokens

The approved values are in [colors](../../colors.md) and `packages/tokens`. Astra's `proposed.json` and `typography.json` are proposals (decision 27).

## Colours

**Good:** every colour in the app comes from an approved role. Text contrast passes in the pairs measured, except one, below.

| Approved role | Value | In the app |
|---|---|---|
| `surface.public` | Canvas | Used, on cashier screens as well |
| `surface.workspace` | WorkCanvas | **Never used** (MDA-011) |
| `reward.earned.*`, `reward.detail.*` | Apricot | **Never used** (MDA-023) |
| `action.primary.pressed` | BrandPressed | **Never used** (MDA-012) |
| `control.disabled.text` | Muted | Used on one tile badge, not on buttons (MDA-007) |

**The contrast failure.** A disabled button shows white on Disabled: **1.24:1**. The approved pair, Muted on Disabled, gives 5.56:1.

## Type

| Item | Design | App |
|---|---|---|
| Editorial headings | Libre Baskerville Bold, Noto Naskh Arabic Bold (approved, decision 20) | System bold. No font file is in the app |
| Working text | System font (approved) | System font. Correct |
| Codes and references | Monospace where appropriate (approved) | System font |
| Sizes | Display 27, title 25, section 20, body 16 (proposed) | 40, 24, 22, 20, 18, 17, 16, 15, 14, 13 |
| Line height | Set for each language (proposed) | Never set |
| Text scaling | Follows the phone | Works at 1.5, without lost text on the wallet |

## Space, corners, size

| Item | Design | App |
|---|---|---|
| Corners | 6, 12, 20 (approved); pill buttons | 8 (31 times), 12 (9), pill (2), 4 (1) |
| Screen margin | 16 | 16, plus 16 in the panel, plus 16 in the card: content starts 48 dp from the edge |
| Button height | 56 (proposed) | 48 and 44 |
| Gaps | 8, 12, 24 | 6, 8, 12 |

## Why the tokens are not used

`packages/tokens` writes spacing and type for the web (`1rem`, `clamp(…)`). React Native needs plain numbers. The proposal is to publish **the same approved values as numbers** beside them, in one place, with a test that both agree. No new value is needed for that.

## Images

| Asset | State |
|---|---|
| Logo A | Correct file, clear at every size. On sub-screens the design centres it |
| 22 icons (SVG, in the design package) | Unused in the app (MDA-008) |
| Café photograph | Unused. **Its rights are unresolved**, so it must not be bundled (OD-07) |
| Splash artwork | Prepared; waits for a native build (decision 34) |
