# Policies for Stage C4

Approved by the owner with decision 73 (D2), December 29, 2026. They answer the [questions of decision 72](../decision-72/owner-decisions.md). Back to the [record](README.md).

**An approved policy is not an authorization to build it.** The last column says where each one stands. Decision 74 closed C4.1 and changed no policy. Decision 76 closed C4.2 and changed none.

| ID | Policy | Stands |
|---|---|---|
| C4-D01 | **Proof of identity inside the session.** Only with a method already authorized for this customer. It makes no new account, opens no unrelated session, links nothing by itself, is not the ordinary sign-in and never sends the deletion request by itself. A proof for one purpose is preferred. A verified contact number does not qualify by itself. [What must be reviewed first](#before-c4-d01-is-built) | **Implemented** for the deletion request and accepted (C4.2). For sign-in methods: **implemented** by decisions [77](../decision-77/README.md) (server, accepted) and [78](../decision-78/README.md) (pages, not accepted yet) |
| C4-D02 | **Sign-in methods in two steps.** C4.1 shows the methods and the masked number. Adding and removing follow in C4.3, after their own authorization and security review | Reading **implemented** (C4.1). Adding and removing **implemented** by [decision 78](../decision-78/README.md), not accepted yet |
| C4-D03 | **Only rows that work.** *Your reports* and *Notices* are kept. No disabled or empty rows | **Implemented** (C4.1) |
| C4-D04 | **Tornaki's approved words in Astra's deletion layout.** They say that a request is recorded, never that data was erased at once or that processing has begun | **Implemented** and accepted (C4.2) |
| C4-D05 | **The ten-minute rule stays.** A deletion request needs a sign-in of the last ten minutes, and the server decides | In force. Since C4.2 a confirmation for this one purpose satisfies it too (revision R33) |
| C4-D06 | **Customers are asked before they sign out.** Cashiers and other staff are not, until Stage D | **Implemented** (C4.1) |
| C4-D07 | **A method of another account is refused.** Accounts are never joined by themselves | **Implemented**: refused by the server, explained by the app ([decision 78](../decision-78/README.md)) |
| C4-D08 | **A warning before a method is removed,** and at least one usable method stays | **Implemented** by [decision 78](../decision-78/README.md), not accepted yet |
| C4-D09 | **WhatsApp as an additional method waits** until account recovery is designed. Signing in with WhatsApp is unchanged | Deferred |
| C4-D10 | ***Sign out on all devices* waits** for its own assignment on account security | Deferred |
| C4-D11 | **Help and support wait** until they lead somewhere approved | Deferred |
| C4-D12 | **The name is for reading.** No editing, no further personal details, no photo | **Implemented** (C4.1) |
| C4-D13 | **Taking back a deletion request waits** for the approved rules on processing and retention | Deferred |

OD-06, the switch between customer and workspace, is **undecided**.

## Before C4-D01 is built

The architecture must first answer whether renewing the proof for the whole session would also permit managing sign-in methods. Before authorization, these are reviewed: separation of purposes, binding to the session, expiry, protection against replay, audit records, limits on attempts, and any migration.

**Examined (December 29, 2026):** [decision 74](../decision-74/architecture.md) answers these points with a proposal. It was approved and built with [decision 75](../decision-75/README.md), for the deletion request alone. Sign-in methods need their own confirmation ([C43-D01](../decision-76/owner-decisions.md#c43-d01)).
