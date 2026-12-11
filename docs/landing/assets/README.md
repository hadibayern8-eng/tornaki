# Tornaki landing visual asset pack

Extract the ZIP at the repository root. It adds files only; it does not replace the existing landing concept, screenshots, design document or source code.

## Public assets

`apps/web/public/images/landing/hero-editorial.webp` and `hero-editorial-mobile.webp` are optimized variants of the QR-free Cedar Cup generated concept. Use as responsive hero photography with a visible localized illustrative-preview caption, not as a real customer, merchant or deployed app screenshot. Embedded English lettering is incidental illustrative content; do not use it to convey essential information. For Arabic, keep all meaningful content in localized HTML, do not mirror pixels, and use a localized/neutral replacement if the English imagery compromises the Arabic experience. Keep the existing translated HTML preview as a fallback.

## References (not public runtime assets)

- `hero-original-reference.png`: original generated café scene, **contains a static counter QR**; reference only. Do not publish.
- `discover-nearby.png`: discovery art direction; contains invented rating/distance/search UI; reference only. Recreate the safe visual in localized HTML/CSS.
- `earn-stamps.png`: tactile stamp-card reference; reproduce with translated HTML/CSS and label examples.
- `unlock-rewards.png`: perforated reward-ticket reference; reproduce with translated HTML/CSS and label examples.
- `preview-subscription.png`: reference only; contains fictional billing status, dates and automatic renewal. Preserve actual shared subscription summary component.
- `preview-onboarding.png`: reference only; preserve real shared checklist and actual workflow.
- `preview-wallet.png`: source of the approved-for-review QR-free hero candidate; fictional UI, not a live app screenshot.
- `preview-cashier-qr.png`: reference only, contains generated QR and misleading checkout wording. Do not publish. Retain the existing clearly labelled non-functional checkout illustration.
- `placement-guide-concept.png` and `prompt-sheet-concept.png`: generated visual notes, not authoritative instructions; this README and the Claude prompt supersede them.

All images in this pack were AI-generated in this conversation. They are not photographs of actual Tornaki merchants, and not evidence of implemented functionality. Review usage terms and record provenance before public release. No font binaries are included. The original approved layout remains `docs/landing/landing-concept.png` already in Git.
