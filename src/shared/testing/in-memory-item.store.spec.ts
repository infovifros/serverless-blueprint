import {describe, expect, it} from 'vitest';

import {InMemoryItemStore} from './in-memory-item.store';
import {UNKNOWN_ITEM_ID, UUID_PATTERN} from './test-helpers';

describe('InMemoryItemStore (the test double for ItemStore)', () => {
  const itemStore = new InMemoryItemStore();

  it('creates an item with a UUID and equal timestamps, and finds it by id', async () => {
    const createdItem = await itemStore.create({name: 'Webcam', description: '1080p', price: 59});

    expect(createdItem.id).toMatch(UUID_PATTERN);
    expect(createdItem.createdAt).toBe(createdItem.updatedAt);
    expect(Date.parse(createdItem.createdAt)).not.toBeNaN();
    expect(await itemStore.findById(createdItem.id)).toStrictEqual(createdItem);
  });

  it('gives every item a different id', async () => {
    const firstItem = await itemStore.create({name: 'First', description: 'one', price: 1});
    const secondItem = await itemStore.create({name: 'Second', description: 'two', price: 2});

    expect(firstItem.id).not.toBe(secondItem.id);
  });

  it('lists items oldest first', async () => {
    const createdTimestamps = (await itemStore.findAll()).map((storedItem) => Date.parse(storedItem.createdAt));

    expect(createdTimestamps).toStrictEqual([...createdTimestamps].sort((first, second) => first - second));
  });

  it('updates only the given fields and keeps id and createdAt', async () => {
    const createdItem = await itemStore.create({name: 'Mouse', description: 'Wireless', price: 25});

    const updatedItem = await itemStore.update(createdItem.id, {price: 30});

    expect(updatedItem?.price).toBe(30);
    expect(updatedItem?.name).toBe('Mouse');
    expect(updatedItem?.description).toBe('Wireless');
    expect(updatedItem?.id).toBe(createdItem.id);
    expect(updatedItem?.createdAt).toBe(createdItem.createdAt);
    expect(await itemStore.findById(createdItem.id)).toStrictEqual(updatedItem);
  });

  it('returns undefined when updating or reading an unknown id', async () => {
    expect(await itemStore.update(UNKNOWN_ITEM_ID, {price: 1})).toBeUndefined();
    expect(await itemStore.findById(UNKNOWN_ITEM_ID)).toBeUndefined();
  });

  it('deletes an item once and reports whether it existed', async () => {
    const createdItem = await itemStore.create({name: 'Cable', description: 'USB-C', price: 9});

    expect(await itemStore.delete(createdItem.id)).toBe(true);
    expect(await itemStore.findById(createdItem.id)).toBeUndefined();
    expect(await itemStore.delete(createdItem.id)).toBe(false);
  });
});
