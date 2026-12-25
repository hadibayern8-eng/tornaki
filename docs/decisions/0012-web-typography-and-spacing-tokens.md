# 0012 · Web typography and spacing tokens

- **Status:** Accepted. Amended December 11, 2026 for the public website (section 3), on the owner's typography instruction for the phase 02 landing refinement. Amended December 14, 2026 for the future mobile app (section 4), on [owner decision 20](../delivery/status.md#owner-decisions--december-14-2026). Amended December 25, 2026: owner decision 64 (D7 to D10) authorized section 4's integration; the font files, their provenance and their loading are in [Mobile font binaries](#mobile-font-binaries).
- **Date:** December 11, 2026
- **Decider:** Technical lead (implementation phase 02), within the owner's approval of the landing direction (owner decision 6). The owner chose the public-site families (section 3).
- **Context:** [Screens](../ux/screens.md) requires reusable spacing and typography tokens. [Colors](../ux/colors.md) noted that they were not defined. The approved [landing direction](../landing/design.md) calls for an editorial serif display face, a readable sans-serif and restrained monospaced labels, in English and Arabic. The first landing implementation used system stacks only, so its headline rendered differently on each platform and did not reach the weight of the approved concept.

## Decision

1. `packages/tokens` has a small `spacing` scale (nine steps) and `typography` roles: display, text and mono font stacks, sizes, line heights and radii. `cssVariables()` emits them beside the color roles. No component system or utility framework was added.
2. **Dashboard, console and mobile app: system font stacks.** The `typography` stacks are unchanged. Display uses Iowan Old Style, Palatino or Georgia, falling back to Noto Naskh Arabic or Traditional Arabic for Arabic. Text uses the system UI faces with Noto Sans Arabic or Geeza Pro. These surfaces download no font file. The mobile app uses the platforms' own system faces for everything outside section 4.
3. **Public website: self-hosted open fonts.** This applies to the landing page and the legal placeholder pages.

   | Role | English | Arabic |
   |---|---|---|
   | Headlines, display and wordmark | Libre Baskerville Bold | Noto Naskh Arabic Bold |
   | Body text and buttons | Inter (variable, 100–900) | Noto Sans Arabic Regular and Bold |
   | Eyebrows and ticket labels | IBM Plex Mono Medium | Noto Sans Arabic |

   Since owner decision 34 (December 16, 2026), the site's wordmark is the outlined Logo A artwork, not text, so no font renders it ([brand guidelines](../brand/guidelines.md)). The faces above are unchanged. The row's "wordmark" now covers only the remaining decorative brand text in the landing motifs.

   - **Tokens.** `publicTypography` in `packages/tokens` adds `--font-public-display`, `--font-public-text`, `--font-public-mono`, `--size-public-display` and `--size-public-h2`. The `.public-site` wrapper (`PublicSite` in `apps/web/components/landing/site-chrome.tsx`) maps the shared `--font-*` names to them. Pages outside the wrapper keep section 2.
   - **Arabic.** Each face declares the `unicode-range` of its script, so the browser shapes Arabic with the Arabic face. On right-to-left pages `.public-site` puts the Arabic faces first:
     - display: Noto Naskh Arabic, then Libre Baskerville
     - text and buttons: Noto Sans Arabic, then Inter
     - labels: Noto Sans Arabic, then Inter

     Plex Mono is not used for labels in Arabic, because its wide space would sit between Arabic words. Latin words inside Arabic text, such as Cedar Cup, fall through to the Latin faces. The Arabic hero headline uses the same display size as English, at line height 1.28.
   - **Loading.** WOFF2 files are served from `apps/web/public/fonts/` with `font-display: swap`. Each page preloads the two hero faces for its language. A face is fetched only when text in its range renders with it. The English page also fetches Noto Sans Arabic Bold, for the "العربية" language link.
   - **No third-party requests.** The build and the browser make no font request to another origin. `landing.spec.ts` asserts this.
4. **Mobile app: editorial headings (approved December 14, 2026; font files integrated December 25, 2026).** Owner decision 20 approved this typography and owner decision 64 authorized its integration:

   | Role | English | Arabic |
   |---|---|---|
   | Selected editorial headings | Libre Baskerville Bold | Noto Naskh Arabic Bold |
   | Functional text: body, labels, buttons, inputs, navigation, values | Native system typography | Native system typography |
   | Codes and receipt references, where appropriate | Platform monospace | Platform monospace |

   - **Scope.** Only the mobile app (customer, cashier and mobile-web designs). Sections 1 to 3 are unchanged: the public website keeps its self-hosted families, and the dashboard and console keep the system stacks of section 2. The web font files are unchanged. The mobile type roles are `mobileType` in `packages/tokens/src/mobile.ts`; no CSS variable changed.
   - **Which headings.** "Selected" means editorial headings chosen in the approved design, not every title. Astra's final design candidate ([docs/ux/mobile/](../ux/mobile/README.md)) proposes roles and sizes in `final-design/01-Design-System/tokens/typography.json`. Owner decision 64 (D14) approved those values as starting values, subject to visual validation. No editorial heading exists on a redesigned screen yet: the sign-in title is a system-font title in the design.
   - **Font binaries.** The WOFF2 files in `apps/web/public/fonts/` are web subsets for the public site and **are not mobile font binaries**. A native build needs static Bold TTF or OTF files from the upstream projects, each with documented provenance, its SIL Open Font License 1.1 notice and a pinned SHA-256 checksum. They are recorded [below](#mobile-font-binaries).
   - **Loading.** `expo-font` loads both files from the app bundle at start. An editorial heading keeps its place, undrawn, until they are ready; after 1.5 seconds, or on a failure, it uses the system bold face and stays with it for that run. Nothing is requested from a font service (`apps/mobile/src/ui/fonts.tsx`).
   - **Status.** Integrated and seen on the Android emulator in the development specimen only ([decision 64 evidence](../ux/audits/decision-64/typography-and-assets.md)). No product screen uses an editorial heading yet. iOS and physical devices are unverified.

## Font provenance and licences

All five families are licensed under the **SIL Open Font License 1.1**. No licence of these web files declares a Reserved Font Name; the older licence text of the mobile Libre Baskerville file does ([below](#mobile-font-binaries)). Each licence text is served beside the files as `apps/web/public/fonts/OFL-<family>.txt`, as the licence requires for redistribution.

The files are unmodified WOFF2 subsets from the Fontsource npm packages below. They were fetched once on December 11, 2026 and committed. Nothing downloads them at build or run time.

| File | Package | Copyright | Bytes | SHA-256 |
|---|---|---|---|---|
| `libre-baskerville-latin-700-normal.woff2` | `@fontsource/libre-baskerville` 5.3.1 | 2012 The Libre Baskerville Project Authors | 20,436 | `96fa63376eed93029fa2514a02f5cb80276b016e239426858787de6e794d8619` |
| `inter-latin-wght-normal.woff2` | `@fontsource-variable/inter` 5.3.1 | 2016 The Inter Project Authors | 48,256 | `3100e775e8616cd2611beecfa23a4263d7037586789b43f035236a2e6fbd4c62` |
| `ibm-plex-mono-latin-500-normal.woff2` | `@fontsource/ibm-plex-mono` 5.3.2 | 2017 IBM Corp. | 14,904 | `6e618344335cc436ffd25deba4f4cb5a60ca6c3a4832e67f236ca43922f74eea` |
| `noto-naskh-arabic-arabic-700-normal.woff2` | `@fontsource/noto-naskh-arabic` 5.3.1 | 2022 The Noto Project Authors | 53,024 | `d2d8e6b155248d6706e2e9c6019e88d435873801efe3d5a3ed6f0ab69aa1511e` |
| `noto-sans-arabic-arabic-400-normal.woff2` | `@fontsource/noto-sans-arabic` 5.3.1 | 2022 The Noto Project Authors | 48,840 | `4e2ca0745c908761dc5c5db951662873887c59366fa1a5693ad22c0864abf1bd` |
| `noto-sans-arabic-arabic-700-normal.woff2` | `@fontsource/noto-sans-arabic` 5.3.1 | 2022 The Noto Project Authors | 50,228 | `d2bf5ac762d07f769e4e644a1f919649317cb5b62e20ab9ae02918862627b723` |

Per page, the English landing loads about 83 KB of fonts, plus 50 KB for the Arabic language link. The Arabic landing loads about 150 KB of Arabic faces, plus the Latin faces for Latin words such as the sample shop names. Static Arabic cuts were chosen over the variable Noto Sans Arabic, which is 166 KB for the Arabic range alone.

### Mobile font binaries

Two static Bold files in `apps/mobile/assets/fonts/`, unmodified, each beside its licence. Fetched once on December 25, 2026 from the upstream projects and committed; `apps/mobile/test/design-files.test.ts` pins all four checksums. Both are SIL Open Font License 1.1.

| File | Source | Version | Bytes | SHA-256 |
|---|---|---|---|---|
| `LibreBaskerville-Bold.ttf` | `github.com/impallari/Libre-Baskerville`, commit `9852edf75ece3af500a5ec61245f94788c3d4633`, `fonts/ttf/` | 2.005 | 154,332 | `62e23c5e6bf1e68fc0ef4ddeeab894ac21c808027f6cb6730cda2055a159ae03` |
| `NotoNaskhArabic-Bold.ttf` | `github.com/notofonts/arabic`, release `NotoNaskhArabic-v2.021`, `NotoNaskhArabic/full/ttf/` (zip SHA-256 `6c050ab9bd087d69b733c505a7576e60c528c2f33cd7b91005a5bd7da4514032`) | 2.021 | 325,232 | `d328b92b6bb762fd61d6438dddb7b00dd0663115afb292a358101808efe117b2` |
| `OFL-libre-baskerville.txt` | the same commit | | | `28f6979946897ff9d8771ce4949e6c51fbfee99c29f31a93ffa575171ac37622` |
| `OFL-noto-naskh-arabic.txt` | the same release | | | `a7a5a25eb188bf1cd96982030d53e23c33485c69b1044a562254226857ee13af` |

- **Reserved Font Name.** The Libre Baskerville licence reserves the name "Libre Baskerville". The file may be bundled as published, but a subset or other modified version could not keep that name. Do not subset or convert it.
- **The "full" Noto build.** The smaller hinted and unhinted builds have no Latin letters, so a Latin name inside an Arabic heading, such as Tornaki, would fall back to another face. The full build has both scripts.
- `.gitattributes` keeps the licence texts byte for byte.

## Alternatives considered

- **Keep system stacks on the public site.** Rejected for the landing refinement: rendering and weight varied by platform, and the concept's editorial weight was not reached. They remain for the dashboard and the app.
- **`next/font/google`.** It downloads fonts at build time, an external dependency for every build.
- **Variable Noto Sans Arabic.** It allows any weight but costs more bytes than the two weights used.
- **A commercial display face.** It would need a paid licence decision. The open faces meet the brief.

## Evidence

- `apps/web/e2e/landing.spec.ts`, English and Arabic, desktop and Pixel 7:
  - the self-hosted faces load and no request leaves the origin
  - the font Chromium actually renders for each role, read through the DevTools protocol (`CSS.getPlatformFontsForNode`):
    - English: headline and wordmark in Libre Baskerville; lead and button in Inter; eyebrow and ticket label in IBM Plex Mono
    - Arabic: headline and feature headings in Noto Naskh Arabic; lead, button, eyebrow and ticket label in Noto Sans Arabic
  - the sign-in page does not use the public fonts
  - no horizontal overflow at 320 px
- Screenshots: [docs/landing/screenshots/refinement](../landing/screenshots/refinement/).
- Results: [status](../delivery/status.md#landing-visual-refinement--december-11-2026-phase-02).

## Consequences

- The public site renders the same on every Chromium platform. Safari, Firefox and device checks are pending (phase 07).
- The six font files and their licences are public static assets and must keep their licence files beside them.
- The mobile app carries its own two Bold files (section 4), about 480 KB in the bundle, and must keep their licence files beside them.
