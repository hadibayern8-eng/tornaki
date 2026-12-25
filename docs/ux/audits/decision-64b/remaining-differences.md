# Remaining differences

## Approved by the owner in decision 64B (D3)

| Difference from Astra | Condition |
|---|---|
| **Delivery not confirmed.** The app keeps the title *Check WhatsApp*, shows a blue information notice and lets the customer enter a code that did arrive. Astra: own title, red banner, *Try again* | Not confirmed does not mean failed. The whole notice stays readable |
| **After a wrong code** the button stays *Verify and sign in*, and the title *Check WhatsApp*. Astra: *Try again* | The whole message and the attempts left stay clear |

These answer the two questions decision 64A had left open. Astra's files are unchanged.

## Still in force from decision 64A

The [ten approvals](../decision-64a/remaining-differences.md#approved-by-the-owner) with their conditions: some are temporary, and none allows another difference. Also unchanged: the [open items from decision 64](../decision-64a/remaining-differences.md#known-from-decision-64-and-still-open) that concern the link button, the start picture and the field height.

## New with these corrections

Reported for the acceptance:

| Difference | Reason |
|---|---|
| At 360 × 640, with the keyboard open and a message shown, *Use a different number* is partly or fully behind the keyboard | The message, the field and the main button come first. Scrolling reaches it, and so does Back in the header |
| In the same case the message's upper edge touches the header, without its rounded corners | Up to 8 dp of its empty border make room for the button |

Astra draws no keyboard, so there is no reference for either.

## Deferred, before production

Unchanged: account recovery, written ownership of Astra's icons and logo, the `react-native-svg` override, iOS and physical devices ([release readiness](../../../delivery/release-readiness.md)).
