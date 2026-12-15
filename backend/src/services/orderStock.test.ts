import assert from 'node:assert/strict';
import test from 'node:test';
import type { CatalogItem } from '../types/domain.js';
import {
  DomainError,
  aggregateItemQuantities,
  assertStockAvailability,
} from './orderService.js';

function makeItem(overrides: Partial<CatalogItem>): CatalogItem {
  return {
    id: 'tkt-test',
    orderType: 'TICKET',
    section: 'TICKET',
    name: 'Platea Baja',
    description: 'Boleto de prueba',
    price: 500,
    currency: 'MXN',
    category: 'Preferente',
    ...overrides,
  };
}

test('aggregateItemQuantities suma ítems duplicados y ordena determinísticamente', () => {
  const aggregated = aggregateItemQuantities([
    { catalogItemId: 'mer-gorra', quantity: 1 },
    { catalogItemId: 'mer-bufanda', quantity: 2 },
    { catalogItemId: 'mer-gorra', quantity: 3 },
  ]);

  assert.deepEqual(aggregated, [
    { catalogItemId: 'mer-bufanda', quantity: 2 },
    { catalogItemId: 'mer-gorra', quantity: 4 },
  ]);
});

test('assertStockAvailability rechaza 409 INSUFFICIENT_STOCK ante agotados o exceso (incluyendo ítems repetidos)', () => {
  const limited = makeItem({ id: 'tkt-vip', name: 'Palco VIP', stock: 3 });
  const soldOut = makeItem({ id: 'tkt-agotado', name: 'Zona Agotada', stock: 0 });
  const unlimited = makeItem({ id: 'con-agua', orderType: 'CONCESSION', section: 'FOOD_DRINK', name: 'Agua', stock: undefined });

  const byId = new Map<string, CatalogItem>([
    [limited.id, limited],
    [soldOut.id, soldOut],
    [unlimited.id, unlimited],
  ]);

  // Cantidad dentro de stock y artículo ilimitado -> pasa sin error
  assert.doesNotThrow(() =>
    assertStockAvailability(
      aggregateItemQuantities([
        { catalogItemId: 'tkt-vip', quantity: 3 },
        { catalogItemId: 'con-agua', quantity: 20 },
      ]),
      byId
    )
  );

  // Ítems repetidos cuya suma excede stock -> 409 INSUFFICIENT_STOCK
  assert.throws(
    () =>
      assertStockAvailability(
        aggregateItemQuantities([
          { catalogItemId: 'tkt-vip', quantity: 2 },
          { catalogItemId: 'tkt-vip', quantity: 2 },
        ]),
        byId
      ),
    (err: unknown) =>
      err instanceof DomainError &&
      err.code === 'INSUFFICIENT_STOCK' &&
      err.statusCode === 409
  );

  // Stock en 0 -> 409 INSUFFICIENT_STOCK
  assert.throws(
    () =>
      assertStockAvailability(
        aggregateItemQuantities([{ catalogItemId: 'tkt-agotado', quantity: 1 }]),
        byId
      ),
    (err: unknown) =>
      err instanceof DomainError &&
      err.code === 'INSUFFICIENT_STOCK' &&
      err.statusCode === 409
  );
});
