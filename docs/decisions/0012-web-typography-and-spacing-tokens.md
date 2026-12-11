# 0012 · Web typography and spacing tokens

- **Status:** Accepted
- **Date:** December 11, 2026
- **Decider:** Technical lead (implementation phase 02), within the owner's approval of the landing direction (owner decision 6)
- **Context:** [Screens](../ux/screens.md) requires reusable spacing and typography tokens. [Colors](../ux/colors.md) noted that they were not defined. The approved [landing direction](../landing/design.md) calls for an editorial serif display face, a readable sans-serif and restrained monospaced labels, in English and Arabic.

## Decision

1. `packages/tokens` gains a small `spacing` scale (nine steps) and `typography` roles: display, text and mono font stacks, sizes, line heights and radii. `cssVariables()` emits them beside the color roles. No component system or utility framework was added.
2. **System font stacks only.** Display uses Iowan Old Style, Palatino or Georgia, falling back to Noto Naskh Arabic or Traditional Arabic for Arabic. Text uses the system UI faces with Noto Sans Arabic or Geeza Pro. No font file is downloaded at build or run time. This means no licensing question, no third-party request, and no layout shift.

## Alternatives considered

- **A licensed editorial typeface, self-hosted.** It needs a licence decision and font files in the repository. This can supersede this record without changing component code, because components use the token names.
- **`next/font/google`.** It downloads fonts at build time, an external dependency for every build.

## Evidence

The landing screenshots in `docs/landing/screenshots/` (Chromium, desktop and Pixel 7, English and Arabic). Browser journeys check direction, overflow and focus. Results: [status](../delivery/status.md#phase-02-evidence).

## Consequences

Glyph rendering differs by platform until a licensed typeface is chosen. Safari, Firefox and device checks are pending (phase 07).
