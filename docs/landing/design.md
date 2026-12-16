# Tornaki landing page design

**Status:** Approved by the owner on December 11, 2026 (owner decision 6): the modern retail editorial direction below, and the hero copy. Implemented in phase 02 (`apps/web/components/landing/`). Visually refined in phase 02 on the owner's request (December 11, 2026): photographic hero, self-hosted editorial typography, tactile feature cards; see [Visual refinement](#visual-refinement--december-11-2026). The [business flow](../product/business-flow.md) still governs every product claim.

**Brand identity: Logo A, applied.** On December 13, 2026 the owner approved Logo A, "The Return" (owner decision 17): a symbol and an outlined "tornaki." wordmark ([brand guidelines](../brand/guidelines.md), [brand assets](../brand/README.md)). On December 16, 2026, under owner decision 34, it replaced the wordmark typeset in Libre Baskerville. The header shows the horizontal primary SVG, the footer the horizontal reverse, and the two feature illustrations the outlined wordmark ([where the logo is used](../brand/README.md#where-the-logo-is-used)). The earlier identity remains only in the generated hero photograph and in the round "TORNAKI · LOYALTY" stamp motif ([remaining asset needs](#remaining-asset-needs)). The December 11 refinement record below describes the typeset wordmark of that time.

## Direction

Modern retail editorial: combine the Stampwork reference's tactile stamps, receipt/ticket details, editorial typography and real merchant photography with premium minimalism, restrained bento grids and warm human imagery. Avoid generic SaaS gradients, decorative dashboard clutter and invented claims. The concept should feel like a retail brand supported by technology.

## Concept reference

The concept image is [landing-concept.png](landing-concept.png), uploaded by the owner on December 11, 2026. It is a visual reference, not a final UI specification. The implementation follows it in these ways:
- the lowercase serif "tornaki." wordmark
- the dashed monospaced eyebrow box
- the apricot underline under the end of the headline
- a phone showing a stamp card with a reward pill
- a perforated "Your next reward" ticket with a round stamp
- three cards: Discover nearby, Earn stamps, Unlock rewards

The implementation deliberately differs from it in three places, as the guardrails below require:

| Concept element | Implementation | Why |
|---|---|---|
| Counter table tent with a static QR "Scan to earn your stamp" | Not shown. A receipt and the cashier's one-time QR flow are described instead. | Purchases are recorded from a QR the cashier issues per purchase, not a static counter QR. |
| "Collect digital stamps with every visit" | "Collect digital stamps on qualifying purchases" | Earning follows the program's earning rule, not visits. |
| Merchant photography (café, hand, phone) | The QR-free generated café image from the owner's asset pack, in both languages, captioned in each language as a generated illustrative preview. | The image is AI-generated, not a photograph of a merchant. Its phone lettering is English; all meaningful text stays in localized HTML (see [Imagery and provenance](#imagery-and-provenance)). |
| "Get started as a retailer" | "Get started" with a direction-aware arrow | The approved CTA copy is "Get started". |

## Approved copy

- Headline: "Make every visit worth coming back for." (Arabic: «اجعل كل زيارة تستحق العودة.»)
- Supporting copy: "Build lasting customer relationships with digital loyalty programs, meaningful rewards and smarter retail tools."
- Primary CTA "Get started" (to retailer registration); secondary CTA "How it works".

All page copy is in `packages/i18n/src/retail.ts`, in English and Arabic. Adaptations made for accuracy:
- Arabic wording is natural rather than literal.
- App availability reads "in development", with no store badges.
- The FAQ states that the Lebanese document list is still under legal validation.

## Color authority

Follow [colors.md](../ux/colors.md), including its approval status, exact shared tokens and semantic roles:
- **Surfaces:** public canvas `#FFF8F1`; white header and cards `#FFFFFF`.
- **Brand:** `#492341` for the headline, wordmark and primary CTA; BrandPressed `#35182F` for the footer; BrandTint `#F2EAF0`.
- **Text:** Ink `#251F24` for copy; Muted `#625761`.
- **Rewards:** Apricot `#FFAB78` for earned rewards and offer highlights; ApricotTint `#FFF0E6`.
- **Lines:** Line `#DFD8DE`.

Use White on Brand and Ink on Apricot. Keep merchant photography in its original colors. The generated rendering is not a source of exact color values.

## Sections as implemented

1. White header: the Logo A horizontal lockup (40–52 px tall), linked to the home page; How it works, Plans, For customers, FAQ; language switch; Sign in; Get started. Below 64rem the links move into a disclosure menu.
2. Canvas hero, split about 44/56: the dashed eyebrow, the editorial headline with the concept's curved apricot brush stroke under its last two words, the approved copy and a prominent "Get started" button. Beside it is the hero image, the same in both languages and never mirrored. A perforated "Your next reward" ticket hangs off the image's bottom start corner, and the caption sits below.
3. Three feature cards (concept), each with live, localized HTML art:
   - **Discover:** a small "Nearby / All shops" list over a blurred café backdrop, with thumbnails cropped from the hero image. There are no ratings, distances or search results.
   - **Earn:** a scalloped paper stamp card, 3 of 5 stamps, labelled "Example program: 5 stamps, then a reward", over a plum card.
   - **Unlock:** a perforated reward ticket with the round "TORNAKI · LOYALTY" stamp.
4. How Tornaki works: publish a program, issue a QR at checkout, customers collect progress.
5. Retailer benefits as a restrained bento: one plan for every shop, verified shops, staff access, prepaid billing, Arabic and English.
6. Customer wallet introduction, with honest app availability.
7. Product previews. The subscription summary and verification checklist are the same React components the retailer dashboard uses. The customer card and cashier QR are labelled illustrative, and the QR is decorative and non-functional.
8. Plans: Basic, Growth and Platinum from the versioned catalog in `packages/domain`. A term selector and shop calculator follow the business-flow examples (BRF: $35 a month, $350 a year). Every price is labelled "Provisional pilot price". Pilot features are named as not part of launch plans. The supported-market notice and the tax note appear below the plans.
9. FAQ, then the final call to action, then the footer, with privacy, terms, help, contact and account deletion. Those pages say they are pending legal review rather than inventing terms or contact details.

## Typography and responsive behavior

Typography ([0012](../decisions/0012-web-typography-and-spacing-tokens.md), section 3):
- **Self-hosted OFL fonts, public website only:** Libre Baskerville Bold and Noto Naskh Arabic Bold for display, Inter and Noto Sans Arabic for text and buttons, IBM Plex Mono for eyebrows and ticket labels. In Arabic, labels use Noto Sans Arabic, without capitals or tracking.
- **Scope:** the `.public-site` wrapper applies them. The dashboard and mobile app keep their system stacks.
- **Headline:** `--size-public-display` is `clamp(2.5rem, 4.75vw, 4.375rem)`: about 68 px at 1440 px, 61 px at 1280 px and 40 px on a phone. Line height is 1.02, with tight tracking, so the English headline sets in three lines like the concept. Arabic uses the same size in Noto Naskh Arabic Bold at line height 1.28, so «تستحق العودة.» sits on its own line under «اجعل كل زيارة», like "back for." in English.
- **Underline:** a filled, tapered SVG brush stroke (`HeroTitle` in `landing.tsx`) in the Apricot token, curved like the concept, under the last two words, which stay together on one line. In Arabic it sits under «تستحق العودة.» and is mirrored so its heavier end follows the reading direction.

Layout:
- desktop content width up to 85rem (1360 px); the gutter is `clamp(1rem, 4vw, 2.5rem)`, so 16 px at 390 px
- generous whitespace, modest rounding and a clear hierarchy
- restrained shadows, plus a faint paper dot texture on tickets and card art
- the hero stacks below 56rem, with the image beneath the copy
- logical properties throughout, so Arabic RTL mirrors layout, but never photographs, the "t." mark or QR codes

Accessibility and motion:
- a skip link, landmarks and visible two-ring focus
- labelled controls, and price changes announced through `aria-live`
- motion is a short rise and a stamp press, off under `prefers-reduced-motion`

## Product and delivery guardrails

[Business flow](../product/business-flow.md) governs behavior; [screens](../ux/screens.md) governs derived interaction requirements; [colors](../ux/colors.md) governs colors. No claim of instant earning, no unapproved feature, and no pilot feature presented as launch scope. No testimonials, merchant counts, statistics or store availability. The synthetic brand names in illustrations (Cedar Cup, Olive Crumb, Harbor Pages) are invented fixtures, not merchants.

## Imagery and provenance

The owner supplied the [landing asset pack](assets/README.md) on December 11, 2026. **All its images are AI-generated.** None is a photograph of a real Tornaki merchant, customer or deployed screen.

| Asset | Use |
|---|---|
| `apps/web/public/images/landing/hero-editorial.webp` (1440 × 1080, 171 KB) and `hero-editorial-mobile.webp` (720 × 540, 69 KB) | **Public.** The QR-free Cedar Cup café scene. Hero, in both languages: a responsive `srcset`, `fetchpriority="high"`, intrinsic size, localized alt text, and a visible localized caption ("Illustrative preview: a generated image, not a real shop or a screenshot of the finished app"). The discovery card uses the small variant, blurred, as a decorative backdrop (`alt=""`). Feature thumbnails: text-free crops of the small variant. |
| `assets/discover-nearby.png`, `earn-stamps.png`, `unlock-rewards.png` | Reference only. Recreated in HTML and CSS (`motifs.tsx`) without their invented rating, distance, search UI or baked English headings. |
| `assets/hero-original-reference.png`, `preview-cashier-qr.png` | Reference only. They contain a static or generated QR and are **not published**. The existing non-functional, labelled cashier QR illustration stays. |
| `assets/preview-subscription.png`, `preview-onboarding.png`, `preview-wallet.png` | Reference only. The product previews keep the live shared `SubscriptionSummary` and `Checklist` components. |
| `assets/placement-guide-concept.png`, `prompt-sheet-concept.png` | Generated notes, not instructions. |

**Arabic uses the same photograph (owner decision, December 11, 2026).** The phone in the image reads "Your loyalty progress" and "Next reward / Free coffee", and a "Preview" pill sits in its corner, all in English. The owner chose to show the same photograph in Arabic, with this lettering visible, rather than a localized composition. Every meaningful word stays in localized HTML: the headline, copy, caption, alt text and the reward ticket over the image. The photograph is never mirrored. An Arabic or text-neutral version of the scene would replace it if supplied.

The source pack's usage terms must be reviewed before public release, as with any generated imagery.

## Visual refinement · December 11, 2026

The owner judged the first implementation functionally correct but visually short of the concept. Changes, all within the approved copy, colors and behavior:

| Area | Before | After |
|---|---|---|
| Hero | Illustrated receipt, phone and ticket on a tinted panel | Photographic hero in both languages, about 44/56 split, ticket overhanging the image |
| Typography | System stacks (Iowan, Palatino, Georgia, system UI) | Self-hosted Libre Baskerville, Inter, IBM Plex Mono, Noto Naskh Arabic and Noto Sans Arabic ([0012](../decisions/0012-web-typography-and-spacing-tokens.md)) |
| Wordmark | 26 px | Up to 44 px, Baskerville Bold, lowercase with a period |
| Headline | Up to 76 px system serif, weight 600; straight underline | About 68 px at 1440 px: Baskerville Bold at line height 1.02 in three lines, or Naskh Bold at 1.28 in two lines; a curved, tapered apricot brush stroke |
| Primary CTA | 44 px pill | 56 px, 10 px radius, with an arrow that mirrors in Arabic and a soft plum shadow |
| Content width | 74rem | 85rem (1360 px) with a responsive gutter |
| Feature cards | Small icon, text and a plain chip or pill | Larger icon tile and heading, live HTML art: blurred-photo discovery list, scalloped stamp card, perforated ticket |

Unchanged: navigation targets, registration links, the pricing calculator and catalog, the FAQ, legal and market notices, `noindex`, app-in-development wording, the live dashboard components in the previews, and the labelled non-functional cashier QR.

### Comparison with the concept (above the fold)

Compare [the concept](landing-concept.png), which is 1536 px wide, with `en-desktop-1440-fold.png` and `en-desktop-1280-fold.png`.

**Now matching:**
- the substantial plum wordmark
- the dashed mono eyebrow
- a three-line bold serif headline with a curved apricot brush stroke under "back for."
- a large plum CTA
- a warm café photograph on the inline-end side, with the reward ticket overhanging its start corner

**Remaining differences, deliberate:**
- No counter QR. The table card in the image carries only the stamp mark.
- The CTA reads "Get started", the approved copy.
- The supporting copy is the approved text, in Inter rather than the concept's serif.
- A visible caption labels the image as generated.

**Remaining differences, from assets:**
- The image is 4:3, cropped to 3:2, so the phone sits more centrally than in the concept.
- The photograph's phone lettering is English on the Arabic page too (owner decision).

### Remaining asset needs

1. Optional: a text-neutral or Arabic-lettered version of the hero scene for the Arabic page.
2. Real merchant photography with usage rights before public launch, if the owner prefers it to generated imagery.
3. The generated hero photograph shows the earlier typeset "tornaki." and "t." marks on the phone and the table card. Images are never edited, so a replacement or regenerated scene with Logo A is needed. Owner decision; not done under decision 34.
4. The round "TORNAKI · LOYALTY" stamp (`RoundStamp`) sets the name in a font around a typeset "t.", in one ink and rotated. Logo A cannot replace the "t." without composing an unsupplied lockup and rotating the artwork. It needs stamp artwork from Astra or an owner decision. Unchanged under decision 34.

## Screenshots

Captured by `apps/web/e2e/landing.spec.ts` with `CAPTURE_LANDING=1` (Chromium, reduced motion, fonts loaded).

**Current** ([screenshots/refinement/](screenshots/refinement/)): for each language (`en`, `ar`), at `desktop-1440`, `desktop-1280` and `mobile-390` (390 × 844 at 2×), an above-the-fold capture (`…-fold.png`) and a full page (`…-full.png`). For example, [en-desktop-1440-fold.png](screenshots/refinement/en-desktop-1440-fold.png) and [ar-mobile-390-full.png](screenshots/refinement/ar-mobile-390-full.png).

These captures predate Logo A. The current header, footer and illustrations in both languages are in [../ux/screenshots/logo-a/](../ux/screenshots/logo-a/), captured by `apps/web/e2e/brand.spec.ts` with `CAPTURE_BRAND=1`.

**Before the refinement**, kept for comparison ([screenshots/](screenshots/)): `en-desktop.png`, `en-mobile.png`, `ar-desktop.png` and `ar-mobile.png` (desktop 1280 px wide; mobile is the Pixel 7 profile).

## Still pending

- Review of the generated imagery's usage terms, or replacement with licensed merchant photography, before public launch.
- Optional: a neutral or Arabic hero asset (see [Remaining asset needs](#remaining-asset-needs)).
- Final legal pages.
- Indexing by search engines: the page stays `noindex` until launch.
- Safari, Firefox and device checks, including Arabic shaping on iOS and Android browsers.
