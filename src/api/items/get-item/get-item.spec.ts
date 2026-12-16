import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {UNKNOWN_ITEM_ID, assertItemNotFound, silenceConsole} from '../../../shared/testing/test-helpers';
import getItem from './get-item';

const headers = {};

describe('getItem', () => {
  silenceConsole();

  // The logic runs against the in-memory implementation of ItemStore: no database involved.
  const itemStore = new InMemoryItemStore();

  beforeAll(() => setItemStore(itemStore));
  afterAll(() => setItemStore(undefined));

  it('returns the item under data', async () => {
    const storedItem = await itemStore.create({name: 'Notebook', description: 'A5', price: 4});

    expect(await getItem({headers, id: storedItem.id})).toStrictEqual({data: storedItem});
  });

  it('rejects with 404 for an unknown id', async () => {
    await assertItemNotFound(getItem({headers, id: UNKNOWN_ITEM_ID}));
  });
});
