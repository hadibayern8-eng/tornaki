# Ways to prove identity before a deletion request

Three ways compared. **PROPOSED AND NOT AUTHORIZED.** Back to the [record](README.md).

**Recommended: B,** a short confirmation that counts only for the deletion request.

## 1. The three ways

| | |
|---|---|
| **A · Renew the sign-in** | Proving identity sets the sign-in time of the running session to now |
| **B · A proof for one purpose** | Proving identity leaves a separate note on the running session: *confirmed for the deletion request, at this time, with this method*. Only the deletion request reads it |
| **C · Use what exists** | The code for verifying a contact number, or the ordinary sign-in |

## 2. Why not A

The sign-in time is read in four places: the deletion request, linking a method, removing a method and releasing the number. A code meant for the deletion request would for ten minutes also allow changing **how the account is entered**. The check P06 showed it: with the time renewed, all three other actions passed.

The ordinary renewal of a session does **not** do this (P05). Only a change like A would.

## 3. Why not C

| Existing part | Why it does not fit |
|---|---|
| Code to verify a contact number | Refuses the account's own number, is not tied to a session, and proves only a contact number. C4-D01 excludes that |
| Code to sign in | Not tied to an account; its purpose is a new session |
| Ordinary sign-in | Opens another session and can create an account (P07) |
| A third purpose in today's table | The database refuses it (P09) |

What C offers is **patterns**, and B uses them: codes with a purpose, a second proof kept on a session (as for owners' and administrators' MFA), checking a provider's credential without opening a session.

## 4. Comparison

| | A · Renew | **B · One purpose** | C · Existing |
|---|---|---|---|
| Fits the present design | Yes, smallest change | Yes, same patterns | No, without bending rules |
| What it allows | Deletion, **linking, removing, releasing the number** | The deletion request only | Whatever its own purpose allows |
| Session goes on | Yes | Yes | Not with the ordinary sign-in |
| Several devices | Each its own | Each its own; one request for the account | Mixed |
| Expires | Ten minutes, for four actions | Ten minutes, for one action | By its own rules |
| Used again | Any number of times in ten minutes | Once | — |
| Taken back | Only with the session | With the session, with the method, and by use | — |
| Two requests at once | Safe | Safe, the session row decides | — |
| Answer lost | Harmless | Harmless: the status tells whether the proof stands | — |
| For the customer | Same pages | Same pages | A new sign-in, pages rebuilt |
| API | Two to three addresses | Three addresses | Changes the meaning of existing ones |
| Database | A small migration for the codes | A small migration | A small migration |
| To run and maintain | Least | Slightly more: two values | Most exceptions |
| Tests | Every sensitive action, again and again | One purpose, and that nothing else opens | Hard to keep apart |
| Free local development | Yes | Yes | Yes |

A saves almost nothing: it needs the same pages, addresses and codes.

## 5. Forms of B

| Form | Judgement |
|---|---|
| **Two values on the session, plus a purpose for codes** | **Recommended.** The session already ends with sign-out, expiry and removal of its method, so the proof ends with it. Nothing new to clean up |
| A separate table of proofs | Sound, but more parts: lifetime, cleaning, links. Worth it only when several purposes exist, for example in C4.3 |
| A signed ticket for the app to carry | Lost with a lost answer, hard to take back, cannot be used up without a table |
| Code and request in one step | Fewest parts, but proving would send the request. C4-D01 forbids that |

The choice among forms is technical and open to the independent review.

## 6. Can every method take part?

| Method | Proof | On this computer | Real |
|---|---|---|---|
| WhatsApp number that signs in | Code to that number. The app never sends a number | Local stand-in, synthetic numbers | **Not built:** no real sender, no Cognito pool |
| Google, Apple, Facebook | A fresh credential of a method already linked | Synthetic persons | **Not observed:** no Cognito pool |
| WhatsApp number for contact only | **No** | Refused | Refused |

So every method can take part in the design, and all can be tested locally. None is proved with a real provider.

## 7. What a proof is not

It creates no account, opens no session, links and joins nothing, starts no registration and never sends the request.

**A limit to know.** It protects a phone left unlocked only partly: the WhatsApp code arrives on that same phone, and a provider may confirm without asking. The same is true of the ten-minute rule today. What limits the harm is that a request deletes nothing.
