import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {Item, setItemStore} from '../../../shared/store';
import {InMemoryItemStore} from '../../../shared/testing/in-memory-item.store';
import {UUID_PATTERN, buildApiEvent, invoke, silenceConsole} from '../../../shared/testing/test-helpers';
import {handler as createItemHandler} from './handler';

const validItem = {name: 'Standing Desk', description: 'Electric, 140 cm', price: 349.5};

describe('POST /v1/items', () => {
  silenceConsole();

  // The handler runs against the in-memory ItemStore; items.integration-spec.ts runs it against DynamoDB.
  const itemStore = new InMemoryItemStore();

  beforeAll(() => setItemStore(itemStore));
  afterAll(() => setItemStore(undefined));

  it('creates the item and answers 201, with the headers a real client sends', async () => {
    const {result, body} = await invoke<{data: Item}>(
      createItemHandler,
      buildApiEvent('POST', '/v1/items', {body: validItem}),
    );

    expect(result.statusCode).toBe(201);
    expect(result.headers?.['content-type']).toBe('application/json');
    expect(body.data.id).toMatch(UUID_PATTERN);
    expect(body.data.name).toBe(validItem.name);
    expect(body.data.price).toBe(validItem.price);
  });

  const invalidBodies: [string, unknown, RegExp][] = [
    ['a missing required field', {name: 'No price', description: 'x'}, /must have required property 'price'/],
    ['an unknown field', {...validItem, role: 'admin'}, /must NOT have additional properties/],
    ['a negative price', {...validItem, price: -1}, /must be >= 0/],
    ['an empty name', {...validItem, name: ''}, /must NOT have fewer than 1 characters/],
    ['a name over 120 characters', {...validItem, name: 'n'.repeat(121)}, /must NOT have more than 120 characters/],
    ['a description over 500 characters', {...validItem, description: 'd'.repeat(501)}, /more than 500 characters/],
    ['a price that is not a number', {...validItem, price: 'free'}, /must be number/],
  ];

  for (const [caseName, invalidBody, expectedError] of invalidBodies) {
    it(`answers 409 for ${caseName}`, async () => {
      const {result, body} = await invoke<string>(
        createItemHandler,
        buildApiEvent('POST', '/v1/items', {body: invalidBody}),
      );

      expect(result.statusCode).toBe(409);
      expect(body).toMatch(/^Schema Validation Errors /);
      expect(body).toMatch(expectedError);
    });
  }

  it('answers 409 when there is no body at all', async () => {
    const {result} = await invoke(createItemHandler, buildApiEvent('POST', '/v1/items'));

    expect(result.statusCode).toBe(409);
  });

  it('answers the keep-warm ping without touching the store', async () => {
    const {result} = await invoke(createItemHandler, {headers: {'X-KEEP-LAMBDA-WARN': 'BBBBBBBBBBBPPPP000'}});

    expect(result).toStrictEqual({statusCode: 200, body: ''});
  });
});
