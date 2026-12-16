import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {silenceConsole} from '../../../shared/testing/test-helpers';
import createItem from './create-item';

const headers = {};

describe('createItem', () => {
  silenceConsole();

  // The logic runs against the in-memory implementation of ItemStore: no database involved.
  const itemStore = new InMemoryItemStore();

  beforeAll(() => setItemStore(itemStore));
  afterAll(() => setItemStore(undefined));

  it('stores the item and returns it under data', async () => {
    const response = await createItem({headers, name: 'Desk Lamp', description: 'LED', price: 35});

    expect(response.data.name).toBe('Desk Lamp');
    expect(response.data.description).toBe('LED');
    expect(response.data.price).toBe(35);
    expect(await itemStore.findById(response.data.id)).toStrictEqual(response.data);
  });

  it('does not copy unknown request fields into the stored item', async () => {
    const requestWithExtras = {headers, name: 'Pen', description: 'Blue', price: 1, role: 'admin'};

    const response = await createItem(requestWithExtras);

    expect('role' in response.data).toBe(false);
    expect('headers' in response.data).toBe(false);
  });
});
