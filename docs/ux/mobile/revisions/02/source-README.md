# Tornaki mobile authentication artwork

Open reference/original.webp for the owner's layout. The six PNGs are new design studies for English and Arabic, showing empty, ready and verification states above the native keyboard. They are illustrative, not emulator captures or approved copy. The two entry states share one screen for returning and first-time customers.

## Claude Code handoff
Keep this pack outside the repository until implementation is authorized. Reuse existing brand resources where possible. Suggested location for missing PNG families is apps/mobile/assets/auth/ alongside the existing brand directory. Keep each base, @2x and @3x together. Require only the base file. Use contain for logos and centered cover inside a circular frame for flags. The SVG originals are for design work. No new SVG runtime is required.

Build actual controls with native components. Preserve RTL navigation and LTR phone numbers and codes. Use the project translations, theme, server timing, provider availability and WhatsApp safety copy. The countdown, sample phone, provider order and legal links are illustrative. Do not ship reference images as UI.

## Sources
- tornaki.svg is apps/web/public/images/brand/wordmark-primary.svg from hadibayern8-eng/tornaki at 1e3089a. It deliberately retains the official serif lettering and plum dot.
- google, apple and facebook come from https://api.iconify.design/logos/ as google-icon.svg, apple.svg and facebook.svg. Brand marks belong to their respective owners. Check current provider branding requirements before release.
- lb (Lebanon) and ae (UAE) come from https://cdn.jsdelivr.net/npm/flag-icons@7.2.3/flags/4x3/ with the included MIT license.
