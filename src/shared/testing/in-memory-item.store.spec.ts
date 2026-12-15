import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {InMemoryItemStore} from './in-memory-item.store';
import {UNKNOWN_ITEM_ID, UUID_PATTERN} from './test-helpers';

describe('InMemoryItemStore (the test double for ItemStore)', () => {
  const itemStore = new InMemoryItemStore();

  it('creates an item with a UUID and equal timestamps, and finds it by id', async () => {
    const createdItem = await itemStore.create({name: 'Webcam', description: '1080p', price: 59});

    assert.match(createdItem.id, UUID_PATTERN);
    assert.equal(createdItem.createdAt, createdItem.updatedAt);
    assert.ok(!Number.isNaN(Date.parse(createdItem.createdAt)));
    assert.deepEqual(await itemStore.findById(createdItem.id), createdItem);
  });

  it('gives every item a different id', async () => {
    const firstItem = await itemStore.create({name: 'First', description: 'one', price: 1});
    const secondItem = await itemStore.create({name: 'Second', description: 'two', price: 2});

    assert.notEqual(firstItem.id, secondItem.id);
  });

  it('lists items oldest first', async () => {
    const createdTimestamps = (await itemStore.findAll()).map((storedItem) => Date.parse(storedItem.createdAt));

    assert.deepEqual(
      createdTimestamps,
      [...createdTimestamps].sort((first, second) => first - second),
    );
  });

  it('updates only the given fields and keeps id and createdAt', async () => {
    const createdItem = await itemStore.create({name: 'Mouse', description: 'Wireless', price: 25});

    const updatedItem = await itemStore.update(createdItem.id, {price: 30});

    assert.ok(updatedItem);
    assert.equal(updatedItem.price, 30);
    assert.equal(updatedItem.name, 'Mouse');
    assert.equal(updatedItem.description, 'Wireless');
    assert.equal(updatedItem.id, createdItem.id);
    assert.equal(updatedItem.createdAt, createdItem.createdAt);
    assert.deepEqual(await itemStore.findById(createdItem.id), updatedItem);
  });

  it('returns undefined when updating or reading an unknown id', async () => {
    assert.equal(await itemStore.update(UNKNOWN_ITEM_ID, {price: 1}), undefined);
    assert.equal(await itemStore.findById(UNKNOWN_ITEM_ID), undefined);
  });

  it('deletes an item once and reports whether it existed', async () => {
    const createdItem = await itemStore.create({name: 'Cable', description: 'USB-C', price: 9});

    assert.equal(await itemStore.delete(createdItem.id), true);
    assert.equal(await itemStore.findById(createdItem.id), undefined);
    assert.equal(await itemStore.delete(createdItem.id), false);
  });
});
