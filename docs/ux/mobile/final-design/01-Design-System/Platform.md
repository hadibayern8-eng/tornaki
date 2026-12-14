# Mobile foundations and rendering contract

Use tokens/shared.json for the 23 approved colors, semantic roles, nine spacing steps and 6, 12 and 20 corner radii. Platform measurements and proposed.json are mobile proposals. No shared web changes. Cream hosts editorial content, WorkCanvas hosts tills, white separates groups. Use Ink on Apricot and white on Brand. A colored status always has a text equivalent. Use Control for meaningful boundaries and Line only for decorative division. Reverse artwork on solid plum is the only dark treatment here.

## Layout

Four flexible columns, 16 outer inset, 12 gutter at 390. Span all four for forms, adjacent pairs only for short items. Use 12 outer at 320 when needed. At 600 and above center a single reading column up to 544. Preserve relative order in landscape and split view. Start-align headings and labels, end-align comparable amounts, center only codes and primary control text. Prefer 16 card padding, 8 label gap, 12 between controls, 24 between sections. Use 1-unit inside borders. Flat cards sit at level 0. Navigation uses a divider. Sheets use native modal elevation with a dimmed backdrop and no custom shadow. Circles, full pills and device outlines are shape exceptions.

Runtime insets override the drawn status bars. Paint to screen edges but inset interactive content on all sides. The 390-wide examples use pt on iOS, dp on Android and CSS px in the browser. Extended frames show scroll contents. Reserve space for the bottom bar, action, keyboard and gesture area exactly once. Keep a 16 gap beyond the final focused control. When vertical space is scarce, move the action into the scroll stack. Keep the scanner clear of tabs and never overlay the keyboard. In landscape, put controls beside the scan square if both still fit, otherwise scroll controls below.

- iOS · Use native stack push, leading Back and interactive edge return where safe. Sheet Close and swipe share the same discard guard. Respect Dynamic Island, home indicator and keyboard layout guide. Number pad has accessible Done and Next. Restore focus on dismissal.
- Android · Use edge-to-edge content and apply status, display cutout, navigation, gesture and IME insets. Use the larger of IME and bottom system inset. Back dismisses IME, then sheet, then pops the stack. Support predictive Back. Up returns within the task. Neither cancels a sale. Check gesture and three-button modes on target 35+.
- Browser · Use relative text, viewport safe insets, shrinking visual viewport and native history. Preserve selection through redirect. A browser Back or refresh reconciles the original result. Keep a sign-in and recovery path without installation. Do not expose claim secrets in visible history, analytics or referrers.

## Type and marks

See tokens/typography.json for all fifteen roles and language-specific line boxes. Proposed native source is a licensed static 700 TTF or OTF per editorial family, obtained from the upstream project and pinned by checksum with its OFL 1.1 notice before bundling. See sources 22–23. No web WOFF2 conversion. Use platform Arabic fallback on load failure. Native regular 400, semibold 600 or closest supported medium, bold 700 and system mono for LTR codes. Use scalable metrics on iOS, sp on Android and rem on web. Keep Arabic marks and descenders clear, use no artificial tracking or faux bold. Never cap text enlargement. SVG proofs approximate functional fonts with Liberation Sans, mono and Noto Sans Arabic. PDF commentary uses Inter. Fonts are not shipped for installation.

Use compact 752 × 162 primary on light, reverse on plum, symbol 232 × 232 in tight spaces. Leave one rendered dot diameter beyond visible art on all sides. Below about 24 high prefer the symbol, a recommendation subject to legibility. Never retype, mirror, stretch, shadow or mask artwork. Use the catalog name Tornaki in either language. Keep photos decorative, crop around the human interaction, never bake legible personal data into illustration. Replace the single illustrative café scene with cleared material before publication.

## Launcher and launch

Use apps/mobile/assets/brand/ as the future runtime reference. Use square opaque icon.png 1024 with system corners on iOS. Preview automatic dark and tint rendering first. Use only approved single-color geometry for a possible system mask after separate review. No custom tint or recolored dot. Use matching adaptive-icon-foreground.png and adaptive-icon-background.png layers for Android 8+, on 108 dp with salient artwork inside the central 66 dp safe circle. Supply adaptive-icon-monochrome.png as the Android 13+ themed mask. Check circle, squircle, rounded and inset crops on devices.

On cream use the primary symbol alone, static. Android 12+ without icon background uses a 288 dp canvas with a centered 192 dp safe circle. brand/Android-splash-inset.svg places the unmodified 232 canvas at 156 dp centered, leaving 66 dp each side. The 2× alpha extent has a maximum radius below 78 dp. With icon background use 240 and a 160 safe circle, scaling the whole composition by 5/6. Never substitute the tight splash-icon.png unchanged on masked Android. On iOS use a static launch surface matching the first screen, without a timed interstitial. Restore session into a named loading or retry state. Remove the splash on first usable frame.

## Interaction

Use 24-unit rounded outline icons with approximately 1.85 stroke. Mirror Back and directional arrows only. Keep marks, receipts, QR and clock semantics upright. Reserve 48 square targets in shared layouts, minimum 44 pt iOS, 48 dp Android and 48 CSS px here. Pair icons with labels or give them explicit names. Show a 2 white inner and 2 plum outer focus ring. Keep focus visible on scroll. Use BrandPressed on touch, BrandHover on pointer, preserve label width on busy, and place the reason beside blocked controls.

Press 90 ms ease-out, stack 220 and sheet 260 ms native easing, confirmed increment 180 ms ease-out, completion 420 ms once per confirmed event ID. Exit ease-in. Loading uses a static placeholder and polite progress text. No ticking animation or QR movement. Reduced motion removes displacement, transitions and celebration. Use optional native success feedback once on confirmation and retain visible wording with haptics off.

Authority and release checks are indexed in 00-Start-Here/sources.json, especially 0–5, 10–12, 16–17 and 20–23. Validate native rendering, appearance and behavior again with the shipping SDK.
