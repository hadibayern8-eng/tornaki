# Decision 64A · Mobile sign-in corrections

What ChatGPT's independent review of decision 64 found, what was corrected, and the evidence. The decision itself (D1 to D16) is in [status](../../../delivery/status.md#mobile-sign-in-corrective-pass--december-25-2026).

**State: formally accepted by the owner** in decision 65 (D1), together with decisions 64 and 64B, at `f365c0a` ([record](../../../delivery/status.md#sign-in-pilot-accepted--december-25-2026)). Its review found one more defect and answered the open differences: [decision 64B](../decision-64b/README.md).

| Read | For |
|---|---|
| [Correction matrix](correction-matrix.md) | Each finding: was it right, why it happened, what changed, how it is tested |
| [Visual comparison](visual-comparison.md) | Astra, decision 64 and now, side by side |
| [Remaining differences](remaining-differences.md) | What the owner approved, and what is still open |
| [Authentication regressions](authentication-regressions.md) | What happens to a number and a code in every situation |
| [Testing and regressions](testing-and-regressions.md) | What was run, what failed on the way, what was not checked |

## Evidence

| Folder | Content |
|---|---|
| [evidence/android/](evidence/android/) | Unaltered screenshots of the corrected app on the emulator |
| [evidence/before/](evidence/before/) | The three defects, reproduced on the app as it was at `6d6cfd8` |
| [evidence/comparisons/](evidence/comparisons/) | The boards |
| [evidence/index.csv](evidence/index.csv) | Each screenshot with screen, language, size, text size, commit, reference and board |

All accounts, names, numbers and codes are synthetic. The numbers are from the range reserved for fiction.
