import assert from 'node:assert/strict';
import {after, before, describe, it} from 'node:test';

import {setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {UNKNOWN_ITEM_ID, buildApiEvent, invoke, silenceConsole} from '../../../shared/testing/test-helpers';
import {handler as deleteItemHandler} from './handler';

const validItem = {name: 'Standing Desk', description: 'Electric, 140 cm', price: 349.5};

describe('DELETE /v1/items/{id}', () => {
  silenceConsole();

  // The handler runs against the in-memory ItemStore; items.integration-spec.ts runs it against DynamoDB.
  const itemStore = new InMemoryItemStore();

  before(() => setItemStore(itemStore));
  after(() => setItemStore(undefined));

  it('answers 204 with no body, and the item is gone', async () => {
    const createdItem = await itemStore.create(validItem);
    const pathParameters = {id: createdItem.id};

    const {result} = await invoke(
      deleteItemHandler,
      buildApiEvent('DELETE', `/v1/items/${createdItem.id}`, {pathParameters}),
    );
    assert.equal(result.statusCode, 204);
    assert.equal(result.body, null);

    assert.equal(await itemStore.findById(createdItem.id), undefined);
  });

  it('answers 404 for an unknown id', async () => {
    const {result} = await invoke(
      deleteItemHandler,
      buildApiEvent('DELETE', `/v1/items/${UNKNOWN_ITEM_ID}`, {pathParameters: {id: UNKNOWN_ITEM_ID}}),
    );

    assert.equal(result.statusCode, 404);
  });
});
