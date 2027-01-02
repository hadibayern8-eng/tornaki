import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { validIdempotencyKey } from '@tornaki/billing';
import {
  caseResolutionRequest,
  collectionTokenRequest,
  complaintDecisionRequest,
  complaintMessageRequest,
  complaintRequest,
  correctionRequest,
  deletionRequestBody,
  handoverAnswerRequest,
  handoverReportRequest,
  historyQuery,
  listPageQuery,
  noticesSeenRequest,
  purchaseKind,
  purchaseLookupQuery,
  returnCorrectionRequest,
  returnRequest,
  rewardCasesQuery,
  rewardCodeRequest,
  shopComplaintsQuery,
  supportNoteRequest,
  supportQueueQuery,
  walletQuery,
} from '@tornaki/contracts';
import { CurrentPrincipal } from '../auth/guard.js';
import type { Principal } from '../auth/session.service.js';
import type { ComplaintsService } from '../complaints/complaints.service.js';
import { invalidRequest, requireUuid } from '../errors.js';
import { header, parseBody, type HttpRequest } from '../http.js';
import type { DeletionService } from '../privacy/deletion.service.js';
import type { ReturnsService } from '../returns/returns.service.js';
import {
  COLLECTION_SERVICE,
  COMPLAINTS_SERVICE,
  DELETION_SERVICE,
  RETURNS_SERVICE,
  REWARD_CASES_SERVICE,
  WALLET_SERVICE,
} from '../tokens.js';
import type { WalletService } from '../wallet/wallet.service.js';
import type { RewardCasesService } from './cases.service.js';
import type { CollectionService } from './collection.service.js';

function operationKey(request: HttpRequest): string {
  const key = header(request, 'idempotency-key');
  if (!validIdempotencyKey(key))
    throw invalidRequest('Send an Idempotency-Key header (8 to 128 letters, digits, - or _)');
  return key;
}

const kindOf = (value: string) => parseBody(purchaseKind, value);

/**
 * Phase 05 API (docs/architecture/data-api.md, Phase 05 API; docs/decisions/0021). Every route needs a
 * session; every mutating route an Idempotency-Key, but for the mark of the notices seen. Collection tokens travel only in request bodies.
 * Retailer routes are scoped by the shop in the path and the actor's assignments; customer routes by
 * the signed-in user; support routes by platform roles with MFA.
 */
@Controller('v1')
export class RewardsController {
  constructor(
    @Inject(RETURNS_SERVICE) private readonly returns: ReturnsService,
    @Inject(COLLECTION_SERVICE) private readonly collection: CollectionService,
    @Inject(REWARD_CASES_SERVICE) private readonly cases: RewardCasesService,
    @Inject(COMPLAINTS_SERVICE) private readonly complaints: ComplaintsService,
    @Inject(WALLET_SERVICE) private readonly wallet: WalletService,
    @Inject(DELETION_SERVICE) private readonly deletion: DeletionService,
  ) {}

  // ---- Manager: purchases, returns, corrections, history --------------------------------------

  @Get('shops/:shopId/purchases')
  lookup(@CurrentPrincipal() principal: Principal, @Param('shopId') shopId: string, @Query() query: unknown) {
    return this.returns.lookup(principal, requireUuid(shopId), parseBody(purchaseLookupQuery, query));
  }

  @Get('shops/:shopId/purchases/:kind/:purchaseId')
  purchase(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('kind') kind: string,
    @Param('purchaseId') purchaseId: string,
  ) {
    return this.returns.detail(principal, requireUuid(shopId), kindOf(kind), requireUuid(purchaseId));
  }

  @Post('shops/:shopId/purchases/:kind/:purchaseId/returns')
  @HttpCode(HttpStatus.OK)
  recordReturn(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('kind') kind: string,
    @Param('purchaseId') purchaseId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.returns.recordReturn(
      principal,
      requireUuid(shopId),
      kindOf(kind),
      requireUuid(purchaseId),
      operationKey(request),
      parseBody(returnRequest, body),
    );
  }

  @Post('shops/:shopId/purchases/:kind/:purchaseId/corrections')
  @HttpCode(HttpStatus.OK)
  recordCorrection(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('kind') kind: string,
    @Param('purchaseId') purchaseId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.returns.recordCorrection(
      principal,
      requireUuid(shopId),
      kindOf(kind),
      requireUuid(purchaseId),
      operationKey(request),
      parseBody(correctionRequest, body),
    );
  }

  @Post('shops/:shopId/purchases/:kind/:purchaseId/returns/:changeId/corrections')
  @HttpCode(HttpStatus.OK)
  correctReturn(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('kind') kind: string,
    @Param('purchaseId') purchaseId: string,
    @Param('changeId') changeId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.returns.correctReturn(
      principal,
      requireUuid(shopId),
      kindOf(kind),
      requireUuid(purchaseId),
      requireUuid(changeId),
      operationKey(request),
      parseBody(returnCorrectionRequest, body),
    );
  }

  @Get('shops/:shopId/history')
  shopHistory(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Query() query: unknown,
  ) {
    return this.wallet.shopHistory(principal, requireUuid(shopId), parseBody(historyQuery, query));
  }

  // ---- Manager: review cases and complaints ------------------------------------------------------

  @Get('shops/:shopId/reward-cases')
  rewardCases(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Query() query: unknown,
  ) {
    const { status, ...page } = parseBody(rewardCasesQuery, query);
    return this.cases.list(principal, requireUuid(shopId), status, page);
  }

  @Post('shops/:shopId/reward-cases/:caseId/resolution')
  @HttpCode(HttpStatus.OK)
  resolveCase(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('caseId') caseId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.cases.resolve(
      principal,
      requireUuid(shopId),
      requireUuid(caseId),
      operationKey(request),
      parseBody(caseResolutionRequest, body),
    );
  }

  @Get('shops/:shopId/complaints')
  shopComplaints(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Query() query: unknown,
  ) {
    const { view, ...page } = parseBody(shopComplaintsQuery, query);
    return this.complaints.listForShop(principal, requireUuid(shopId), view, page);
  }

  @Get('shops/:shopId/complaints/:complaintId')
  shopComplaint(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('complaintId') complaintId: string,
  ) {
    return this.complaints.forShop(principal, requireUuid(shopId), requireUuid(complaintId));
  }

  @Post('shops/:shopId/complaints/:complaintId/responses')
  @HttpCode(HttpStatus.OK)
  respond(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('complaintId') complaintId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.complaints.respond(
      principal,
      requireUuid(shopId),
      requireUuid(complaintId),
      operationKey(request),
      parseBody(complaintMessageRequest, body),
    );
  }

  @Post('shops/:shopId/complaints/:complaintId/decision')
  @HttpCode(HttpStatus.OK)
  decide(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Param('complaintId') complaintId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.complaints.decideAsManager(
      principal,
      requireUuid(shopId),
      requireUuid(complaintId),
      operationKey(request),
      parseBody(complaintDecisionRequest, body),
    );
  }

  // ---- Cashier: collection -------------------------------------------------------------------

  @Post('shops/:shopId/reward-collections')
  @HttpCode(HttpStatus.OK)
  verify(
    @CurrentPrincipal() principal: Principal,
    @Param('shopId') shopId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.collection.verify(
      principal,
      requireUuid(shopId),
      operationKey(request),
      parseBody(rewardCodeRequest, body),
    );
  }

  @Get('reward-collections/:attemptId')
  attempt(@CurrentPrincipal() principal: Principal, @Param('attemptId') attemptId: string) {
    return this.collection.status(principal, requireUuid(attemptId));
  }

  @Post('reward-collections/:attemptId/qr')
  @HttpCode(HttpStatus.OK)
  issueQr(
    @CurrentPrincipal() principal: Principal,
    @Param('attemptId') attemptId: string,
    @Req() request: HttpRequest,
  ) {
    return this.collection.issueQr(principal, requireUuid(attemptId), operationKey(request));
  }

  @Post('reward-collections/:attemptId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentPrincipal() principal: Principal,
    @Param('attemptId') attemptId: string,
    @Req() request: HttpRequest,
  ) {
    return this.collection.cancel(principal, requireUuid(attemptId), operationKey(request));
  }

  @Post('reward-collections/:attemptId/handover-report')
  @HttpCode(HttpStatus.OK)
  reportHandover(
    @CurrentPrincipal() principal: Principal,
    @Param('attemptId') attemptId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.collection.reportHandover(
      principal,
      requireUuid(attemptId),
      operationKey(request),
      parseBody(handoverReportRequest, body ?? {}),
    );
  }

  // ---- Customer: collection confirmation -----------------------------------------------------

  @Post('collections/preview')
  @HttpCode(HttpStatus.OK)
  previewCollection(@CurrentPrincipal() principal: Principal, @Body() body: unknown) {
    return this.collection.preview(principal, parseBody(collectionTokenRequest, body).token);
  }

  @Post('collections/confirm')
  @HttpCode(HttpStatus.OK)
  confirmCollection(
    @CurrentPrincipal() principal: Principal,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.collection.confirm(
      principal,
      operationKey(request),
      parseBody(collectionTokenRequest, body).token,
    );
  }

  // ---- Customer: wallet, rewards, history, notices, complaints, deletion ----------------------

  @Get('me/wallet')
  myWallet(@CurrentPrincipal() principal: Principal, @Query() query: unknown) {
    return this.wallet.wallet(principal, parseBody(walletQuery, query));
  }

  @Get('me/programs/:programId')
  myProgram(@CurrentPrincipal() principal: Principal, @Param('programId') programId: string) {
    return this.wallet.program(principal, requireUuid(programId));
  }

  @Get('me/programs/:programId/shops')
  myProgramShops(
    @CurrentPrincipal() principal: Principal,
    @Param('programId') programId: string,
    @Query() query: unknown,
  ) {
    return this.wallet.programShops(principal, requireUuid(programId), parseBody(listPageQuery, query));
  }

  @Get('me/rewards/:rewardId')
  myReward(@CurrentPrincipal() principal: Principal, @Param('rewardId') rewardId: string) {
    return this.wallet.reward(principal, requireUuid(rewardId));
  }

  @Post('me/rewards/:rewardId/code')
  @HttpCode(HttpStatus.OK)
  rewardCode(
    @CurrentPrincipal() principal: Principal,
    @Param('rewardId') rewardId: string,
    @Req() request: HttpRequest,
  ) {
    return this.collection.issueCode(principal, requireUuid(rewardId), operationKey(request));
  }

  @Post('me/rewards/:rewardId/handover')
  @HttpCode(HttpStatus.OK)
  answerHandover(
    @CurrentPrincipal() principal: Principal,
    @Param('rewardId') rewardId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.collection.answerHandover(
      principal,
      requireUuid(rewardId),
      operationKey(request),
      parseBody(handoverAnswerRequest, body),
    );
  }

  @Post('me/rewards/:rewardId/complaints')
  @HttpCode(HttpStatus.OK)
  fileComplaint(
    @CurrentPrincipal() principal: Principal,
    @Param('rewardId') rewardId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.complaints.file(
      principal,
      requireUuid(rewardId),
      operationKey(request),
      parseBody(complaintRequest, body),
    );
  }

  @Get('me/history')
  myHistory(@CurrentPrincipal() principal: Principal, @Query() query: unknown) {
    return this.wallet.history(principal, parseBody(historyQuery, query));
  }

  /** One purchase of the history: how it stands, what it counted, its changes and its original terms. */
  @Get('me/history/purchases/:kind/:purchaseId')
  myPurchase(
    @CurrentPrincipal() principal: Principal,
    @Param('kind') kind: string,
    @Param('purchaseId') purchaseId: string,
  ) {
    return this.wallet.purchaseRecord(principal, kindOf(kind), requireUuid(purchaseId));
  }

  @Get('me/notices')
  myNotices(@CurrentPrincipal() principal: Principal, @Query() query: unknown) {
    return this.wallet.notices(principal, parseBody(listPageQuery, query));
  }

  /** The notices on screen were shown (owner decision 87, C8-D07). Repeating it changes nothing: no key. */
  @Put('me/notices/seen')
  noticesSeen(@CurrentPrincipal() principal: Principal, @Body() body: unknown) {
    return this.wallet.noticesSeen(principal, parseBody(noticesSeenRequest, body).arrived);
  }

  @Get('me/complaints')
  myComplaints(@CurrentPrincipal() principal: Principal, @Query() query: unknown) {
    return this.complaints.mine(principal, parseBody(listPageQuery, query));
  }

  @Get('me/complaints/:complaintId')
  myComplaint(@CurrentPrincipal() principal: Principal, @Param('complaintId') complaintId: string) {
    return this.complaints.one(principal, requireUuid(complaintId));
  }

  @Post('me/complaints/:complaintId/escalation')
  @HttpCode(HttpStatus.OK)
  escalate(
    @CurrentPrincipal() principal: Principal,
    @Param('complaintId') complaintId: string,
    @Req() request: HttpRequest,
  ) {
    return this.complaints.escalate(principal, requireUuid(complaintId), operationKey(request));
  }

  @Get('me/deletion-request')
  deletionStatus(@CurrentPrincipal() principal: Principal) {
    return this.deletion.status(principal);
  }

  @Post('me/deletion-request')
  @HttpCode(HttpStatus.OK)
  requestDeletion(
    @CurrentPrincipal() principal: Principal,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.deletion.request(principal, operationKey(request), parseBody(deletionRequestBody, body));
  }

  // ---- Platform support (MFA) ----------------------------------------------------------------

  @Get('platform/support/complaints')
  supportQueue(@CurrentPrincipal() principal: Principal, @Query() query: unknown) {
    const { view, ...page } = parseBody(supportQueueQuery, query);
    return this.complaints.supportQueue(principal, view, page);
  }

  @Get('platform/support/complaints/:complaintId')
  supportCase(@CurrentPrincipal() principal: Principal, @Param('complaintId') complaintId: string) {
    return this.complaints.supportCase(principal, requireUuid(complaintId));
  }

  @Post('platform/support/complaints/:complaintId/notes')
  @HttpCode(HttpStatus.OK)
  supportNote(
    @CurrentPrincipal() principal: Principal,
    @Param('complaintId') complaintId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.complaints.supportNote(
      principal,
      requireUuid(complaintId),
      operationKey(request),
      parseBody(supportNoteRequest, body),
    );
  }

  @Post('platform/support/complaints/:complaintId/decision')
  @HttpCode(HttpStatus.OK)
  supportDecide(
    @CurrentPrincipal() principal: Principal,
    @Param('complaintId') complaintId: string,
    @Req() request: HttpRequest,
    @Body() body: unknown,
  ) {
    return this.complaints.supportDecide(
      principal,
      requireUuid(complaintId),
      operationKey(request),
      parseBody(complaintDecisionRequest, body),
    );
  }
}
