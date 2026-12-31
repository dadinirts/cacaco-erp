import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { backendDir, require } from './load-source.mjs';

test('all 20 Prisma models are registered with delegates, allowedFields, and searchableFields', () => {
  const { modelsFiles } = require(resolve(backendDir, 'src/models/utils/index.ts'));
  const { modelRegistry } = require(resolve(backendDir, 'src/models/prismaRegistry.ts'));

  assert.equal(modelsFiles.length, 20);
  assert.deepEqual([...modelsFiles].sort(), [
    'Admin',
    'AdminPassword',
    'Client',
    'InventoryStock',
    'Invoice',
    'Lead',
    'POS',
    'POSLoyalty',
    'POSOrder',
    'POSShift',
    'POSTable',
    'Payment',
    'PaymentMode',
    'Product',
    'ProductCategory',
    'Quote',
    'SalesOrder',
    'Setting',
    'Taxes',
    'Upload',
  ]);

  for (const name of modelsFiles) {
    const config = modelRegistry[name];
    assert.ok(config, `Missing Prisma registry entry for ${name}`);
    assert.equal(config.modelName, name);
    assert.ok(config.delegate, `Missing Prisma delegate for ${name}`);
    assert.ok(config.allowedFields instanceof Set, `allowedFields must be a Set for ${name}`);
    assert.ok(Array.isArray(config.searchableFields), `searchableFields must be an Array for ${name}`);
  }
});
