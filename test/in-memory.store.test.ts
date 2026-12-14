import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {itemStore} from '../src/shared/store/in-memory.store';
import {UNKNOWN_ITEM_ID, UUID_PATTERN} from './helpers';

describe('itemStore', () => {
  it('starts with the three demo items', () => {
    const seededNames = itemStore.findAll().map((storedItem) => storedItem.name);

    for (const expectedName of ['Mechanical Keyboard', 'USB-C Hub', 'Monitor Stand']) {
      assert.ok(seededNames.includes(expectedName), `${expectedName} is seeded`);
    }
  });

  it('creates an item with a UUID and equal timestamps, and finds it by id', () => {
    const createdItem = itemStore.create({name: 'Webcam', description: '1080p', price: 59});

    assert.match(createdItem.id, UUID_PATTERN);
    assert.equal(createdItem.createdAt, createdItem.updatedAt);
    assert.ok(!Number.isNaN(Date.parse(createdItem.createdAt)));
    assert.deepEqual(itemStore.findById(createdItem.id), createdItem);
  });

  it('gives every item a different id', () => {
    const firstItem = itemStore.create({name: 'First', description: 'one', price: 1});
    const secondItem = itemStore.create({name: 'Second', description: 'two', price: 2});

    assert.notEqual(firstItem.id, secondItem.id);
  });

  it('lists items oldest first', () => {
    const createdTimestamps = itemStore.findAll().map((storedItem) => Date.parse(storedItem.createdAt));

    assert.deepEqual(
      createdTimestamps,
      [...createdTimestamps].sort((first, second) => first - second),
    );
  });

  it('updates only the given fields and keeps id and createdAt', () => {
    const createdItem = itemStore.create({name: 'Mouse', description: 'Wireless', price: 25});

    const updatedItem = itemStore.update(createdItem.id, {price: 30});

    assert.ok(updatedItem);
    assert.equal(updatedItem.price, 30);
    assert.equal(updatedItem.name, 'Mouse');
    assert.equal(updatedItem.description, 'Wireless');
    assert.equal(updatedItem.id, createdItem.id);
    assert.equal(updatedItem.createdAt, createdItem.createdAt);
    assert.deepEqual(itemStore.findById(createdItem.id), updatedItem);
  });

  it('returns undefined when updating or reading an unknown id', () => {
    assert.equal(itemStore.update(UNKNOWN_ITEM_ID, {price: 1}), undefined);
    assert.equal(itemStore.findById(UNKNOWN_ITEM_ID), undefined);
  });

  it('deletes an item once and reports whether it existed', () => {
    const createdItem = itemStore.create({name: 'Cable', description: 'USB-C', price: 9});

    assert.equal(itemStore.delete(createdItem.id), true);
    assert.equal(itemStore.findById(createdItem.id), undefined);
    assert.equal(itemStore.delete(createdItem.id), false);
  });
});
