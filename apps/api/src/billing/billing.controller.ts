import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  FakePaymentGateway,
  cancelSubscription,
  checkoutReturned,
  commitQuote,
  createQuote,
  keepPlan,
  keepSubscription,
  payInvoice,
  receiveWebhook,
  scheduleDowngrade,
  scheduleSlotRemoval,
  selectPlan,
  setRenewalMode,
  subscriptionView,
  validIdempotencyKey,
  withIdempotency,
  type BillingDeps,
  type Guard,
} from '@tornaki/billing';
import {
  commitChangeRequest,
  downgradeRequest,
  fakeCheckoutRequest,
  quoteRequest,
  renewalModeRequest,
  selectPlanRequest,
} from '@tornaki/contracts';
import { CurrentPrincipal, Public } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import type { AuthorizationService } from '../authorization/authorization.service.js';
import { invalidRequest, requireUuid } from '../errors.js';
import { header, parseBody, type HttpRequest } from '../http.js';
import type { RetailService } from '../retail/retail.service.js';
import { AUTHORIZATION_SERVICE, BILLING, RETAIL_SERVICE } from '../tokens.js';

interface RawRequest extends HttpRequest {
  rawBody?: Buffer;
}
interface HtmlResponse {
  setHeader(name: string, value: string): void;
  status(code: number): HtmlResponse;
  send(body: string): void;
}

function idempotencyKey(request: HttpRequest): string {
  const key = header(request, 'idempotency-key');
  if (!validIdempotencyKey(key))
    throw invalidRequest('Send an Idempotency-Key header (8 to 128 letters, digits, - or _)');
  return key;
}

/**
 * Subscription and payment commands (business flow: Subscription experience; billing contract).
 * Only the retailer owner, with MFA, completes paid changes; the authorization recheck runs
 * inside each command's own transaction. Prices come only from server quotes, and nothing is
 * activated by a browser redirect.
 */
@Controller('v1/retailers/:retailerId')
export class SubscriptionController {
  constructor(
    @Inject(BILLING) private readonly billing: BillingDeps,
    @Inject(RETAIL_SERVICE) private readonly retail: RetailService,
    @Inject(AUTHORIZATION_SERVICE) private readonly authz: AuthorizationService,
  ) {}

  #guard(principal: Principal, retailerId: string): Guard {
    return (trx) =>
      this.retail.ownerGuard(trx, principal, retailerId, 'subscription.manage').then(() => undefined);
  }

  @Get('subscription')
  async view(@CurrentPrincipal() principal: Principal, @Param('retailerId') retailerId: string) {
    const retailer = await this.authz.requireRetailer(
      principal,
      requireUuid(retailerId),
      'retailer.overview.read',
    );
    return subscriptionView(this.billing, retailer.id);
  }

  @Post('subscription/plan')
  @HttpCode(HttpStatus.NO_CONTENT)
  async plan(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Body() body: unknown,
  ) {
    const id = requireUuid(retailerId);
    const input = parseBody(selectPlanRequest, body);
    await selectPlan(this.billing, {
      actorUserId: principal.userId,
      retailerId: id,
      ...input,
      guard: this.#guard(principal, id),
    });
  }

  @Post('subscription/quotes')
  quote(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Body() body: unknown,
  ) {
    const id = requireUuid(retailerId);
    const input = parseBody(quoteRequest, body);
    return createQuote(this.billing, {
      actorUserId: principal.userId,
      retailerId: id,
      ...input,
      guard: this.#guard(principal, id),
    });
  }

  /** Commit a quote and start paying it. Replays with the same Idempotency-Key return the same result. */
  @Post('subscription/changes')
  async change(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Body() body: unknown,
    @Req() request: HttpRequest,
  ) {
    const id = requireUuid(retailerId);
    const input = parseBody(commitChangeRequest, body);
    const result = await withIdempotency(
      this.billing.db,
      {
        actorUserId: principal.userId,
        command: 'subscription.change',
        key: idempotencyKey(request),
        body: { id, ...input },
        now: this.billing.clock.now(),
      },
      async () => {
        const guard = this.#guard(principal, id);
        const { invoiceId } = await commitQuote(this.billing, {
          actorUserId: principal.userId,
          retailerId: id,
          quoteId: input.quoteId,
          guard,
        });
        const payment = await payInvoice(this.billing, {
          actorUserId: principal.userId,
          retailerId: id,
          invoiceId,
          guard,
        });
        return { status: 201, body: { invoiceId, ...payment } };
      },
    );
    return result.body;
  }

  /** Pay an open invoice (also "Pay now"). Refused while another payment for it awaits confirmation. */
  @Post('invoices/:invoiceId/pay')
  async pay(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('invoiceId') invoiceId: string,
    @Req() request: HttpRequest,
  ) {
    const id = requireUuid(retailerId);
    const invoice = requireUuid(invoiceId);
    const result = await withIdempotency(
      this.billing.db,
      {
        actorUserId: principal.userId,
        command: 'invoice.pay',
        key: idempotencyKey(request),
        body: { id, invoice },
        now: this.billing.clock.now(),
      },
      async () => ({
        status: 201,
        body: await payInvoice(this.billing, {
          actorUserId: principal.userId,
          retailerId: id,
          invoiceId: invoice,
          guard: this.#guard(principal, id),
        }),
      }),
    );
    return result.body;
  }

  /** The browser came back from hosted checkout: ask the provider; never trust the redirect. */
  @Post('invoices/:invoiceId/checkout-return')
  @HttpCode(HttpStatus.OK)
  async returned(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('invoiceId') invoiceId: string,
  ) {
    const retailer = await this.authz.requireRetailer(
      principal,
      requireUuid(retailerId),
      'retailer.overview.read',
    );
    return checkoutReturned(this.billing, { retailerId: retailer.id, invoiceId: requireUuid(invoiceId) });
  }

  @Post('subscription/downgrade')
  @HttpCode(HttpStatus.NO_CONTENT)
  async downgrade(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Body() body: unknown,
  ) {
    const id = requireUuid(retailerId);
    const input = parseBody(downgradeRequest, body);
    await scheduleDowngrade(this.billing, {
      actorUserId: principal.userId,
      retailerId: id,
      plan: input.plan,
      guard: this.#guard(principal, id),
    });
  }

  @Post('subscription/keep-plan')
  @HttpCode(HttpStatus.NO_CONTENT)
  async keepPlan(@CurrentPrincipal() principal: Principal, @Param('retailerId') retailerId: string) {
    const id = requireUuid(retailerId);
    await keepPlan(this.billing, {
      actorUserId: principal.userId,
      retailerId: id,
      guard: this.#guard(principal, id),
    });
  }

  @Post('subscription/cancel')
  @HttpCode(HttpStatus.NO_CONTENT)
  async cancel(@CurrentPrincipal() principal: Principal, @Param('retailerId') retailerId: string) {
    const id = requireUuid(retailerId);
    await cancelSubscription(this.billing, {
      actorUserId: principal.userId,
      retailerId: id,
      guard: this.#guard(principal, id),
    });
  }

  @Post('subscription/keep')
  @HttpCode(HttpStatus.NO_CONTENT)
  async keep(@CurrentPrincipal() principal: Principal, @Param('retailerId') retailerId: string) {
    const id = requireUuid(retailerId);
    await keepSubscription(this.billing, {
      actorUserId: principal.userId,
      retailerId: id,
      guard: this.#guard(principal, id),
    });
  }

  @Post('subscription/renewal-mode')
  @HttpCode(HttpStatus.NO_CONTENT)
  async renewal(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Body() body: unknown,
  ) {
    const id = requireUuid(retailerId);
    const input = parseBody(renewalModeRequest, body);
    await setRenewalMode(this.billing, {
      actorUserId: principal.userId,
      retailerId: id,
      mode: input.mode,
      guard: this.#guard(principal, id),
    });
  }

  @Post('subscription/slots/:slotId/:action')
  @HttpCode(HttpStatus.NO_CONTENT)
  async slot(
    @CurrentPrincipal() principal: Principal,
    @Param('retailerId') retailerId: string,
    @Param('slotId') slotId: string,
    @Param('action') action: string,
  ) {
    if (action !== 'remove' && action !== 'keep') throw new NotFoundException();
    const id = requireUuid(retailerId);
    await scheduleSlotRemoval(this.billing, {
      actorUserId: principal.userId,
      retailerId: id,
      slotId: requireUuid(slotId),
      keep: action === 'keep',
      guard: this.#guard(principal, id),
    });
  }
}

/**
 * Provider callbacks (docs/product/billing.md, payment callbacks): verified over the raw body,
 * stored once and acknowledged. The worker processes them; nothing is applied here.
 */
@Controller('v1/webhooks')
@Public()
export class WebhookController {
  constructor(@Inject(BILLING) private readonly billing: BillingDeps) {}

  @Post(':provider')
  @HttpCode(HttpStatus.OK)
  async receive(@Param('provider') provider: string, @Req() request: RawRequest) {
    if (provider !== this.billing.gateway.provider || this.billing.gateway.mode === 'disabled')
      throw new NotFoundException();
    const headers = Object.fromEntries(
      Object.entries(request.headers).map(([name, value]) => [
        name.toLowerCase(),
        Array.isArray(value) ? value[0] : value,
      ]),
    );
    const result = await receiveWebhook(this.billing, request.rawBody ?? Buffer.alloc(0), headers);
    if (!result.accepted) throw invalidRequest('Invalid signature');
    return { received: true, duplicate: result.duplicate };
  }
}

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
  );

/**
 * The local synthetic gateway's hosted page (fake mode only; 404 otherwise). A developer or a
 * browser test plays the customer: Pay or Decline. The "provider" then sends its signed callback,
 * which goes through the same verification as a real one.
 */
@Controller('v1/fake-gateway')
@Public()
export class FakeCheckoutController {
  constructor(@Inject(BILLING) private readonly billing: BillingDeps) {}

  #fake(): FakePaymentGateway {
    if (!(this.billing.gateway instanceof FakePaymentGateway)) throw new NotFoundException();
    return this.billing.gateway;
  }

  @Get('checkout/:reference')
  page(@Param('reference') reference: string, @Res() response: HtmlResponse): void {
    const charge = this.#fake().charge(reference);
    if (!charge) throw new NotFoundException();
    const amount = (charge.amountMinor / 100).toFixed(2);
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
    );
    response.status(200)
      .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Synthetic checkout</title><style>body{font-family:system-ui;max-width:28rem;margin:3rem auto;padding:0 1rem;color:#251F24;background:#F7F5F7}
.card{background:#fff;border:1px solid #DFD8DE;border-radius:12px;padding:1.5rem}button{font:inherit;min-height:44px;border-radius:8px;padding:0 1rem;margin-inline-end:.5rem;cursor:pointer}
.pay{background:#492341;color:#fff;border:0}.decline{background:#fff;color:#492341;border:1px solid #492341}.note{color:#625761;font-size:.875rem}</style></head>
<body><main class="card"><h1>Synthetic checkout</h1><p class="note">Local fake gateway. No card, no money, no real provider.</p>
<p>Invoice <strong>${escapeHtml(charge.invoiceReference)}</strong>: <strong>${escapeHtml(charge.currency)} ${amount}</strong></p>
<p>Status: <span id="status">${escapeHtml(charge.status)}</span></p>
<button class="pay" id="pay">Pay (synthetic)</button><button class="decline" id="decline">Decline</button></main>
<script>for (const outcome of ['pay','decline']) document.getElementById(outcome).addEventListener('click', async () => {
const r = await fetch(location.pathname + '/complete', {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({outcome})});
const b = await r.json(); document.getElementById('status').textContent = b.status || 'error'; if (b.returnUrl) location.href = b.returnUrl; });</script></body></html>`);
  }

  @Post('checkout/:reference/complete')
  @HttpCode(HttpStatus.OK)
  async complete(@Param('reference') reference: string, @Body() body: unknown) {
    const fake = this.#fake();
    const input = parseBody(fakeCheckoutRequest, body);
    const charge = fake.completeCheckout(reference, input.outcome);
    if (!charge) throw new NotFoundException();
    if (charge.status === 'captured' || charge.status === 'declined') {
      const event = fake.signedEvent(
        reference,
        charge.status === 'captured' ? 'payment.succeeded' : 'payment.failed',
      );
      await receiveWebhook(this.billing, Buffer.from(event.body), event.headers);
    }
    return { status: charge.status, returnUrl: charge.returnUrl ?? null };
  }
}
