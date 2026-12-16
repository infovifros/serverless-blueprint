import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {UNKNOWN_ITEM_ID, assertItemNotFound, silenceConsole} from '../../../shared/testing/test-helpers';
import deleteItem from './delete-item';

const headers = {};

describe('deleteItem', () => {
  silenceConsole();

  // The logic runs against the in-memory implementation of ItemStore: no database involved.
  const itemStore = new InMemoryItemStore();

  beforeAll(() => setItemStore(itemStore));
  afterAll(() => setItemStore(undefined));

  it('removes the item and resolves with null', async () => {
    const storedItem = await itemStore.create({name: 'Tape', description: 'Clear', price: 3});

    expect(await deleteItem({headers, id: storedItem.id})).toBeNull();
    expect(await itemStore.findById(storedItem.id)).toBeUndefined();
  });

  it('rejects with 404 for an unknown id', async () => {
    await assertItemNotFound(deleteItem({headers, id: UNKNOWN_ITEM_ID}));
  });
});
