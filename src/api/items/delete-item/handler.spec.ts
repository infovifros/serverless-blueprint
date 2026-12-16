import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {UNKNOWN_ITEM_ID, buildApiEvent, invoke, silenceConsole} from '../../../shared/testing/test-helpers';
import {handler as deleteItemHandler} from './handler';

const validItem = {name: 'Standing Desk', description: 'Electric, 140 cm', price: 349.5};

describe('DELETE /v1/items/{id}', () => {
  silenceConsole();

  // The handler runs against the in-memory ItemStore; items.integration-spec.ts runs it against DynamoDB.
  const itemStore = new InMemoryItemStore();

  beforeAll(() => setItemStore(itemStore));
  afterAll(() => setItemStore(undefined));

  it('answers 204 with no body, and the item is gone', async () => {
    const createdItem = await itemStore.create(validItem);
    const pathParameters = {id: createdItem.id};

    const {result} = await invoke(
      deleteItemHandler,
      buildApiEvent('DELETE', `/v1/items/${createdItem.id}`, {pathParameters}),
    );
    expect(result.statusCode).toBe(204);
    expect(result.body).toBeNull();

    expect(await itemStore.findById(createdItem.id)).toBeUndefined();
  });

  it('answers 404 for an unknown id', async () => {
    const {result} = await invoke(
      deleteItemHandler,
      buildApiEvent('DELETE', `/v1/items/${UNKNOWN_ITEM_ID}`, {pathParameters: {id: UNKNOWN_ITEM_ID}}),
    );

    expect(result.statusCode).toBe(404);
  });
});
