import assert from 'node:assert/strict';
import {after, before, describe, it} from 'node:test';

import {setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {UNKNOWN_ITEM_ID, assertItemNotFound, silenceConsole} from '../../../shared/testing/test-helpers';
import updateItem from './update-item';

const headers = {};

describe('updateItem', () => {
  silenceConsole();

  // The logic runs against the in-memory implementation of ItemStore: no database involved.
  const itemStore = new InMemoryItemStore();

  before(() => setItemStore(itemStore));
  after(() => setItemStore(undefined));

  it('changes only the fields in the request', async () => {
    const storedItem = await itemStore.create({name: 'Chair', description: 'Ergonomic', price: 200});

    const response = await updateItem({headers, id: storedItem.id, price: 180});

    assert.equal(response.data.price, 180);
    assert.equal(response.data.name, 'Chair');
    assert.equal(response.data.description, 'Ergonomic');
  });

  it('accepts a price of zero', async () => {
    const storedItem = await itemStore.create({name: 'Sticker', description: 'Promo', price: 2});

    const response = await updateItem({headers, id: storedItem.id, price: 0});

    assert.equal(response.data.price, 0);
  });

  it('rejects with 404 for an unknown id', async () => {
    await assertItemNotFound(updateItem({headers, id: UNKNOWN_ITEM_ID, name: 'Ghost'}));
  });
});
