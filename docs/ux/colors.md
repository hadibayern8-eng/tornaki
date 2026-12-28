# Tornaki color specification

**Approved baseline · Light theme · Repository path: `docs/ux/colors.md`**

Use this file as the color reference for the landing page, iOS and Android apps, retailer portal, and staff dashboards. The business-flow document determines which screens, actions, entitlements, and statuses exist. This file determines how they look. Use the same color roles in English and Arabic, including right-to-left layouts.

The approved logo artwork (Logo A, owner decision 17) uses only Brand, Apricot, Canvas (cream), White and Black from this palette. Its treatments, clear space and backgrounds are in [the brand guidelines](../brand/guidelines.md). This file remains the color authority. Where this file says "wordmark" or "Brand mark", read it as the approved logo, integrated under owner decision 34 ([where the logo is used](../brand/README.md#where-the-logo-is-used)). The logo files carry their own approved colors; no token changed.

## 1. Shared tokens

The short names below are token identifiers. A pair written as “Ink on Apricot” means foreground first, background second. Keep HEX values in the shared theme and reference roles from components.

| Token | sRGB HEX | Use |
|---|---|---|
| Brand | `#492341` | Wordmark, links, primary actions, active navigation, earned progress |
| BrandHover | `#603258` | Hovered primary button |
| BrandPressed | `#35182F` | Pressed primary button, dark footer |
| BrandTint | `#F2EAF0` | Selected filters, selected rows, current step, secondary-button hover |
| Apricot | `#FFAB78` | Earned reward, offer highlight, call to action on a dark brand panel |
| ApricotTint | `#FFF0E6` | Reward detail panel and offer preview |
| Canvas | `#FFF8F1` | Public and customer-facing page background |
| White | `#FFFFFF` | Cards, forms, sheets, QR background, text on dark brand fills |
| WorkCanvas | `#F7F5F7` | Retailer, cashier and support workspaces |
| Ink | `#251F24` | Body copy, values, text on apricot |
| Muted | `#625761` | Supporting copy, placeholders, timestamps and chart axes |
| Line | `#DFD8DE` | Decorative dividers, card boundaries and gridlines |
| Control | `#796D77` | Input outlines, unchecked controls, empty stamp outlines |
| Disabled | `#EAE6E9` | Disabled controls and loading skeleton base |
| Black | `#000000` | QR modules |
| Success / SuccessTint | `#176145` / `#E8F5EE` | Confirmed payment, successful scan, approved or redeemed |
| Warning / WarningTint | `#805000` / `#FFF3D6` | Pending review, expiring soon, action required |
| Error / ErrorTint | `#A12638` / `#FDECEF` | Failed payment, rejected submission, invalid code, destructive action |
| Info / InfoTint | `#245787` / `#EDF4FC` | Scheduled change, informational notice, processing |

For a status chip, pair each status foreground with its corresponding tint and add a label. Use an icon as well for inline alerts. “Reward earned” uses Ink on Apricot with a badge icon. “Reward redeemed” uses Success on SuccessTint with a checkmark. These are different events.

## 2. Shared interactive components

| Component | Default | Interaction and exceptions |
|---|---|---|
| Primary button | White on Brand | Hover BrandHover, pressed BrandPressed, loading retains its fill with a white spinner and progress label. Disabled becomes Muted on Disabled. |
| Secondary button | Brand text and Brand outline on White | Hover BrandTint, pressed Disabled. Text links use Brand and underline inside prose. |
| Accent button on a dark panel | Ink on Apricot | Hover and press Ink on ApricotTint. Use on the landing hero or reward panel when that panel has a dark fill. |
| Input, picker, search | Ink value, Muted placeholder, White fill, Control outline | Focus Brand outline. Invalid Error outline plus an Error message below. Read-only fields retain Ink text with a WorkCanvas fill and explicit read-only treatment. |
| Checkbox, switch, radio, slider | Control outline or inactive track on White | Checked fill and active slider track Brand, check and switch thumb White. Keep numeric slider value visible in Ink. |
| Focus indicator | 2 px White inner ring plus 2 px Brand outer ring | Use both rings on keyboard-focusable elements, including links, map controls and chart filters. |
| Destructive confirmation | Error text on White for the initiating action | In the confirmation dialog use White on Error for the destructive button and the ordinary secondary style for cancel. |
| Loading, empty, offline | Disabled skeleton on White; empty-state headline Ink and explanation Muted | Offline banner Warning on WarningTint. A failed load uses Error on ErrorTint with a labeled retry action. |
| Dialog, sheet, toast | White surface, Ink heading, Muted description | Modal backdrop Ink at 48%. Toasts use semantic foreground/tint pairs. Keep text on opaque surfaces over photography and maps. |

## 3. Public landing page and web signup

| Region | Exact treatment |
|---|---|
| Header and mobile menu | White header and drawer, Brand wordmark, Ink navigation, Brand active underline. “Sign in” uses the secondary style and retailer signup uses the primary style. |
| Hero | Canvas background, Brand headline, Ink supporting text, primary retailer CTA. Use an opaque Brand panel with White text and an Apricot CTA if the hero design puts copy over an image. Keep merchant photographs in their original colors. |
| Customer app download | White panel, Ink heading, Muted device instructions. Keep official store badges in their supplied colors. The QR download tile uses Black on White. |
| How it works and feature illustrations | White cards on Canvas. Nearby discovery uses a Brand map pin, earning uses Brand stamps, and the unlocked reward uses Apricot with Ink lettering. |
| Plan comparison | White plan cards with Ink prices and Muted billing periods. The selected plan has a Brand outline, BrandTint header and a “Selected” label. Use Brand checks for included capabilities. Show unavailable features with Muted text and a dash. Apply the same purchase button style to Basic, middle tier and Platinum. |
| Term selector and signup form | Selected term White on Brand; unselected Brand on White with Control outline. Show price and due-today amount in Ink. Use InfoTint for explanatory billing text and ErrorTint for submission failure. |
| FAQ, contact and footer | FAQ question Ink, expand icon Brand, answer Muted on White. Contact submission uses SuccessTint after confirmation. Footer White on BrandPressed with underlined White links. |

## 4. Customer mobile app · iOS and Android

| Screen or state | Exact treatment |
|---|---|
| Splash, sign-in and verification | Brand mark on Canvas. White sign-in panel, provider buttons following provider branding. Phone/WhatsApp action uses the primary style. Code fields use White/Control, active field Brand, invalid code Error plus text. In the app since decision 71: no panel; the number stands in a White pill on Canvas with a soft shadow and, since decision 71A, the thin Control outline of the other fields (in use Brand, refused Error, both wider without moving anything), code boxes have a Line edge, active Brand, invalid Error ([revision 02](audits/decision-71/design-mapping.md)). |
| Location and notification permissions | In-app explanation on Canvas, Brand location or bell icon on BrandTint, primary enable button and secondary “Later” action. System permission prompts and OS-delivered push notifications follow the device appearance. |
| Home, discovery and map | Canvas, White cards, Ink store names and Muted distances. Standard map pins Brand with White icon; selected pin Ink on Apricot with a Brand outline and store-name callout. Nearby radius uses Brand at 12% fill with solid Brand edge. Put map controls on opaque White. |
| Bottom navigation and wallet | White bar, Brand icon and label for current destination with BrandTint indicator; inactive icons and text Muted. Wallet cards use White, Ink retailer names and Brand progress. Preserve retailer logos on their own neutral tile. |
| Program detail and earning | White program card, Ink title, Muted dates. Earned stamps White check on Brand; remaining positions outlined Control on White. Show “7 of 10” in Ink. Points programs use Brand progress plus a numeric balance. |
| Prize wheel | Alternate BrandTint and ApricotTint segments with Ink labels and Control separators. Brand pointer has a White edge. Show the winning outcome in a separate labeled result panel. |
| QR scan and purchase receipt | Outside scanning window use Ink at 60% opacity, White guide corners with a Black edge. Place instructions on opaque BrandPressed. Confirmed purchase uses SuccessTint. If the same scan earns a reward, add a separate Apricot reward panel below the receipt. |
| One-time offer and redemption | Offer label Ink on Apricot, terms Ink on ApricotTint, redeem CTA White on Brand. Use WarningTint for an approaching deadline, SuccessTint for redeemed, Muted on Disabled for expired or fully claimed. |
| Program history | Completed badge uses Ink on Apricot with a medal icon. An ended, incomplete program shows Muted on WorkCanvas with final progress, e.g. “Ended · 7 of 10”. Display the earned badge independently of redemption status. |
| Notifications, account and support | Unread item uses BrandTint plus a Brand dot and “Unread” label. Read items use White. Support ticket open uses InfoTint, awaiting customer uses WarningTint, resolved uses SuccessTint. Show retailer responses and customer replies with sender labels. |
| Status and system bars | Dark icons on Canvas, White or WorkCanvas; light icons on Brand or BrandPressed. In light-theme v1, set app-owned surfaces explicitly on both platforms and check readability when the device requests dark appearance. |

## 5. Cashier mobile workflow

| Step | Exact treatment |
|---|---|
| Invite and location identity | White card on WorkCanvas, Ink retailer/location names, Brand invitation action. Pending invite WarningTint, invalid or expired invite ErrorTint with a plain-language reason. |
| Program tiles | White tiles on WorkCanvas, Brand program icon, Ink program name and Muted earning unit. Selected tile gets a Brand border. Render a disabled program with a Disabled fill and a reason. |
| Quantity, amount or points | White entry panel, Ink numeric value, Brand increment controls, Muted unit label. Show errors beside the field in Error. “Generate QR” is White on Brand when the entry is valid. |
| Issued one-time QR | Black modules on solid White with a clear White quiet zone at least four modules wide. Keep logos, gradients, borders and status tints outside it. Put “Waiting for scan” below in Info on InfoTint. |
| Scan outcome and return to tiles | Confirmed scan uses a Success check and text. After the prescribed return to tiles, retain confirmation in a toast. Pending server confirmation stays Info. Expired, rejected and already-used codes carry distinct text; use Warning for expired or used, Error for rejected. |

## 6. Retailer SaaS dashboard

| Screen or control | Exact treatment |
|---|---|
| Shell and location switcher | WorkCanvas page, White sidebar, top bar and cards. Active sidebar item Brand on BrandTint with a Brand leading bar. Anchor it to the logical start edge for RTL. Show active brand and location in Ink. |
| Overview and analytics | KPI values Ink, labels Muted. Use Brand for the main series, Info for comparison and Control for a benchmark. Also use solid, dashed and dotted strokes and direct labels. Revenue uses Ink; a favorable change uses a Success arrow plus signed value. |
| Tables, filters and pagination | White rows, WorkCanvas header, Ink titles, Muted metadata, Line dividers. Hover WorkCanvas; selected row BrandTint plus checked control. Active filter Brand on BrandTint; current page White on Brand. |
| Programs and editor | Draft Muted on WorkCanvas, scheduled InfoTint, live SuccessTint, ended Muted on Disabled. Selected earning mechanism gets Brand border and check. Dates use Ink on White. Invalid end date gets Error beside the date field. Preview uses the customer palette. |
| Nearby and inactivity rules | Radius slider uses Brand active track; selected range is explicitly labeled in meters or kilometers. Selected cooldown uses White on Brand. A plan-locked control uses Disabled fill, lock icon and Muted explanation. Distinguish existing-member and wider audiences with written labels. |
| Campaign and one-time offers | Editor on White, preview offer on ApricotTint. Scheduled send InfoTint, delivered SuccessTint, paused WarningTint and failed ErrorTint. Display each delivery state in text beside its icon. |
| Brands, locations and verification | Logos on White. Verified location uses SuccessTint; pending review WarningTint; rejected ErrorTint with reason. Keep brand approval and location approval in separate labeled fields. Show unpaid location add-on with a Brand purchase action. |
| Cashiers and invitations | Active assignment SuccessTint, pending invite WarningTint, revoked access Muted on Disabled. Invitation link, QR and user-ID options share the same secondary-button style. Remove-access confirmation uses Error. |
| Subscription, invoices and payment | Current plan has Brand outline. Paid-through date and totals Ink. Successful payment uses SuccessTint. Scheduled renewal changes use InfoTint and effective date. Failed payment with frozen benefits uses ErrorTint plus an explicit recovery CTA. A confirmed refund uses SuccessTint with the label “Refunded”. |
| Retailer support and disputes | Open InfoTint, awaiting retailer WarningTint, resolved SuccessTint. Use White evidence cards and Ink descriptions. Reserve Error for failed actions or a negative decision with an explicit label. |

## 7. Platform administration and support views

Apply these treatments wherever the approved staff workflow exposes the relevant function.

| Staff view | Exact treatment |
|---|---|
| Work queues | White table on WorkCanvas, Ink case ID, Muted timestamps. Selected case uses BrandTint. Overdue uses ErrorTint with clock icon and elapsed time. |
| Official papers and ownership review | White document viewer frame with original evidence colors. Pending review WarningTint. Approval uses SuccessTint; rejection uses ErrorTint with the reason. Separate brand and location records visibly. |
| Reward complaint investigation | Customer claim and retailer response both use White cards with Ink sender labels. Review timeline uses Info; unresolved action uses Warning; recorded decision gets an explicit text label. |
| Billing investigation and audit | Monetary amounts Ink. Show paid, failed, refund pending and refunded as separate text states. Audit rows stay neutral. Highlight only the specific event requiring staff attention. |

## 8. Implementation and acceptance

1. Export shared semantic roles for web and mobile. Components use names such as `action.primary.background`, `reward.earned.background` and `status.error.text`. The shared theme maps those roles to the palette above. Merchant-supplied colors stay inside merchant artwork.
2. Use a minimum 4.5:1 contrast target for normal text and 3:1 for essential control outlines, focus indicators and chart marks against their adjacent surface. Test all implemented pairings including hover, errors, selected chips and map overlays. Apricot carries Ink text. Line is a decorative divider only.
3. Review representative captures for landing pricing, customer discovery, an earned reward, cashier QR, retailer billing freeze and staff dispute review. Verify each status remains understandable in grayscale and both LTR and RTL.
4. Test a generated QR on physical iOS and Android devices, including a device with dark appearance enabled. Verify its foreground, background and quiet zone from the rendered result.
5. When a color decision changes, update this file and the shared token mapping in the same change. Link this file from the documentation index. Track visual and device checks separately when the screens are implemented.

## Import notes

Imported December 10, 2026 from `Tornaki_Colors.md`, which was supplied beside the implementation pack. The text above is unchanged apart from the header and the language sentence, both edited on the owner's approval (see **Status** and **Languages** below). This file is the standalone source of truth for color usage. Reference it when implementing the shared web and mobile design tokens.

- **Status.** The owner approved the palette and semantic roles on December 10, 2026, with no value changes. The header previously read "Proposed baseline for review"; only the header and the language sentence changed (see Git history and the [import report](../delivery/import-report.md)).
- **Languages.** The imported introduction listed English, Arabic and French. The owner confirmed on December 10, 2026: English and Arabic at launch, with full right-to-left support. French is deferred. If it is added later, the same roles apply unchanged.
- **Pilot screens.** The prize wheel and nearby-radius treatments apply only where the business flow exposes those features. The wheel and background nearby alerts are pilot features.
- **Other tokens.** Spacing and typography tokens were defined in phase 02 in `packages/tokens` ([0012](../decisions/0012-web-typography-and-spacing-tokens.md)). Motion is limited to short CSS transitions, off under reduced motion; no separate motion tokens yet.
- **Mobile tokens** (owner decision 64, December 25, 2026). `packages/tokens/src/mobile.ts` holds the app's spacing, radii, type roles, sizes, motion and a few color roles that point at the palette above, as plain numbers. The palette and every CSS variable are unchanged. The measurements are Astra's proposals, approved as starting values subject to visual validation (D14).
