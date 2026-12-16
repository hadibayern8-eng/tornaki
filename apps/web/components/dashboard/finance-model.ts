import { parseIntegerInput, type IntegerInputProblem } from '@tornaki/domain/billing';

/**
 * The bank-transfer proposal form of the platform console's Finance tab (owner decision 39, MI-03).
 * Pure; the API validates everything again and still requires the amount to equal the invoice total.
 *
 * The amount is already in minor units (`POST /v1/platform/finance/bank-transfers`, `amountMinor`):
 * the whole number typed is sent unchanged, never multiplied, rounded or converted. Its currency is
 * the invoice's, which the server records. Only the amount is read as a number; the invoice
 * reference, bank reference and value date are sent exactly as entered.
 */
export interface TransferForm {
  invoiceReference: string;
  amountMinor: string;
  bankReference: string;
  valueDate: string;
}

export const EMPTY_TRANSFER: TransferForm = {
  invoiceReference: '',
  amountMinor: '',
  bankReference: '',
  valueDate: '',
};

/** A positive whole number of minor units that JavaScript, JSON and the API carry exactly. */
export const TRANSFER_AMOUNT_BOUNDS = { min: 1, max: Number.MAX_SAFE_INTEGER } as const;

/** Why the typed amount cannot be sent, or null when it can (docs/architecture/coding.md, "Integer input"). */
export function transferAmountProblem(form: TransferForm): IntegerInputProblem | null {
  const result = parseIntegerInput(form.amountMinor, TRANSFER_AMOUNT_BOUNDS);
  return result.ok ? null : result.problem;
}

/** The request body, or null when the amount is refused: never zero, a prefix or another reading. */
export function bankTransferRequestOf(form: TransferForm) {
  const result = parseIntegerInput(form.amountMinor, TRANSFER_AMOUNT_BOUNDS);
  if (!result.ok) return null;
  return {
    invoiceReference: form.invoiceReference,
    amountMinor: result.value,
    bankReference: form.bankReference,
    valueDate: form.valueDate,
  };
}
