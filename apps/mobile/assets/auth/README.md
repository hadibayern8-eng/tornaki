# Sign-in artwork

Used by the sign-in pages (owner decision 71, [revision 02](../../../../docs/ux/mobile/revisions/02/source-README.md)). Each picture has a base file, `@2x` and `@3x`; code names the base only. Checks, corrections and checksums: [decision 71, artwork](../../../../docs/ux/audits/decision-71/artwork.md).

| File | What it is | From | Licence of the file |
|---|---|---|---|
| `lb`, `ae` | Flags of Lebanon and the United Arab Emirates | flag-icons 7.2.3 | MIT ([text](../../../../docs/ux/mobile/revisions/02/licenses/flag-icons.txt)). The notice must go with every published app |
| `google`, `apple`, `facebook` | The marks of the sign-in providers | The `logos` icon set by Gil Barbara, through Iconify | CC0 1.0, for the drawing only |

Every other country shows the flag character of the phone's own font (decision 71A): no file, no licence, and the drawing of that phone. A font without a flag shows the two ISO letters. The country names come from Unicode CLDR 48 under the Unicode License V3 ([`country-names.ts`](../../../../packages/i18n/src/country-names.ts)); that notice, too, must go with every published app.

**The provider marks belong to Google, Apple and Meta. CC0 gives no right to a trademark.** They stand here for local development, where no real provider is connected. Before a release, replace them with the artwork each company offers for its sign-in button, and follow its rules. The supplied Google mark is an older form.

Never recolor, stretch or redraw them.
