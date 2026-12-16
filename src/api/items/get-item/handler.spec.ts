import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {Item, setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {UNKNOWN_ITEM_ID, buildApiEvent, invoke, silenceConsole} from '../../../shared/testing/test-helpers';
import {handler as getItemHandler} from './handler';

const validItem = {name: 'Standing Desk', description: 'Electric, 140 cm', price: 349.5};

describe('GET /v1/items/{id}', () => {
  silenceConsole();

  // The handler runs against the in-memory ItemStore; items.integration-spec.ts runs it against DynamoDB.
  const itemStore = new InMemoryItemStore();

  beforeAll(() => setItemStore(itemStore));
  afterAll(() => setItemStore(undefined));

  it('returns the item', async () => {
    const createdItem = await itemStore.create(validItem);

    const {result, body} = await invoke<{data: Item}>(
      getItemHandler,
      buildApiEvent('GET', `/v1/items/${createdItem.id}`, {pathParameters: {id: createdItem.id}}),
    );

    expect(result.statusCode).toBe(200);
    expect(body.data).toStrictEqual(createdItem);
  });

  it('answers 404 for an unknown id', async () => {
    const {result, body} = await invoke<string>(
      getItemHandler,
      buildApiEvent('GET', `/v1/items/${UNKNOWN_ITEM_ID}`, {pathParameters: {id: UNKNOWN_ITEM_ID}}),
    );

    expect(result.statusCode).toBe(404);
    expect(body).toBe('Item not found');
  });
});
