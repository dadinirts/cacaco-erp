import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { backendDir, require } from './load-source.mjs';

const update = require(
  resolve(backendDir, 'src/controllers/middlewaresControllers/createCRUDController/update.ts')
);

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

const createModelConfig = ({ existing = { id: 'record-1', name: 'Old' } } = {}) => {
  const calls = { findFirst: [], update: [] };
  return {
    calls,
    modelName: 'Client',
    relationMap: { createdBy: 'createdById' },
    allowedFields: new Set(['name', 'email', 'removed', 'createdById']),
    defaultInclude: { createdBy: true },
    delegate: {
      async findFirst(args) {
        calls.findFirst.push(args);
        return existing;
      },
      async update(args) {
        calls.update.push(args);
        return { id: args.where.id, ...args.data };
      },
    },
  };
};

test('generic update returns 404 when the record does not exist or is soft-deleted', async () => {
  const config = createModelConfig({ existing: null });
  const response = createResponse();

  await update(config, { body: { name: 'Updated' }, params: { id: 'missing-id' } }, response);

  assert.equal(response.statusCode, 404);
  assert.equal(response.body.success, false);
  assert.equal(config.calls.update.length, 0);
  assert.deepEqual(config.calls.findFirst[0], {
    where: { id: 'missing-id', removed: false },
  });
});

test('generic update allowlists fields, maps relations, drops operators, and protects removed', async () => {
  const config = createModelConfig();
  const response = createResponse();

  await update(
    config,
    {
      params: { id: 'record-1' },
      body: {
        id: 'other-id',
        _id: 'other-mongo-id',
        __v: 5,
        name: 'Updated Name',
        email: 'updated@example.com',
        removed: true,
        createdBy: { _id: 'admin-42' },
        $set: { name: 'Injected' },
        unknownField: 'should-be-dropped',
      },
    },
    response
  );

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.success, true);
  assert.equal(response.body.result.id, 'record-1');
  assert.equal(response.body.result._id, 'record-1');
  assert.equal(config.calls.update.length, 1);
  assert.deepEqual(config.calls.update[0], {
    where: { id: 'record-1' },
    data: {
      name: 'Updated Name',
      email: 'updated@example.com',
      removed: false,
      createdById: 'admin-42',
    },
    include: { createdBy: true },
  });
});
