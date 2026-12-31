import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { resolve } from 'node:path';
import test, { afterEach } from 'node:test';
import { backendDir, require } from './load-source.mjs';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { prisma } = require(resolve(backendDir, 'src/config/prisma.ts'));

// Stub sendMail before loading forgetPassword so tests never hit Resend.
const mailCalls = [];
const sendMailPath = require.resolve(
  resolve(backendDir, 'src/controllers/middlewaresControllers/createAuthMiddleware/sendMail.ts')
);
require.cache[sendMailPath] = {
  id: sendMailPath,
  filename: sendMailPath,
  loaded: true,
  exports: async (mail) => {
    mailCalls.push(mail);
    return {};
  },
};

const forgetPassword = require(
  resolve(backendDir, 'src/controllers/middlewaresControllers/createAuthMiddleware/forgetPassword.ts')
);
const resetPassword = require(
  resolve(backendDir, 'src/controllers/middlewaresControllers/createAuthMiddleware/resetPassword.ts')
);

const origAdminFindFirst = prisma.admin.findFirst;
const origPwdFindFirst = prisma.adminPassword.findFirst;
const origPwdUpdateMany = prisma.adminPassword.updateMany;

afterEach(() => {
  prisma.admin.findFirst = origAdminFindFirst;
  prisma.adminPassword.findFirst = origPwdFindFirst;
  prisma.adminPassword.updateMany = origPwdUpdateMany;
  mailCalls.length = 0;
});

const userId = 'cmy000000000000000000009';

const createResponse = () => ({
  statusCode: null,
  body: null,
  status(statusCode) {
    this.statusCode = statusCode;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

const createUser = (overrides = {}) => ({
  id: userId,
  name: 'Owner',
  surname: 'User',
  email: 'owner@example.com',
  role: 'owner',
  photo: '',
  enabled: true,
  ...overrides,
});

const forbidPasswordUpdate = () => {
  prisma.adminPassword.updateMany = async () => {
    throw new Error('the password record must not be updated');
  };
};

test('forgetPassword keeps the same success response for an unknown email', async () => {
  prisma.admin.findFirst = async () => null;
  forbidPasswordUpdate();

  const response = createResponse();
  await forgetPassword({ body: { email: 'missing@example.com' } }, response, {
    userModel: 'Admin',
  });

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
  assert.equal(mailCalls.length, 0);
});

test('forgetPassword issues a 64-char hex token with ~15 minute expiry and emails link', async () => {
  prisma.admin.findFirst = async () => createUser();
  const updates = [];
  prisma.adminPassword.updateMany = async (args) => {
    updates.push(args);
    return { count: 1 };
  };

  const before = Date.now();
  const response = createResponse();
  await forgetPassword({ body: { email: 'owner@example.com' } }, response, {
    userModel: 'Admin',
  });

  assert.equal(response.statusCode, 200);
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].where, { userId, removed: false });

  const { resetToken, resetTokenExpires } = updates[0].data;
  assert.match(resetToken, /^[0-9a-f]{64}$/);
  assert.ok(resetTokenExpires instanceof Date);
  const ttl = resetTokenExpires.getTime() - before;
  assert.ok(ttl > 14 * 60 * 1000 && ttl <= 15 * 60 * 1000 + 1000, `unexpected ttl ${ttl}`);

  assert.equal(mailCalls.length, 1);
  assert.ok(mailCalls[0].link.endsWith(`/resetpassword/${userId}/${resetToken}`));
});

test('resetPassword accepts a valid token, rotates password, clears token, and revokes old sessions', async () => {
  const resetToken = crypto.randomBytes(32).toString('hex');
  prisma.admin.findFirst = async () => createUser();
  prisma.adminPassword.findFirst = async () => ({
    id: 'pwd-1',
    userId,
    password: 'old-hash',
    salt: 'old-salt',
    resetToken,
    resetTokenExpires: new Date(Date.now() + 5 * 60 * 1000),
    sessionVersion: 4,
    loggedSessions: ['existing-session'],
  });
  const updates = [];
  prisma.adminPassword.updateMany = async (args) => {
    updates.push(args);
    return { count: 1 };
  };

  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'reset-password-test-secret';
  try {
    const response = createResponse();
    await resetPassword(
      { body: { password: 'new-password', userId, resetToken } },
      response,
      { userModel: 'Admin' }
    );

    assert.equal(response.statusCode, 200);
    assert.equal(response.body.success, true);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].where.userId, userId);
    assert.equal(updates[0].where.removed, false);
    assert.equal(updates[0].where.resetToken, resetToken);
    assert.ok(updates[0].where.resetTokenExpires.gt instanceof Date);

    const { password, salt, loggedSessions, emailVerified, sessionVersion, resetToken: clearedToken, resetTokenExpires: clearedExpiry } = updates[0].data;
    assert.notEqual(password, 'old-hash');
    assert.ok(bcrypt.compareSync(salt + 'new-password', password));
    assert.equal(emailVerified, true);
    assert.equal(sessionVersion, 5);
    assert.equal(clearedToken, null);
    assert.equal(clearedExpiry, null);
    assert.deepEqual(loggedSessions, [response.body.result.token]);
    assert.ok(!loggedSessions.includes('existing-session'));

    const decoded = jwt.verify(response.body.result.token, 'reset-password-test-secret');
    assert.equal(decoded.id, userId);
    assert.equal(decoded.sessionVersion, 5);
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('resetPassword rejects expired, consumed, mismatched, or malformed tokens with 403', async () => {
  const validToken = crypto.randomBytes(32).toString('hex');
  const cases = [
    { stored: { resetToken: null, resetTokenExpires: null }, provided: validToken },
    { stored: { resetToken: validToken, resetTokenExpires: new Date(Date.now() - 1000) }, provided: validToken },
    { stored: { resetToken: validToken, resetTokenExpires: new Date(Date.now() + 60000) }, provided: crypto.randomBytes(32).toString('hex') },
    { stored: { resetToken: validToken, resetTokenExpires: new Date(Date.now() + 60000) }, provided: '💩'.repeat(32) },
  ];

  for (const c of cases) {
    prisma.admin.findFirst = async () => createUser();
    prisma.adminPassword.findFirst = async () => ({ userId, ...c.stored });
    forbidPasswordUpdate();

    const response = createResponse();
    await resetPassword(
      { body: { password: 'another-password', userId, resetToken: c.provided } },
      response,
      { userModel: 'Admin' }
    );
    assert.equal(response.statusCode, 403);
    assert.match(response.body.message, /invalid or expired/i);
  }
});

test('resetPassword fails closed when atomic token consumption returns count 0', async () => {
  const resetToken = crypto.randomBytes(32).toString('hex');
  prisma.admin.findFirst = async () => createUser();
  prisma.adminPassword.findFirst = async () => ({
    userId,
    resetToken,
    resetTokenExpires: new Date(Date.now() + 5 * 60 * 1000),
  });
  prisma.adminPassword.updateMany = async () => ({ count: 0 });

  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'reset-password-test-secret';
  try {
    const response = createResponse();
    await resetPassword(
      { body: { password: 'another-password', userId, resetToken } },
      response,
      { userModel: 'Admin' }
    );
    assert.equal(response.statusCode, 403);
    assert.match(response.body.message, /invalid or expired/i);
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});

test('resetPassword returns 404 for unknown account and 409 for invalid payload or disabled account', async () => {
  prisma.admin.findFirst = async () => null;
  prisma.adminPassword.findFirst = async () => null;
  forbidPasswordUpdate();
  let response = createResponse();
  await resetPassword(
    { body: { password: 'another-password', userId, resetToken: crypto.randomBytes(32).toString('hex') } },
    response,
    { userModel: 'Admin' }
  );
  assert.equal(response.statusCode, 404);

  response = createResponse();
  await resetPassword(
    { body: { password: 'short', userId: 'bad', resetToken: 'tok' } },
    response,
    { userModel: 'Admin' }
  );
  assert.equal(response.statusCode, 409);

  prisma.admin.findFirst = async () => createUser({ enabled: false });
  prisma.adminPassword.findFirst = async () => ({
    userId,
    resetToken: crypto.randomBytes(32).toString('hex'),
    resetTokenExpires: new Date(Date.now() + 5 * 60 * 1000),
  });
  response = createResponse();
  await resetPassword(
    { body: { password: 'another-password', userId, resetToken: crypto.randomBytes(32).toString('hex') } },
    response,
    { userModel: 'Admin' }
  );
  assert.equal(response.statusCode, 409);
});
