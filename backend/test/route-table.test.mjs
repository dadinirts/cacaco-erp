import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { backendDir, require } from './load-source.mjs';

const expectedEntities = [
  ['taxes', 'Taxes', 'taxesController'],
  ['salesorder', 'SalesOrder', 'salesOrderController'],
  ['quote', 'Quote', 'quoteController'],
  ['productcategory', 'ProductCategory', 'productCategoryController'],
  ['product', 'Product', 'productController'],
  ['postable', 'POSTable', 'pOSTableController'],
  ['posshift', 'POSShift', 'pOSShiftController'],
  ['posorder', 'POSOrder', 'pOSOrderController'],
  ['posloyalty', 'POSLoyalty', 'pOSLoyaltyController'],
  ['pos', 'POS', 'posController'],
  ['paymentmode', 'PaymentMode', 'paymentModeController'],
  ['payment', 'Payment', 'paymentController'],
  ['lead', 'Lead', 'leadController'],
  ['invoice', 'Invoice', 'invoiceController'],
  ['inventorystock', 'InventoryStock', 'inventoryStockController'],
  ['client', 'Client', 'clientController'],
];

const crudRoutes = [
  ['POST', 'create'],
  ['GET', 'read/:id'],
  ['PATCH', 'update/:id'],
  ['DELETE', 'delete/:id'],
  ['GET', 'search'],
  ['GET', 'list'],
  ['GET', 'listAll'],
  ['GET', 'filter'],
  ['GET', 'summary'],
];

const routeLines = (routesList) =>
  routesList.flatMap((entry) => [
    `${entry.entity} | ${entry.modelName} | ${entry.controllerName}`,
    ...crudRoutes.map(([verb, path]) => `  ${verb} /api/${entry.entity}/${path}`),
  ]);

test('generated route table matches the Prisma entity registry and routes POS to posController', () => {
  const { routesList } = require(resolve(backendDir, 'src/models/utils/index.ts'));
  assert.deepEqual(
    routesList.map(({ entity, modelName, controllerName }) => [entity, modelName, controllerName]),
    expectedEntities
  );
  assert.equal(routeLines(routesList).length, expectedEntities.length * (crudRoutes.length + 1));
});

test('built route table matches the source route table', (context) => {
  const builtEntry = resolve(backendDir, 'dist/models/utils/index.js');
  if (!existsSync(builtEntry)) {
    context.skip('run npm run build first');
    return;
  }
  const sourceRoutes = require(resolve(backendDir, 'src/models/utils/index.ts')).routesList;
  const { routesList: builtRoutes } = require(builtEntry);
  assert.deepEqual(routeLines(builtRoutes), routeLines(sourceRoutes));
});
