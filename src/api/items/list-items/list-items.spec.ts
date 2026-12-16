import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {silenceConsole} from '../../../shared/testing/test-helpers';
import listItems from './list-items';

const headers = {};

describe('listItems', () => {
  silenceConsole();

  // The logic runs against the in-memory implementation of ItemStore: no database involved.
  const itemStore = new InMemoryItemStore();

  beforeAll(async () => {
    setItemStore(itemStore);
    for (const name of ['Keyboard', 'Hub', 'Stand']) {
      await itemStore.create({name, description: 'Seeded for the list tests', price: 10});
    }
  });
  afterAll(() => setItemStore(undefined));

  it('returns every item and the total when no pagination is asked for', async () => {
    const response = await listItems({headers});

    expect(response.total).toBe((await itemStore.findAll()).length);
    expect(response.data).toStrictEqual(await itemStore.findAll());
  });

  it('returns the requested page', async () => {
    const allItems = await itemStore.findAll();

    const response = await listItems({headers, page: 2, limit: 1});

    expect(response.data).toStrictEqual([allItems[1]]);
    expect(response.total).toBe(allItems.length);
  });

  it('defaults to page 1 when only limit is given', async () => {
    const response = await listItems({headers, limit: 2});

    expect(response.data).toStrictEqual((await itemStore.findAll()).slice(0, 2));
  });

  it('defaults to 20 items per page when only page is given', async () => {
    const response = await listItems({headers, page: 1});

    expect(response.data).toStrictEqual((await itemStore.findAll()).slice(0, 20));
  });

  it('returns an empty page past the end, with the real total', async () => {
    const response = await listItems({headers, page: 999, limit: 10});

    expect(response.data).toStrictEqual([]);
    expect(response.total).toBe((await itemStore.findAll()).length);
  });
});
