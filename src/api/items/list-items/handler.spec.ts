import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {Item, setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {buildApiEvent, invoke, silenceConsole} from '../../../shared/testing/test-helpers';
import {handler as listItemsHandler} from './handler';

const validItem = {name: 'Standing Desk', description: 'Electric, 140 cm', price: 349.5};

describe('GET /v1/items', () => {
  silenceConsole();

  // The handler runs against the in-memory ItemStore; items.integration-spec.ts runs it against DynamoDB.
  const itemStore = new InMemoryItemStore();

  beforeAll(() => setItemStore(itemStore));
  afterAll(() => setItemStore(undefined));

  it('lists the items with their total', async () => {
    const createdItem = await itemStore.create(validItem);

    const {result, body} = await invoke<{data: Item[]; total: number}>(
      listItemsHandler,
      buildApiEvent('GET', '/v1/items'),
    );

    expect(result.statusCode).toBe(200);
    expect(body.total).toBe(body.data.length);
    expect(body.data.some((listedItem) => listedItem.id === createdItem.id)).toBe(true);
  });

  it('paginates with page and limit from the query string', async () => {
    for (let created = 0; created < 3; created++) await itemStore.create(validItem);

    const {body} = await invoke<{data: Item[]; total: number}>(
      listItemsHandler,
      buildApiEvent('GET', '/v1/items', {queryStringParameters: {page: '1', limit: '2'}}),
    );

    expect(body.data).toHaveLength(2);
    expect(body.total).toBeGreaterThanOrEqual(3);
  });
});
