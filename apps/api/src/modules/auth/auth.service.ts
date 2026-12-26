import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthSessionResponse, LoginDto, RegisterDto, UserProfileDto } from '@spendwise/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../database/database.service';
import { refreshSessions, users } from '../../database/schema';
import { CategoriesService } from '../categories/categories.service';
import {
  hashPassword,
  parseDurationSeconds,
  sha256Hex,
  signJwt,
  timingSafeHexEqual,
  verifyJwt,
  verifyPassword,
} from './crypto.util';

@Injectable()
export class AuthService {
  private readonly accessSecret: string;
  private readonly refreshSecret: string;
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlSeconds: number;

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly configService: ConfigService,
    @Optional() private readonly categoriesService?: CategoriesService,
  ) {
    this.accessSecret =
      this.configService.get<string>('JWT_SECRET') ?? 'dev_insecure_access_secret_change_me';
    this.refreshSecret =
      this.configService.get<string>('JWT_REFRESH_SECRET') ??
      'dev_insecure_refresh_secret_change_me';
    this.accessTtlSeconds = parseDurationSeconds(
      this.configService.get<string>('JWT_EXPIRES_IN'),
      900,
    );
    this.refreshTtlSeconds = parseDurationSeconds(
      this.configService.get<string>('JWT_REFRESH_EXPIRES_IN'),
      604800,
    );
  }

  async register(dto: RegisterDto, userAgent?: string): Promise<AuthSessionResponse> {
    const existing = await this.databaseService.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, dto.email))
      .limit(1);

    if (existing.length > 0) {
      throw new ConflictException('An account with this email already exists');
    }

    const passwordHash = await hashPassword(dto.password);

    const [createdUser] = await this.databaseService.db
      .insert(users)
      .values({
        email: dto.email,
        displayName: dto.displayName,
        passwordHash,
        defaultCurrency: dto.defaultCurrency,
      })
      .returning();

    if (!createdUser) {
      throw new Error('Failed to create user record');
    }

    if (this.categoriesService) {
      await this.categoriesService.seedDefaultsForUser(createdUser.id);
    }

    return this.issueSession(createdUser, userAgent);
  }

  async login(dto: LoginDto, userAgent?: string): Promise<AuthSessionResponse> {
    const [user] = await this.databaseService.db
      .select()
      .from(users)
      .where(eq(users.email, dto.email))
      .limit(1);

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const valid = await verifyPassword(dto.password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    return this.issueSession(user, userAgent);
  }

  async refresh(refreshToken: string, userAgent?: string): Promise<AuthSessionResponse> {
    const payload = verifyJwt(refreshToken, this.refreshSecret);
    if (!payload || payload.type !== 'refresh' || !payload.sid) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const tokenHash = sha256Hex(refreshToken);

    // Return rejection outcomes from the transaction so PostgreSQL COMMITS any session
    // revocations before we throw UnauthorizedException to the caller.
    type RefreshOutcome =
      { ok: true; response: AuthSessionResponse } | { ok: false; message: string };

    const outcome = await this.databaseService.db.transaction(
      async (tx): Promise<RefreshOutcome> => {
        const [session] = await tx
          .select()
          .from(refreshSessions)
          .where(eq(refreshSessions.id, payload.sid as string))
          .for('update')
          .limit(1);

        if (!session || session.userId !== payload.sub) {
          return { ok: false, message: 'Invalid refresh session' };
        }

        if (session.revokedAt !== null || !timingSafeHexEqual(tokenHash, session.tokenHash)) {
          // Reuse or mismatch detected: revoke all active sessions for this user and commit.
          await tx
            .update(refreshSessions)
            .set({ revokedAt: new Date() })
            .where(
              and(eq(refreshSessions.userId, session.userId), isNull(refreshSessions.revokedAt)),
            );
          return { ok: false, message: 'Refresh token has been revoked' };
        }

        if (session.expiresAt.getTime() <= Date.now()) {
          await tx
            .update(refreshSessions)
            .set({ revokedAt: new Date() })
            .where(eq(refreshSessions.id, session.id));
          return { ok: false, message: 'Refresh token has expired' };
        }

        const [user] = await tx.select().from(users).where(eq(users.id, session.userId)).limit(1);

        if (!user) {
          return { ok: false, message: 'Account not found' };
        }

        await tx
          .update(refreshSessions)
          .set({ revokedAt: new Date() })
          .where(eq(refreshSessions.id, session.id));

        const newSessionId = randomUUID();
        const newRefreshToken = signJwt(
          {
            sub: user.id,
            email: user.email,
            type: 'refresh',
            sid: newSessionId,
            jti: randomUUID(),
          },
          this.refreshSecret,
          this.refreshTtlSeconds,
        );

        await tx.insert(refreshSessions).values({
          id: newSessionId,
          userId: user.id,
          tokenHash: sha256Hex(newRefreshToken),
          userAgent: userAgent ?? null,
          expiresAt: new Date(Date.now() + this.refreshTtlSeconds * 1000),
        });

        const accessToken = signJwt(
          { sub: user.id, email: user.email, type: 'access' },
          this.accessSecret,
          this.accessTtlSeconds,
        );

        return {
          ok: true,
          response: {
            user: this.toProfile(user),
            tokens: {
              accessToken,
              refreshToken: newRefreshToken,
              expiresInSeconds: this.accessTtlSeconds,
            },
          },
        };
      },
    );

    if (!outcome.ok) {
      throw new UnauthorizedException(outcome.message);
    }

    return outcome.response;
  }

  async logout(userId: string, refreshToken?: string): Promise<{ revoked: boolean }> {
    if (refreshToken) {
      const payload = verifyJwt(refreshToken, this.refreshSecret);
      if (payload?.sid && payload.sub === userId) {
        await this.databaseService.db
          .update(refreshSessions)
          .set({ revokedAt: new Date() })
          .where(
            and(
              eq(refreshSessions.id, payload.sid),
              eq(refreshSessions.userId, userId),
              isNull(refreshSessions.revokedAt),
            ),
          );
        return { revoked: true };
      }
    }

    await this.databaseService.db
      .update(refreshSessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshSessions.userId, userId), isNull(refreshSessions.revokedAt)));
    return { revoked: true };
  }

  async getProfile(userId: string): Promise<UserProfileDto> {
    const [user] = await this.databaseService.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    return this.toProfile(user);
  }

  verifyAccessToken(token: string): { id: string; email: string } | null {
    const payload = verifyJwt(token, this.accessSecret);
    if (!payload || payload.type !== 'access') {
      return null;
    }
    return { id: payload.sub, email: payload.email };
  }

  private async issueSession(
    user: typeof users.$inferSelect,
    userAgent?: string,
  ): Promise<AuthSessionResponse> {
    const sessionId = randomUUID();
    const refreshToken = signJwt(
      {
        sub: user.id,
        email: user.email,
        type: 'refresh',
        sid: sessionId,
        jti: randomUUID(),
      },
      this.refreshSecret,
      this.refreshTtlSeconds,
    );

    await this.databaseService.db.insert(refreshSessions).values({
      id: sessionId,
      userId: user.id,
      tokenHash: sha256Hex(refreshToken),
      userAgent: userAgent ?? null,
      expiresAt: new Date(Date.now() + this.refreshTtlSeconds * 1000),
    });

    const accessToken = signJwt(
      { sub: user.id, email: user.email, type: 'access' },
      this.accessSecret,
      this.accessTtlSeconds,
    );

    return {
      user: this.toProfile(user),
      tokens: {
        accessToken,
        refreshToken,
        expiresInSeconds: this.accessTtlSeconds,
      },
    };
  }

  private toProfile(user: typeof users.$inferSelect): UserProfileDto {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      defaultCurrency: user.defaultCurrency.trim(),
      createdAt: user.createdAt.toISOString(),
    };
  }
}
