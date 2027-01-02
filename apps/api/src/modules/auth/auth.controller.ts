import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  type AuthSessionResponse,
  type LoginDto,
  LoginSchema,
  type LogoutDto,
  LogoutSchema,
  type RefreshTokenDto,
  RefreshTokenSchema,
  type RegisterDto,
  RegisterSchema,
  REGISTRATION_INVITE_HEADER,
  type UserProfileDto,
} from '@spendwise/shared';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthRateLimitGuard } from '../../common/guards/auth-rate-limit.guard';
import { type AuthenticatedUser, JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AuthService } from './auth.service';
import { sha256Hex, timingSafeHexEqual } from './crypto.util';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @UseGuards(AuthRateLimitGuard)
  @ApiHeader({
    name: REGISTRATION_INVITE_HEADER,
    required: false,
    description: 'Required in pilot mode',
  })
  @ApiForbiddenResponse({ description: 'A valid invitation code is required' })
  @ApiOperation({ summary: 'Register a new user account' })
  async register(
    @Body(new ZodValidationPipe(RegisterSchema)) dto: RegisterDto,
    @Headers('user-agent') userAgent?: string,
    @Headers(REGISTRATION_INVITE_HEADER) invite?: string,
  ): Promise<AuthSessionResponse> {
    if (process.env.SPENDWISE_PILOT === 'true') {
      const expected = process.env.REGISTRATION_INVITE;
      if (!expected || !invite || !timingSafeHexEqual(sha256Hex(expected), sha256Hex(invite))) {
        throw new ForbiddenException('A valid invitation code is required');
      }
    }
    return this.authService.register(dto, userAgent);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthRateLimitGuard)
  @ApiOperation({ summary: 'Authenticate with email and password' })
  async login(
    @Body(new ZodValidationPipe(LoginSchema)) dto: LoginDto,
    @Headers('user-agent') userAgent?: string,
  ): Promise<AuthSessionResponse> {
    return this.authService.login(dto, userAgent);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthRateLimitGuard)
  @ApiOperation({ summary: 'Rotate refresh token and issue a fresh session' })
  async refresh(
    @Body(new ZodValidationPipe(RefreshTokenSchema)) dto: RefreshTokenDto,
    @Headers('user-agent') userAgent?: string,
  ): Promise<AuthSessionResponse> {
    return this.authService.refresh(dto.refreshToken, userAgent);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Revoke current or all refresh sessions' })
  async logout(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(LogoutSchema)) dto: LogoutDto,
  ): Promise<{ revoked: boolean }> {
    return this.authService.logout(user.id, dto.refreshToken);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Return authenticated user profile' })
  async me(@CurrentUser() user: AuthenticatedUser): Promise<UserProfileDto> {
    return this.authService.getProfile(user.id);
  }
}
