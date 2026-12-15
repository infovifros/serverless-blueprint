import assert from 'node:assert/strict';
import {after, before, describe, it} from 'node:test';

import {handler as createItemHandler} from '../src/api/items/create-item/handler';
import {handler as deleteItemHandler} from '../src/api/items/delete-item/handler';
import {handler as getItemHandler} from '../src/api/items/get-item/handler';
import {handler as listItemsHandler} from '../src/api/items/list-items/handler';
import {handler as updateItemHandler} from '../src/api/items/update-item/handler';
import {Item, setItemStore} from '../src/shared/store';
import {UNKNOWN_ITEM_ID, UUID_PATTERN, buildApiEvent, invoke, silenceConsole} from './helpers';
import {InMemoryItemStore} from './in-memory-item.store';

const validItem = {name: 'Standing Desk', description: 'Electric, 140 cm', price: 349.5};

async function createItemThroughApi(itemBody: unknown = validItem): Promise<Item> {
  const {body} = await invoke<{data: Item}>(createItemHandler, buildApiEvent('POST', '/v1/items', {body: itemBody}));
  return body.data;
}

describe('items HTTP handlers', () => {
  silenceConsole();

  // Handlers run against the in-memory ItemStore. test/integration/ runs them against DynamoDB.
  before(() => setItemStore(new InMemoryItemStore()));
  after(() => setItemStore(undefined));

  describe('POST /v1/items', () => {
    it('creates the item and answers 201, with the headers a real client sends', async () => {
      const {result, body} = await invoke<{data: Item}>(
        createItemHandler,
        buildApiEvent('POST', '/v1/items', {body: validItem}),
      );

      assert.equal(result.statusCode, 201);
      assert.equal(result.headers?.['content-type'], 'application/json');
      assert.match(body.data.id, UUID_PATTERN);
      assert.equal(body.data.name, validItem.name);
      assert.equal(body.data.price, validItem.price);
    });

    const invalidBodies: [string, unknown, RegExp][] = [
      ['a missing required field', {name: 'No price', description: 'x'}, /must have required property 'price'/],
      ['an unknown field', {...validItem, role: 'admin'}, /must NOT have additional properties/],
      ['a negative price', {...validItem, price: -1}, /must be >= 0/],
      ['an empty name', {...validItem, name: ''}, /must NOT have fewer than 1 characters/],
      ['a name over 120 characters', {...validItem, name: 'n'.repeat(121)}, /must NOT have more than 120 characters/],
      ['a description over 500 characters', {...validItem, description: 'd'.repeat(501)}, /more than 500 characters/],
      ['a price that is not a number', {...validItem, price: 'free'}, /must be number/],
    ];

    for (const [caseName, invalidBody, expectedError] of invalidBodies) {
      it(`answers 409 for ${caseName}`, async () => {
        const {result, body} = await invoke<string>(
          createItemHandler,
          buildApiEvent('POST', '/v1/items', {body: invalidBody}),
        );

        assert.equal(result.statusCode, 409);
        assert.match(body, /^Schema Validation Errors /);
        assert.match(body, expectedError);
      });
    }

    it('answers 409 when there is no body at all', async () => {
      const {result} = await invoke(createItemHandler, buildApiEvent('POST', '/v1/items'));

      assert.equal(result.statusCode, 409);
    });
  });

  describe('GET /v1/items', () => {
    it('lists the items with their total', async () => {
      const createdItem = await createItemThroughApi();

      const {result, body} = await invoke<{data: Item[]; total: number}>(
        listItemsHandler,
        buildApiEvent('GET', '/v1/items'),
      );

      assert.equal(result.statusCode, 200);
      assert.equal(body.total, body.data.length);
      assert.ok(body.data.some((listedItem) => listedItem.id === createdItem.id));
    });

    it('paginates with page and limit from the query string', async () => {
      for (let created = 0; created < 3; created++) await createItemThroughApi();

      const {body} = await invoke<{data: Item[]; total: number}>(
        listItemsHandler,
        buildApiEvent('GET', '/v1/items', {queryStringParameters: {page: '1', limit: '2'}}),
      );

      assert.equal(body.data.length, 2);
      assert.ok(body.total >= 3);
    });
  });

  describe('GET /v1/items/{id}', () => {
    it('returns the item', async () => {
      const createdItem = await createItemThroughApi();

      const {result, body} = await invoke<{data: Item}>(
        getItemHandler,
        buildApiEvent('GET', `/v1/items/${createdItem.id}`, {pathParameters: {id: createdItem.id}}),
      );

      assert.equal(result.statusCode, 200);
      assert.deepEqual(body.data, createdItem);
    });

    it('answers 404 for an unknown id', async () => {
      const {result, body} = await invoke<string>(
        getItemHandler,
        buildApiEvent('GET', `/v1/items/${UNKNOWN_ITEM_ID}`, {pathParameters: {id: UNKNOWN_ITEM_ID}}),
      );

      assert.equal(result.statusCode, 404);
      assert.equal(body, 'Item not found');
    });
  });

  describe('PUT /v1/items/{id}', () => {
    it('updates only the fields in the body', async () => {
      const createdItem = await createItemThroughApi();

      const {result, body} = await invoke<{data: Item}>(
        updateItemHandler,
        buildApiEvent('PUT', `/v1/items/${createdItem.id}`, {pathParameters: {id: createdItem.id}, body: {price: 299}}),
      );

      assert.equal(result.statusCode, 200);
      assert.equal(body.data.price, 299);
      assert.equal(body.data.name, createdItem.name);
      assert.equal(body.data.id, createdItem.id);
    });

    it('answers 409 for an invalid field', async () => {
      const createdItem = await createItemThroughApi();

      const {result, body} = await invoke<string>(
        updateItemHandler,
        buildApiEvent('PUT', `/v1/items/${createdItem.id}`, {pathParameters: {id: createdItem.id}, body: {price: -5}}),
      );

      assert.equal(result.statusCode, 409);
      assert.match(body, /must be >= 0/);
    });

    it('answers 404 for an unknown id', async () => {
      const {result} = await invoke(
        updateItemHandler,
        buildApiEvent('PUT', `/v1/items/${UNKNOWN_ITEM_ID}`, {pathParameters: {id: UNKNOWN_ITEM_ID}, body: {price: 1}}),
      );

      assert.equal(result.statusCode, 404);
    });
  });

  describe('DELETE /v1/items/{id}', () => {
    it('answers 204 with no body, and the item is gone', async () => {
      const createdItem = await createItemThroughApi();
      const pathParameters = {id: createdItem.id};

      const {result} = await invoke(
        deleteItemHandler,
        buildApiEvent('DELETE', `/v1/items/${createdItem.id}`, {pathParameters}),
      );
      assert.equal(result.statusCode, 204);
      assert.equal(result.body, null);

      const afterDelete = await invoke(
        getItemHandler,
        buildApiEvent('GET', `/v1/items/${createdItem.id}`, {pathParameters}),
      );
      assert.equal(afterDelete.result.statusCode, 404);
    });

    it('answers 404 for an unknown id', async () => {
      const {result} = await invoke(
        deleteItemHandler,
        buildApiEvent('DELETE', `/v1/items/${UNKNOWN_ITEM_ID}`, {pathParameters: {id: UNKNOWN_ITEM_ID}}),
      );

      assert.equal(result.statusCode, 404);
    });
  });

  it('answers the keep-warm ping without touching the store', async () => {
    const {result} = await invoke(createItemHandler, {headers: {'X-KEEP-LAMBDA-WARN': 'BBBBBBBBBBBPPPP000'}});

    assert.deepEqual(result, {statusCode: 200, body: ''});
  });
});
