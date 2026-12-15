import assert from 'node:assert/strict';
import {after, before, describe, it} from 'node:test';
import {HandlerError} from '@vifros/aws-serverless-core';

import createItem from '../src/api/items/create-item/create-item';
import deleteItem from '../src/api/items/delete-item/delete-item';
import getItem from '../src/api/items/get-item/get-item';
import listItems from '../src/api/items/list-items/list-items';
import updateItem from '../src/api/items/update-item/update-item';
import {setItemStore} from '../src/shared/store';
import {UNKNOWN_ITEM_ID, silenceConsole} from './helpers';
import {InMemoryItemStore} from './in-memory-item.store';

const headers = {};

/** Asserts that a promise rejects with the 404 the items API uses, without raising an SNS alert. */
async function assertItemNotFound(operation: Promise<unknown>): Promise<void> {
  await assert.rejects(operation, (error: unknown) => {
    assert.ok(error instanceof HandlerError);
    assert.equal(error.message, 'Item not found');
    assert.equal(error.statusCode, 404);
    assert.equal(error.alertFlag, false);
    return true;
  });
}

describe('items business logic', () => {
  silenceConsole();

  // The logic is tested against the in-memory implementation of ItemStore: no database involved.
  const itemStore = new InMemoryItemStore();

  before(async () => {
    setItemStore(itemStore);
    for (const name of ['Keyboard', 'Hub', 'Stand']) {
      await itemStore.create({name, description: 'Seeded for the list tests', price: 10});
    }
  });

  after(() => setItemStore(undefined));

  describe('createItem', () => {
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

  describe('getItem', () => {
    it('returns the item under data', async () => {
      const storedItem = await itemStore.create({name: 'Notebook', description: 'A5', price: 4});

      assert.deepEqual(await getItem({headers, id: storedItem.id}), {data: storedItem});
    });

    it('rejects with 404 for an unknown id', async () => {
      await assertItemNotFound(getItem({headers, id: UNKNOWN_ITEM_ID}));
    });
  });

  describe('listItems', () => {
    it('returns every item and the total when no pagination is asked for', async () => {
      const response = await listItems({headers});

      assert.equal(response.total, (await itemStore.findAll()).length);
      assert.deepEqual(response.data, await itemStore.findAll());
    });

    it('returns the requested page', async () => {
      const allItems = await itemStore.findAll();

      const response = await listItems({headers, page: 2, limit: 1});

      assert.deepEqual(response.data, [allItems[1]]);
      assert.equal(response.total, allItems.length);
    });

    it('defaults to page 1 when only limit is given', async () => {
      const response = await listItems({headers, limit: 2});

      assert.deepEqual(response.data, (await itemStore.findAll()).slice(0, 2));
    });

    it('defaults to 20 items per page when only page is given', async () => {
      const response = await listItems({headers, page: 1});

      assert.deepEqual(response.data, (await itemStore.findAll()).slice(0, 20));
    });

    it('returns an empty page past the end, with the real total', async () => {
      const response = await listItems({headers, page: 999, limit: 10});

      assert.deepEqual(response.data, []);
      assert.equal(response.total, (await itemStore.findAll()).length);
    });
  });

  describe('updateItem', () => {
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

  describe('deleteItem', () => {
    it('removes the item and resolves with null', async () => {
      const storedItem = await itemStore.create({name: 'Tape', description: 'Clear', price: 3});

      assert.equal(await deleteItem({headers, id: storedItem.id}), null);
      assert.equal(await itemStore.findById(storedItem.id), undefined);
    });

    it('rejects with 404 for an unknown id', async () => {
      await assertItemNotFound(deleteItem({headers, id: UNKNOWN_ITEM_ID}));
    });
  });
});
