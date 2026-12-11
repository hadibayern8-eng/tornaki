import { Catch, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { BillingError } from '@tornaki/billing';

interface JsonResponse {
  status(code: number): JsonResponse;
  json(body: unknown): void;
}

/** Billing refusals keep the API's error shape: a stable code and a readable message. */
@Catch(BillingError)
export class BillingErrorFilter implements ExceptionFilter {
  catch(error: BillingError, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<JsonResponse>()
      .status(error.status)
      .json({
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
      });
  }
}
