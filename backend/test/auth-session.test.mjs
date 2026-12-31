import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test, { afterEach } from 'node:test';
import { backendDir, require } from './load-source.mjs';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { prisma } = require(resolve(backendDir, 'src/config/prisma.ts'));

const authUser = require(
  resolve(backendDir, 'src/controllers/middlewaresControllers/createAuthMiddleware/authUser.ts')
);
const isValidAuthToken = require(
  resolve(backendDir, 'src/controllers/middlewaresControllers/createAuthMiddleware/isValidAuthToken.ts')
);

process.env.JWT_SECRET = 'auth-session-test-secret';

const origUpdateMany = prisma.adminPassword.updateMany;
const origPwdFindFirst = prisma.adminPassword.findFirst;
const origAdminFindFirst = prisma.admin.findFirst;

afterEach(() => {
  prisma.adminPassword.updateMany = origUpdateMany;
  prisma.adminPassword.findFirst = origPwdFindFirst;
  prisma.admin.findFirst = origAdminFindFirst;
});

const userId = 'cmy000000000000000000001';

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

const createUser = () => ({
  id: userId,
  name: 'Owner',
  surname: 'User',
  role: 'owner',
  email: 'owner@example.com',
  photo: '',
});

const createPasswordRecord = (sessionVersion) => {
  const salt = 'login-test-salt';
  const record = {
    id: 'pwd-1',
    userId,
    salt,
    password: bcrypt.hashSync(salt + 'current-password'),
    loggedSessions: [],
  };
  if (sessionVersion !== undefined) record.sessionVersion = sessionVersion;
  return record;
};

test('authUser pushes the new session while the verified session version is current', async () => {
  const pwd = createPasswordRecord(3);
  let capturedArgs;
  prisma.adminPassword.updateMany = async (args) => {
    capturedArgs = args;
    return { count: 1 };
  };

  const response = createResponse();
  await authUser(
    { body: { password: 'current-password' } },
    response,
    { user: createUser(), databasePassword: pwd, password: 'current-password' }
  );

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.result._id, userId);
  assert.equal(response.body.result.id, userId);
  assert.deepEqual(capturedArgs, {
    where: { userId, removed: false, sessionVersion: 3 },
    data: { loggedSessions: { push: response.body.result.token } },
  });
});

test('authUser treats a missing sessionVersion as zero', async () => {
  const pwd = createPasswordRecord();
  let capturedArgs;
  prisma.adminPassword.updateMany = async (args) => {
    capturedArgs = args;
    return { count: 1 };
  };

  const response = createResponse();
  await authUser(
    { body: { password: 'current-password' } },
    response,
    { user: createUser(), databasePassword: pwd, password: 'current-password' }
  );

  assert.equal(response.statusCode, 200);
  assert.deepEqual(capturedArgs.where, { userId, removed: false, sessionVersion: 0 });
});

test('authUser refuses a login that loses the race with a password reset', async () => {
  const pwd = createPasswordRecord(0);
  let attempted = false;
  prisma.adminPassword.updateMany = async () => {
    attempted = true;
    return { count: 0 };
  };

  const response = createResponse();
  await authUser(
    { body: { password: 'current-password' } },
    response,
    { user: createUser(), databasePassword: pwd, password: 'current-password' }
  );

  assert.equal(attempted, true);
  assert.equal(response.statusCode, 403);
  assert.equal(response.body.success, false);
  assert.equal(response.body.message, 'Invalid credentials.');
});

test('authUser rejects a wrong password without updating sessions', async () => {
  const pwd = createPasswordRecord(0);
  let attempted = false;
  prisma.adminPassword.updateMany = async () => {
    attempted = true;
    return { count: 1 };
  };

  const response = createResponse();
  await authUser(
    { body: { password: 'wrong-password' } },
    response,
    { user: createUser(), databasePassword: pwd, password: 'wrong-password' }
  );

  assert.equal(attempted, false);
  assert.equal(response.statusCode, 403);
  assert.equal(response.body.success, false);
});

const signToken = (payload) => jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '1h' });

test('isValidAuthToken rejects a request without an Authorization header', async () => {
  const response = createResponse();
  let nextCalled = false;
  await isValidAuthToken(
    { headers: {} },
    response,
    () => {
      nextCalled = true;
    },
    { userModel: 'Admin' }
  );

  assert.equal(response.statusCode, 401);
  assert.equal(nextCalled, false);
});

test('isValidAuthToken rejects a session token issued before a password reset', async () => {
  const token = signToken({ id: userId, sessionVersion: 0 });
  prisma.admin.findFirst = async () => createUser();
  prisma.adminPassword.findFirst = async () => ({ loggedSessions: [token], sessionVersion: 1 });

  const response = createResponse();
  let nextCalled = false;
  await isValidAuthToken(
    { headers: { authorization: `Bearer ${token}` } },
    response,
    () => {
      nextCalled = true;
    },
    { userModel: 'Admin' }
  );

  assert.equal(response.statusCode, 401);
  assert.equal(nextCalled, false);
});

test('isValidAuthToken rejects a token missing from loggedSessions', async () => {
  const token = signToken({ id: userId, sessionVersion: 2 });
  prisma.admin.findFirst = async () => createUser();
  prisma.adminPassword.findFirst = async () => ({ loggedSessions: [], sessionVersion: 2 });

  const response = createResponse();
  let nextCalled = false;
  await isValidAuthToken(
    { headers: { authorization: `Bearer ${token}` } },
    response,
    () => {
      nextCalled = true;
    },
    { userModel: 'Admin' }
  );

  assert.equal(response.statusCode, 401);
  assert.equal(nextCalled, false);
});

test('isValidAuthToken accepts a session token for the current password version', async () => {
  const token = signToken({ id: userId, sessionVersion: 2 });
  prisma.admin.findFirst = async () => createUser();
  prisma.adminPassword.findFirst = async () => ({ loggedSessions: [token], sessionVersion: 2 });

  const request = { headers: { authorization: `Bearer ${token}` } };
  const response = createResponse();
  let nextCalled = false;
  await isValidAuthToken(
    request,
    response,
    () => {
      nextCalled = true;
    },
    { userModel: 'Admin' }
  );

  assert.equal(nextCalled, true);
  assert.equal(request.admin.id, userId);
  assert.equal(request.admin._id, userId);
});
