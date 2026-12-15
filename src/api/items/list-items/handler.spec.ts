import assert from 'node:assert/strict';
import {after, before, describe, it} from 'node:test';

import {Item, setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {buildApiEvent, invoke, silenceConsole} from '../../../shared/testing/test-helpers';
import {handler as listItemsHandler} from './handler';

const validItem = {name: 'Standing Desk', description: 'Electric, 140 cm', price: 349.5};

describe('GET /v1/items', () => {
  silenceConsole();

  // The handler runs against the in-memory ItemStore; items.integration-spec.ts runs it against DynamoDB.
  const itemStore = new InMemoryItemStore();

  before(() => setItemStore(itemStore));
  after(() => setItemStore(undefined));

  it('lists the items with their total', async () => {
    const createdItem = await itemStore.create(validItem);

    const {result, body} = await invoke<{data: Item[]; total: number}>(
      listItemsHandler,
      buildApiEvent('GET', '/v1/items'),
    );

    assert.equal(result.statusCode, 200);
    assert.equal(body.total, body.data.length);
    assert.ok(body.data.some((listedItem) => listedItem.id === createdItem.id));
  });

  it('paginates with page and limit from the query string', async () => {
    for (let created = 0; created < 3; created++) await itemStore.create(validItem);

    const {body} = await invoke<{data: Item[]; total: number}>(
      listItemsHandler,
      buildApiEvent('GET', '/v1/items', {queryStringParameters: {page: '1', limit: '2'}}),
    );

    assert.equal(body.data.length, 2);
    assert.ok(body.total >= 3);
  });
});
