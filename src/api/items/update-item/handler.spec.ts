import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {Item, setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {UNKNOWN_ITEM_ID, buildApiEvent, invoke, silenceConsole} from '../../../shared/testing/test-helpers';
import {handler as updateItemHandler} from './handler';

const validItem = {name: 'Standing Desk', description: 'Electric, 140 cm', price: 349.5};

describe('PUT /v1/items/{id}', () => {
  silenceConsole();

  // The handler runs against the in-memory ItemStore; items.integration-spec.ts runs it against DynamoDB.
  const itemStore = new InMemoryItemStore();

  beforeAll(() => setItemStore(itemStore));
  afterAll(() => setItemStore(undefined));

  it('updates only the fields in the body', async () => {
    const createdItem = await itemStore.create(validItem);

    const {result, body} = await invoke<{data: Item}>(
      updateItemHandler,
      buildApiEvent('PUT', `/v1/items/${createdItem.id}`, {pathParameters: {id: createdItem.id}, body: {price: 299}}),
    );

    expect(result.statusCode).toBe(200);
    expect(body.data.price).toBe(299);
    expect(body.data.name).toBe(createdItem.name);
    expect(body.data.id).toBe(createdItem.id);
  });

  it('answers 409 for an invalid field', async () => {
    const createdItem = await itemStore.create(validItem);

    const {result, body} = await invoke<string>(
      updateItemHandler,
      buildApiEvent('PUT', `/v1/items/${createdItem.id}`, {pathParameters: {id: createdItem.id}, body: {price: -5}}),
    );

    expect(result.statusCode).toBe(409);
    expect(body).toMatch(/must be >= 0/);
  });

  it('answers 404 for an unknown id', async () => {
    const {result} = await invoke(
      updateItemHandler,
      buildApiEvent('PUT', `/v1/items/${UNKNOWN_ITEM_ID}`, {pathParameters: {id: UNKNOWN_ITEM_ID}, body: {price: 1}}),
    );

    expect(result.statusCode).toBe(404);
  });
});
