import assert from 'node:assert/strict';
import test from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import {
  authenticateOperator,
  signAuthToken,
  verifyAuthToken,
  type AuthCredentialsConfig,
} from '../services/authService.js';
import { createRequireRoleMiddleware } from './auth.js';

const TEST_AUTH_CONFIG: AuthCredentialsConfig = {
  authTokenSecret: 'test_hmac_secret_with_at_least_32_characters_998877',
  adminPasscode: 'AdminTest#2026!',
  staffPasscode: 'StaffTest#2026!',
  authTokenTtlSeconds: 3600,
};

function invokeAuthMiddleware(
  middleware: ReturnType<typeof createRequireRoleMiddleware>,
  authHeader?: string
) {
  let statusCode = 200;
  let body: unknown;
  let nextCalled = false;

  const req = {
    header(name: string) {
      if (name.toLowerCase() === 'authorization') return authHeader;
      return undefined;
    },
  } as unknown as Request;

  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;

  const next: NextFunction = () => {
    nextCalled = true;
  };

  middleware(req, res, next);
  return { statusCode, body, nextCalled, auth: req.auth };
}

test('authenticateOperator emite token HMAC válido y rechaza claves incorrectas', () => {
  const wrong = authenticateOperator(
    { role: 'ADMIN', passcode: 'clave-incorrecta' },
    TEST_AUTH_CONFIG
  );
  assert.equal(wrong, null);

  const staffSession = authenticateOperator(
    {
      role: 'STAFF',
      passcode: TEST_AUTH_CONFIG.staffPasscode,
      operatorName: 'Puerta 4',
    },
    TEST_AUTH_CONFIG
  );
  assert.ok(staffSession);
  assert.equal(staffSession.user.role, 'STAFF');
  assert.equal(staffSession.user.name, 'Puerta 4');

  const verified = verifyAuthToken(
    staffSession.token,
    TEST_AUTH_CONFIG.authTokenSecret
  );
  assert.equal(verified.valid, true);
  assert.equal(verified.payload?.role, 'STAFF');

  const tampered = `${staffSession.token.slice(0, -2)}xx`;
  const tamperedRes = verifyAuthToken(
    tampered,
    TEST_AUTH_CONFIG.authTokenSecret
  );
  assert.equal(tamperedRes.valid, false);
  assert.equal(tamperedRes.reason, 'INVALID_SIGNATURE');
});

test('verifyAuthToken detecta tokens expirados', () => {
  const expired = signAuthToken(
    { role: 'ADMIN', name: 'Admin Expirado', ttlSeconds: -5 },
    TEST_AUTH_CONFIG.authTokenSecret
  );
  const res = verifyAuthToken(expired.token, TEST_AUTH_CONFIG.authTokenSecret);
  assert.equal(res.valid, false);
  assert.equal(res.reason, 'TOKEN_EXPIRED');
});

test('requireRoleMiddleware aplica 401 sin token, 403 con rol insuficiente y permite roles autorizados', () => {
  const requireAdmin = createRequireRoleMiddleware(['ADMIN'], {
    secret: TEST_AUTH_CONFIG.authTokenSecret,
  });
  const requireStaffOrAdmin = createRequireRoleMiddleware(['STAFF', 'ADMIN'], {
    secret: TEST_AUTH_CONFIG.authTokenSecret,
  });

  const adminSession = authenticateOperator(
    { role: 'ADMIN', passcode: TEST_AUTH_CONFIG.adminPasscode },
    TEST_AUTH_CONFIG
  )!;
  const staffSession = authenticateOperator(
    { role: 'STAFF', passcode: TEST_AUTH_CONFIG.staffPasscode },
    TEST_AUTH_CONFIG
  )!;

  // Sin token -> 401 AUTH_REQUIRED
  const unauth = invokeAuthMiddleware(requireAdmin);
  assert.equal(unauth.nextCalled, false);
  assert.equal(unauth.statusCode, 401);
  assert.equal((unauth.body as { error: string }).error, 'AUTH_REQUIRED');

  // Staff intentando ruta Admin -> 403 FORBIDDEN
  const staffOnAdmin = invokeAuthMiddleware(
    requireAdmin,
    `Bearer ${staffSession.token}`
  );
  assert.equal(staffOnAdmin.nextCalled, false);
  assert.equal(staffOnAdmin.statusCode, 403);
  assert.equal((staffOnAdmin.body as { error: string }).error, 'FORBIDDEN');

  // Staff en ruta Staff -> OK
  const staffOnStaff = invokeAuthMiddleware(
    requireStaffOrAdmin,
    `Bearer ${staffSession.token}`
  );
  assert.equal(staffOnStaff.nextCalled, true);
  assert.equal(staffOnStaff.auth?.role, 'STAFF');

  // Admin en ruta Staff -> OK
  const adminOnStaff = invokeAuthMiddleware(
    requireStaffOrAdmin,
    `Bearer ${adminSession.token}`
  );
  assert.equal(adminOnStaff.nextCalled, true);
  assert.equal(adminOnStaff.auth?.role, 'ADMIN');

  // Admin en ruta Admin -> OK
  const adminOnAdmin = invokeAuthMiddleware(
    requireAdmin,
    `Bearer ${adminSession.token}`
  );
  assert.equal(adminOnAdmin.nextCalled, true);
  assert.equal(adminOnAdmin.auth?.role, 'ADMIN');
});
