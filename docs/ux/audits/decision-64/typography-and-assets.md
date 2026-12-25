# Fonts, icons and other files

## Fonts

| Use | English | Arabic |
|---|---|---|
| Editorial headings (chosen screens only) | Libre Baskerville Bold | Noto Naskh Arabic Bold |
| Everything else | The phone's own font | The phone's own font |

**Where the files came from, their licences and checksums:** [decision record 0012](../../../decisions/0012-web-typography-and-spacing-tokens.md#mobile-font-binaries). A test compares the four files with those checksums on every run. In short: both files come from the projects that publish them, unmodified, under the SIL Open Font License 1.1, which allows use in a commercial app at no cost. The licence texts travel with them.

- **Do not shrink or convert the Libre Baskerville file.** Its licence reserves the name for the original.
- **The larger Noto file is deliberate.** The smaller ones have no Latin letters, so *Tornaki* inside an Arabic heading would appear in another font.

**While the fonts load,** a heading keeps its place and is not drawn. After 1.5 seconds, or if a file fails, the phone's bold font is used and stays for that run, so a heading never changes in front of the reader. Nothing is downloaded. Tested: success, failure, and a load that never ends.

**Where they are visible today:** only on the development page ([picture](evidence/android/specimen-type-411-en.png), [Arabic](evidence/android/specimen-type-411-ar.png)). The sign-in title is a system-font title in Astra's design, so sign-in does not use them.

## Icons

Astra's 22 icons, copied path for path from the approved package. A test compares every one with its file. Only the two that point forward (arrow and small arrow) turn around in Arabic.

**Open question for the owner:** the design package names no licence for the icons themselves. They were delivered by Astra for Tornaki, like the logo. The written assignment that is already outstanding for the logo ([brand](../../../brand/README.md#outstanding-qualification)) should name the icons too.

## Logo

The approved header file, unchanged. It is never mirrored and does not grow with the text size. The empty-state component uses the approved symbol file `splash-icon.png`; no product screen shows it yet.

## Size

The fonts add about 480 KB to the app. Icons are code, not pictures.
