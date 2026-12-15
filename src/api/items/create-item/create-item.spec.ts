import assert from 'node:assert/strict';
import {after, before, describe, it} from 'node:test';

import {setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {silenceConsole} from '../../../shared/testing/test-helpers';
import createItem from './create-item';

const headers = {};

describe('createItem', () => {
  silenceConsole();

  // The logic runs against the in-memory implementation of ItemStore: no database involved.
  const itemStore = new InMemoryItemStore();

  before(() => setItemStore(itemStore));
  after(() => setItemStore(undefined));

  it('stores the item and returns it under data', async () => {
    const response = await createItem({headers, name: 'Desk Lamp', description: 'LED', price: 35});

    assert.equal(response.data.name, 'Desk Lamp');
    assert.equal(response.data.description, 'LED');
    assert.equal(response.data.price, 35);
    assert.deepEqual(await itemStore.findById(response.data.id), response.data);
  });

  it('does not copy unknown request fields into the stored item', async () => {
    const requestWithExtras = {headers, name: 'Pen', description: 'Blue', price: 1, role: 'admin'};

    const response = await createItem(requestWithExtras);

    assert.equal('role' in response.data, false);
    assert.equal('headers' in response.data, false);
  });
});
