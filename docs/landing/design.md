# Tornaki landing page design

**Status:** Approved by the owner on December 11, 2026 (owner decision 6): the modern retail editorial direction below, and the hero copy. Implemented in phase 02 (`apps/web/components/landing/`). The [business flow](../product/business-flow.md) still governs every product claim.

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
| Merchant photography (café, hand, phone) | An illustrated composition of the approved motifs, labelled "Illustrative preview" | No photograph with usage rights is available yet. None was substituted. |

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

1. White header: wordmark; How it works, Plans, For customers, FAQ; language switch; Sign in; Get started. On narrow screens the links move into a disclosure menu.
2. Canvas hero, split: the editorial headline and approved copy, beside the illustrated receipt, phone and ticket.
3. Three feature cards (concept): discover, earn, unlock.
4. How Tornaki works: publish a program, issue a QR at checkout, customers collect progress.
5. Retailer benefits as a restrained bento: one plan for every shop, verified shops, staff access, prepaid billing, Arabic and English.
6. Customer wallet introduction, with honest app availability.
7. Product previews. The subscription summary and verification checklist are the same React components the retailer dashboard uses. The customer card and cashier QR are labelled illustrative, and the QR is decorative and non-functional.
8. Plans: Basic, Growth and Platinum from the versioned catalog in `packages/domain`. A term selector and shop calculator follow the business-flow examples (BRF: $35 a month, $350 a year). Every price is labelled "Provisional pilot price". Pilot features are named as not part of launch plans. The supported-market notice and the tax note appear below the plans.
9. FAQ, then the final call to action, then the footer, with privacy, terms, help, contact and account deletion. Those pages say they are pending legal review rather than inventing terms or contact details.

## Typography and responsive behavior

Typography: an editorial serif for display headings, a readable sans-serif for functional text, and monospaced labels for ticket details. All are system font stacks ([0012](../decisions/0012-web-typography-and-spacing-tokens.md)).

Layout:
- generous whitespace, modest rounding and a clear hierarchy
- the hero stacks on narrow screens
- logical properties throughout, so Arabic RTL mirrors layout but never QR codes

Accessibility and motion:
- a skip link, landmarks and visible two-ring focus
- labelled controls, and price changes announced through `aria-live`
- motion is a short rise and a stamp press, off under `prefers-reduced-motion`

## Product and delivery guardrails

[Business flow](../product/business-flow.md) governs behavior; [screens](../ux/screens.md) governs derived interaction requirements; [colors](../ux/colors.md) governs colors. No claim of instant earning, no unapproved feature, and no pilot feature presented as launch scope. No testimonials, merchant counts, statistics or store availability. The synthetic brand names in illustrations (Cedar Cup, Olive Crumb, Harbor Pages) are invented fixtures, not merchants.

## Screenshots

Captured by `apps/web/e2e/landing.spec.ts` with `CAPTURE_LANDING=1` (Chromium, reduced motion), in [screenshots/](screenshots/): `en-desktop.png`, `en-mobile.png`, `ar-desktop.png` and `ar-mobile.png` (desktop 1280 px wide; mobile is the Pixel 7 profile).

## Still pending

- Licensed merchant photography (the owner supplies it with usage rights; the hero art then gains a photo layer).
- A licensed display typeface (optional, [0012](../decisions/0012-web-typography-and-spacing-tokens.md)).
- Final legal pages.
- Indexing by search engines: the page stays `noindex` until launch.
- Safari, Firefox and device checks.
