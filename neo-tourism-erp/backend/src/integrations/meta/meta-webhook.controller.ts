import {
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { getRequestMetadata } from '../../common/request-metadata';
import { MetaWebhookService } from './meta-webhook.service';

@Controller('integrations/meta/webhook')
export class MetaWebhookController {
  constructor(private readonly webhooks: MetaWebhookService) {}

  @Get()
  @Header('Content-Type', 'text/plain')
  verify(
    @Query('hub.mode') mode: string | undefined,
    @Query('hub.verify_token') token: string | undefined,
    @Query('hub.challenge') challenge: string | undefined,
  ) {
    return this.webhooks.verifyChallenge(mode, token, challenge);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  receive(
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Req() request: RawBodyRequest<Request>,
  ) {
    return this.webhooks.receive(
      signature,
      request.rawBody,
      getRequestMetadata(request),
    );
  }
}
