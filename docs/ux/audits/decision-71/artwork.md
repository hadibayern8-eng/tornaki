# Decision 71 · Artwork

Every supplied picture was opened, measured and looked at. Twelve of the fifteen in [`apps/mobile/assets/auth/`](../../../../apps/mobile/assets/auth/README.md) were good. Three were blank.

## Corrected

| File | Supplied | Now |
|---|---|---|
| `google@2x.png` | 48 × 48, blank, and the wrong shape | 47 × 48, drawn from the supplied [`google.svg`](../../mobile/revisions/02/svg/google.svg) |
| `facebook.png` | 24 × 24, blank | 24 × 24, from [`facebook.svg`](../../mobile/revisions/02/svg/facebook.svg) |
| `facebook@2x.png` | 48 × 48, blank | 48 × 48, from the same file |

Nothing was drawn by hand: the vector was rendered large and reduced, with a transparent background. The new files match the supplied `@3x` in shape and color. A [test](../../../../apps/mobile/test/auth-assets.test.ts) now opens every density, so a blank file cannot return unnoticed.

SHA-256 of the blank files that were replaced:

- `facebook.png`: `c44b3cd3b94be3b12d4e52c8ab8c23bd130da4fba3c87457e54dd34aebfe4d76`
- `facebook@2x.png`: `a205654bfb58566d57c2c136f7a1d2a238d211034a38a65dda944da1f78975aa`
- `google@2x.png`: `a205654bfb58566d57c2c136f7a1d2a238d211034a38a65dda944da1f78975aa`

## Checked and unchanged

| File | 1x, 2x, 3x | Background | Note |
|---|---|---|---|
| `google` | 23 × 24, 47 × 48, 70 × 72 | Transparent | Base and 3x as supplied |
| `apple` | 20 × 24, 39 × 48, 59 × 72 | Transparent | |
| `facebook` | 24, 48, 72 square | Transparent | 3x as supplied |
| `lb` | 40 × 30, 80 × 60, 120 × 90 | Opaque | The outermost pixels of 1x and 3x are slightly transparent. Not visible: the flag is cut to a circle |
| `ae` | 40 × 30, 80 × 60, 120 × 90 | Opaque | |

**Wordmark.** The package brings `tornaki.png` in three sizes. They are new exports, and the [brand rule](../../../brand/README.md#choosing-an-asset) asks for an unchanged file of the archive. The app therefore uses `tornaki-wordmark-primary-800x189.png` from the archive, as `wordmark-primary.png`. It is the same drawing.

The supplied references, vectors and exports lie unchanged in [revision 02](../../mobile/revisions/02/source-README.md). None of its pictures is shipped in the app.

## May they stand in a public repository?

Read on December 28, 2026.

| Artwork | Finding |
|---|---|
| Flags | MIT, with its text beside them. Allowed. **The notice must be shown in every published app** |
| Provider marks, the files | From an icon set under [CC0 1.0](https://github.com/gilbarbara/logos). Copying the drawings is allowed |
| Provider marks, the trademarks | Not covered: CC0 waives no trademark, and the set says the logos belong to their owners. A mark that names a sign-in provider is its usual use, but **each company sets its own rules, and these files do not meet them for a release** |
| Reference pictures | The owner's own design material; they show the same marks |

## Before a release

| Company | Its rule | The supplied file |
|---|---|---|
| [Apple](https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple) | “Use only the logo artwork downloaded from Apple Design Resources.” A button with the logo alone is allowed; Apple reviews it | Not from Apple |
| [Google](https://developers.google.com/identity/branding-guidelines) | Its own files, in their colors, on white, light, with a thin grey outline. No outdated mark | **An older form.** Google's current files show a newer mark with blended colors. The tile has no outline |
| [Meta](https://www.meta.com/brand/resources/facebook/logo/) | The approved “f” from its own package, after accepting its terms; unaltered, no effects | Not from Meta |

The official files are **not** taken now: Meta asks the owner to accept terms, and no page read says that Apple's or Google's files may be published in a repository. Exact assets missing for a release: Apple's *Sign in with Apple* logo, Google's sign-in button files, Meta's *Facebook Brand Asset Pack*. Recorded in [release readiness](../../../delivery/release-readiness.md).
