import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BadRequestException,
  ConflictException,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RegisterSchema } from '@spendwise/shared';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../src/common/pipes/zod-validation.pipe';
import type { DatabaseService } from '../src/database/database.service';
import { AuthService } from '../src/modules/auth/auth.service';
import {
  hashPassword,
  sha256Hex,
  signJwt,
  verifyJwt,
  verifyPassword,
} from '../src/modules/auth/crypto.util';

function createConfigMock(): ConfigService {
  const values: Record<string, string> = {
    JWT_SECRET: 'test-access-secret-key-32-chars-min',
    JWT_REFRESH_SECRET: 'test-refresh-secret-key-32-chars-min',
    JWT_EXPIRES_IN: '15m',
    JWT_REFRESH_EXPIRES_IN: '7d',
  };
  return {
    get: <T = string>(key: string) => values[key] as T,
  } as unknown as ConfigService;
}

test('hashPassword and verifyPassword use salted scrypt and reject wrong password', async () => {
  const hashA = await hashPassword('StrongPass123');
  const hashB = await hashPassword('StrongPass123');
  assert.notEqual(hashA, hashB);
  assert.equal(await verifyPassword('StrongPass123', hashA), true);
  assert.equal(await verifyPassword('WrongPass123', hashA), false);
});

test('signJwt and verifyJwt reject tampered or expired tokens', () => {
  const secret = 'test-secret-123';
  const token = signJwt({ sub: 'user-1', email: 'a@b.com', type: 'access' }, secret, 60);
  const verified = verifyJwt(token, secret);
  assert.equal(verified?.sub, 'user-1');

  const parts = token.split('.');
  const tampered = `${parts[0]}.${parts[1]}x.${parts[2]}`;
  assert.equal(verifyJwt(tampered, secret), null);

  const expired = signJwt({ sub: 'user-1', email: 'a@b.com', type: 'access' }, secret, -5);
  assert.equal(verifyJwt(expired, secret), null);
});

test('ZodValidationPipe rejects weak registration password', () => {
  const pipe = new ZodValidationPipe(RegisterSchema);
  assert.throws(
    () =>
      pipe.transform(
        { email: 'a@b.com', displayName: 'Alex', password: 'weak' },
        { type: 'body' },
      ),
    BadRequestException,
  );
});

test('AuthService.register rejects duplicate email with ConflictException', async () => {
  const dbMock = {
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [{ id: 'existing-user-id' }],
          }),
        }),
      }),
    },
  } as unknown as DatabaseService;

  const service = new AuthService(dbMock, createConfigMock());
  await assert.rejects(
    () =>
      service.register({
        email: 'taken@example.com',
        displayName: 'Alex',
        password: 'StrongPass123',
        defaultCurrency: 'INR',
      }),
    ConflictException,
  );
});

test('AuthService.login rejects invalid password with UnauthorizedException', async () => {
  const storedHash = await hashPassword('CorrectPass123');
  const dbMock = {
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: 'user-1',
                email: 'alex@example.com',
                displayName: 'Alex',
                passwordHash: storedHash,
                defaultCurrency: 'INR',
                createdAt: new Date(),
                updatedAt: new Date(),
              },
            ],
          }),
        }),
      }),
    },
  } as unknown as DatabaseService;

  const service = new AuthService(dbMock, createConfigMock());
  await assert.rejects(
    () => service.login({ email: 'alex@example.com', password: 'WrongPassword1' }),
    UnauthorizedException,
  );
});

test('AuthService.refresh revokes all sessions on revoked token replay', async () => {
  const config = createConfigMock();
  const refreshSecret = config.get<string>('JWT_REFRESH_SECRET')!;
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const replayedToken = signJwt(
    { sub: userId, email: 'alex@example.com', type: 'refresh', sid: sessionId, jti: 'j1' },
    refreshSecret,
    3600,
  );

  let revokeAllCalled = false;

  const txMock = {
    select: () => ({
      from: () => ({
        where: () => ({
          for: () => ({
            limit: async () => [
              {
                id: sessionId,
                userId,
                tokenHash: sha256Hex(replayedToken),
                revokedAt: new Date(Date.now() - 10_000),
                expiresAt: new Date(Date.now() + 60_000),
              },
            ],
          }),
        }),
      }),
    }),
    update: () => ({
      set: () => ({
        where: async () => {
          revokeAllCalled = true;
        },
      }),
    }),
  };

  const dbMock = {
    db: {
      transaction: async <T>(cb: (tx: typeof txMock) => Promise<T>) => cb(txMock),
    },
  } as unknown as DatabaseService;

  const service = new AuthService(dbMock, config);
  await assert.rejects(() => service.refresh(replayedToken), UnauthorizedException);
  assert.equal(revokeAllCalled, true);
});

test('JwtAuthGuard enforces Bearer token and populates request.user', () => {
  const config = createConfigMock();
  const service = new AuthService({} as DatabaseService, config);
  const guard = new JwtAuthGuard(service);

  const missingHeaderCtx = {
    switchToHttp: () => ({
      getRequest: () => ({ header: () => undefined }),
    }),
  } as unknown as ExecutionContext;
  assert.throws(() => guard.canActivate(missingHeaderCtx), UnauthorizedException);

  const validToken = signJwt(
    { sub: 'user-42', email: 'user42@example.com', type: 'access' },
    config.get<string>('JWT_SECRET')!,
    300,
  );
  const requestObj: { header: (n: string) => string; user?: { id: string; email: string } } = {
    header: () => `Bearer ${validToken}`,
  };
  const validCtx = {
    switchToHttp: () => ({
      getRequest: () => requestObj,
    }),
  } as unknown as ExecutionContext;

  assert.equal(guard.canActivate(validCtx), true);
  assert.deepEqual(requestObj.user, { id: 'user-42', email: 'user42@example.com' });
});
