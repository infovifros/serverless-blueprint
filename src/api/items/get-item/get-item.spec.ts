import assert from 'node:assert/strict';
import {after, before, describe, it} from 'node:test';

import {setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {UNKNOWN_ITEM_ID, assertItemNotFound, silenceConsole} from '../../../shared/testing/test-helpers';
import getItem from './get-item';

const headers = {};

describe('getItem', () => {
  silenceConsole();

  // The logic runs against the in-memory implementation of ItemStore: no database involved.
  const itemStore = new InMemoryItemStore();

  before(() => setItemStore(itemStore));
  after(() => setItemStore(undefined));

  it('returns the item under data', async () => {
    const storedItem = await itemStore.create({name: 'Notebook', description: 'A5', price: 4});

    assert.deepEqual(await getItem({headers, id: storedItem.id}), {data: storedItem});
  });

  it('rejects with 404 for an unknown id', async () => {
    await assertItemNotFound(getItem({headers, id: UNKNOWN_ITEM_ID}));
  });
});
