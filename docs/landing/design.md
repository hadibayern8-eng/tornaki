# Tornaki landing page design

**Status:** Owner-selected exploratory visual direction, 2026-12-10. Documentation only; not implementation approval or a roadmap change.

## Direction

Modern retail editorial: combine the Stampwork reference's tactile stamps, receipt/ticket details, editorial typography and real merchant photography with premium minimalism, restrained bento grids and warm human imagery. Avoid generic SaaS gradients, decorative dashboard clutter and invented claims. The concept should feel like a retail brand supported by technology.

## Concept reference

The generated landing-page concept is intended to sit beside this file as `landing-concept.png`. Binary upload is pending; do not treat its absence as an implementation dependency. The concept is a visual reference, not a final UI specification.

## Color authority

Follow [colors.md](../ux/colors.md), including its approval status, exact shared tokens and semantic roles. Public canvas `#FFF8F1`, white header/cards `#FFFFFF`, Brand `#492341` for headline/wordmark/primary CTA, Ink `#251F24` for copy, Muted `#625761`, BrandTint `#F2EAF0`, Apricot `#FFAB78` for earned rewards and offer highlights, ApricotTint `#FFF0E6`, Line `#DFD8DE`, and BrandPressed `#35182F` for footer. Use White on Brand and Ink on Apricot. Keep merchant photography in original colors. The generated rendering is not a source of exact color values.

## Landing layout proposal

- White header: Tornaki wordmark, How it works, Plans, For customers, English/Arabic selector, secondary Sign in and primary retailer signup.
- Cream split hero: editorial plum headline, proposed copy “Make every visit worth coming back for”, concise retailer benefit, primary retailer CTA. Real café/merchant photography with a phone showing loyalty progress and a tactile reward ticket; keep image and copy visually balanced.
- White feature cards on Canvas: nearby discovery, earning progress, and unlocked rewards. Use Brand map pins and stamps, and Apricot earned reward treatment. Use subtle perforation and dashed dividers as decorative motifs, not essential controls.
- Customer app download, plan comparison, supported market notice, signup, FAQ/help/privacy/deletion and dark footer according to the authoritative contracts. Use official store badges only when appropriate. Do not invent prices, trial terms, merchant counts or availability.

## Typography and responsive behavior

Proposed expressive editorial serif for hero/display headings, readable sans-serif for functional text, restrained monospaced labels for ticket details. Font choices and spacing remain exploratory. Use generous whitespace, modest rounding, and clear hierarchy. Stack hero copy and imagery on narrow screens; support Arabic RTL and English with logical spacing, readable translated text, and no mirrored QR codes. Follow documented contrast and focus requirements.

## Product and delivery guardrails

[Business flow](../product/business-flow.md) governs behavior; [screens](../ux/screens.md) governs derived interaction requirements; [colors](../ux/colors.md) governs colors. The mock's static counter QR and 'scan to earn'/'every visit' wording are illustrative only: validate against the actual cashier-issued QR, purchase confirmation and earning eligibility before using any public copy or imagery. No claim of instant earning, unapproved feature, or pilot feature as launch scope. The mock QR is not functional. Do not copy illustrative merchant names as testimonials. No application code, roadmap, existing documentation or tests are changed by this design note. Implementation remains subject to roadmap and owner approval.
