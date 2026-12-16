import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {UNKNOWN_ITEM_ID, assertItemNotFound, silenceConsole} from '../../../shared/testing/test-helpers';
import updateItem from './update-item';

const headers = {};

describe('updateItem', () => {
  silenceConsole();

  // The logic runs against the in-memory implementation of ItemStore: no database involved.
  const itemStore = new InMemoryItemStore();

  beforeAll(() => setItemStore(itemStore));
  afterAll(() => setItemStore(undefined));

  it('changes only the fields in the request', async () => {
    const storedItem = await itemStore.create({name: 'Chair', description: 'Ergonomic', price: 200});

    const response = await updateItem({headers, id: storedItem.id, price: 180});

    expect(response.data.price).toBe(180);
    expect(response.data.name).toBe('Chair');
    expect(response.data.description).toBe('Ergonomic');
  });

  it('changes every field it receives', async () => {
    const storedItem = await itemStore.create({name: 'Chair', description: 'Ergonomic', price: 200});

    const response = await updateItem({headers, id: storedItem.id, name: 'Stool', description: 'Oak', price: 90});

    expect(response.data).toMatchObject({id: storedItem.id, name: 'Stool', description: 'Oak', price: 90});
  });

  it('accepts a price of zero', async () => {
    const storedItem = await itemStore.create({name: 'Sticker', description: 'Promo', price: 2});

    const response = await updateItem({headers, id: storedItem.id, price: 0});

    expect(response.data.price).toBe(0);
  });

  it('rejects with 404 for an unknown id', async () => {
    await assertItemNotFound(updateItem({headers, id: UNKNOWN_ITEM_ID, name: 'Ghost'}));
  });
});
