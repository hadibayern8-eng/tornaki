# 0012 · Web typography and spacing tokens

- **Status:** Accepted. Amended December 11, 2026 for the public website (section 3), on the owner's typography instruction for the phase 02 landing refinement. Amended December 14, 2026 for the future mobile app (section 4), on [owner decision 20](../delivery/status.md#owner-decisions--december-14-2026). Section 4 is an approved direction only; nothing in the mobile app has changed.
- **Date:** December 11, 2026
- **Decider:** Technical lead (implementation phase 02), within the owner's approval of the landing direction (owner decision 6). The owner chose the public-site families (section 3).
- **Context:** [Screens](../ux/screens.md) requires reusable spacing and typography tokens. [Colors](../ux/colors.md) noted that they were not defined. The approved [landing direction](../landing/design.md) calls for an editorial serif display face, a readable sans-serif and restrained monospaced labels, in English and Arabic. The first landing implementation used system stacks only, so its headline rendered differently on each platform and did not reach the weight of the approved concept.

## Decision

1. `packages/tokens` has a small `spacing` scale (nine steps) and `typography` roles: display, text and mono font stacks, sizes, line heights and radii. `cssVariables()` emits them beside the color roles. No component system or utility framework was added.
2. **Dashboard, console and mobile app: system font stacks.** The `typography` stacks are unchanged. Display uses Iowan Old Style, Palatino or Georgia, falling back to Noto Naskh Arabic or Traditional Arabic for Arabic. Text uses the system UI faces with Noto Sans Arabic or Geeza Pro. These surfaces download no font file. The mobile app keeps these stacks until section 4 is implemented under its own assignment.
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
4. **Mobile app: editorial headings (approved direction, December 14, 2026; not implemented).** Owner decision 20 authorizes this typography for mobile design and for future mobile implementation:

   | Role | English | Arabic |
   |---|---|---|
   | Selected editorial headings | Libre Baskerville Bold | Noto Naskh Arabic Bold |
   | Functional text: body, labels, buttons, inputs, navigation, values | Native system typography | Native system typography |
   | Codes and receipt references, where appropriate | Platform monospace | Platform monospace |

   - **Scope.** Only the mobile app (customer, cashier and mobile-web designs). Sections 1 to 3 are unchanged: the public website keeps its self-hosted families, and the dashboard and console keep the system stacks of section 2. `packages/tokens` and the web font files are unchanged.
   - **Which headings.** "Selected" means editorial headings chosen in the approved design, not every title. Astra's final design candidate ([docs/ux/mobile/](../ux/mobile/README.md)) proposes roles and sizes in `final-design/01-Design-System/tokens/typography.json`. Those values are proposals under design and engineering review, not tokens.
   - **Font binaries.** The WOFF2 files in `apps/web/public/fonts/` are web subsets for the public site and **are not mobile font binaries**. A native build needs static Bold TTF or OTF files from the upstream projects, each with documented provenance, its SIL Open Font License 1.1 notice and a pinned SHA-256 checksum, recorded in this file before bundling.
   - **Status.** The direction is approved. **Native font integration has not happened:** no font has been downloaded, installed or bundled, and the mobile app still renders system fonts. Installing the fonts, loading them in the app, Arabic shaping and fallback, Dynamic Type and Android font scaling, and rendering checks on iOS and Android devices are separate future tasks, each needing its own authorization.

## Font provenance and licences

All five families are licensed under the **SIL Open Font License 1.1**. No licence declares a Reserved Font Name. Each licence text is served beside the files as `apps/web/public/fonts/OFL-<family>.txt`, as the licence requires for redistribution.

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
- The mobile app is approved to adopt Libre Baskerville Bold and Noto Naskh Arabic Bold for selected editorial headings (section 4). It needs its own native TTF or OTF copies under the same licences, recorded here with provenance and checksums, before it renders them. Until then it uses system fonts.
