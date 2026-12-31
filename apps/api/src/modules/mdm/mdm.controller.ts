import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  DirectorySchema,
  MerchantSchema,
  MergeMerchantSchema,
  MergePreviewSchema,
  ReviewAliasSchema,
  UpdateMerchantSchema,
  ResolveMerchantSchema,
  AliasSchema,
  type MergeMerchantDto,
  type ReviewAliasDto,
  type UpdateMerchantDto,
  type ResolveMerchantDto,
} from '@spendwise/shared';
import { z, type ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JwtAuthGuard, type AuthenticatedUser } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { MdmService } from './mdm.service';
const schema = (model: ZodTypeAny) =>
  zodToJsonSchema(model as unknown as Parameters<typeof zodToJsonSchema>[0], {
    target: 'openApi3',
    $refStrategy: 'none',
  }) as Record<string, unknown>;
const response = (model: ZodTypeAny) =>
  ApiResponse({
    status: 200,
    schema: schema(
      z.object({ data: model, meta: z.object({ requestId: z.string(), timestamp: z.string() }) }),
    ),
  });

@Controller('mdm/merchants')
@ApiTags('merchants')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
export class MdmController {
  constructor(private readonly service: MdmService) {}
  @Get()
  @response(DirectorySchema)
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.service.directory(user.id);
  }
  @Post('scan')
  @HttpCode(200)
  @response(z.object({ indexed: z.number() }))
  scan(@CurrentUser() user: AuthenticatedUser) {
    return this.service.scan(user.id);
  }
  @Post('resolve')
  @HttpCode(200)
  @ApiBody({ schema: schema(ResolveMerchantSchema) })
  @response(AliasSchema)
  resolve(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(ResolveMerchantSchema)) body: ResolveMerchantDto,
  ) {
    return this.service.resolveOrSuggest(user.id, body.descriptor);
  }
  @Patch('aliases/:id')
  @ApiBody({ schema: schema(ReviewAliasSchema) })
  @response(AliasSchema)
  review(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ReviewAliasSchema)) body: ReviewAliasDto,
  ) {
    return this.service.review(user.id, id.toLowerCase(), body);
  }
  @Patch(':id')
  @ApiBody({ schema: schema(UpdateMerchantSchema) })
  @response(MerchantSchema)
  edit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(UpdateMerchantSchema)) body: UpdateMerchantDto,
  ) {
    return this.service.update(user.id, id.toLowerCase(), body);
  }
  @Post('merge/preview')
  @HttpCode(200)
  @ApiBody({ schema: schema(MergeMerchantSchema) })
  @response(MergePreviewSchema)
  preview(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(MergeMerchantSchema)) body: MergeMerchantDto,
  ) {
    return this.service.merge(user.id, body, true);
  }
  @Post('merge')
  @HttpCode(200)
  @ApiBody({ schema: schema(MergeMerchantSchema) })
  @response(MergePreviewSchema)
  merge(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(MergeMerchantSchema)) body: MergeMerchantDto,
  ) {
    return this.service.merge(user.id, body);
  }
}
