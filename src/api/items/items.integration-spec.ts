import {beforeAll, describe, expect, it, vi} from 'vitest';
import {DynamoDBClient} from '@aws-sdk/client-dynamodb';
import {DynamoDBDocumentClient, GetCommand} from '@aws-sdk/lib-dynamodb';

import {handler as createItemHandler} from './create-item/handler';
import {handler as deleteItemHandler} from './delete-item/handler';
import {handler as getItemHandler} from './get-item/handler';
import {handler as listItemsHandler} from './list-items/handler';
import {handler as updateItemHandler} from './update-item/handler';
import {Item, setItemStore} from '../../shared/store';
import {UNKNOWN_ITEM_ID, UUID_PATTERN, buildApiEvent, invoke, silenceConsole} from '../../shared/testing/test-helpers';

/**
 * Integration tests: the real handlers, the real `DynamoDbItemStore` and the AWS SDK, against the
 * DynamoDB API of the local AWS Emulator. Nothing is replaced by a test double.
 *
 * Run them with `npm run test:integration`, which starts the emulator, creates the resources of
 * `serverless.yml` in it and provides the environment.
 */

const endpoint = process.env.AWS_ENDPOINT_URL ?? '';
const tableName = process.env.ITEMS_TABLE_NAME ?? '';

// These tests write and delete data. They must never reach a real AWS account.
if (!/^https:\/\/127\.0\.0\.1:\d+$/.test(endpoint) || !tableName) {
  throw new Error(
    'Integration tests only run against the local AWS Emulator. Use: npm run test:integration ' +
      `(AWS_ENDPOINT_URL="${endpoint}", ITEMS_TABLE_NAME="${tableName}")`,
  );
}

const pathFor = (itemId: string): string => `/v1/items/${itemId}`;

async function createItemThroughApi(name: string, price = 10): Promise<Item> {
  const event = buildApiEvent('POST', '/v1/items', {body: {name, description: 'Integration test', price}});
  const {result, body} = await invoke<{data: Item}>(createItemHandler, event);
  expect(result.statusCode).toBe(201);
  return body.data;
}

async function deleteItemThroughApi(itemId: string): Promise<number> {
  const event = buildApiEvent('DELETE', pathFor(itemId), {pathParameters: {id: itemId}});
  return (await invoke(deleteItemHandler, event)).result.statusCode;
}

async function listItemsThroughApi(
  queryStringParameters?: Record<string, string>,
): Promise<{data: Item[]; total: number}> {
  const event = buildApiEvent('GET', '/v1/items', queryStringParameters ? {queryStringParameters} : {});
  const {result, body} = await invoke<{data: Item[]; total: number}>(listItemsHandler, event);
  expect(result.statusCode).toBe(200);
  return body;
}

describe('items API on DynamoDB (AWS Emulator)', () => {
  silenceConsole();

  beforeAll(async () => {
    setItemStore(undefined);
    for (const level of ['debug', 'info', 'warn', 'error'] as const)
      vi.spyOn(console, level).mockImplementation(() => undefined);
    // Start from an empty table, whatever an earlier run or a manual test left behind.
    for (const leftoverItem of (await listItemsThroughApi()).data) {
      await deleteItemThroughApi(leftoverItem.id);
    }
  });

  it('creates, reads, updates and deletes an item', async () => {
    const createdItem = await createItemThroughApi('Standing Desk', 349.5);
    const pathParameters = {id: createdItem.id};
    expect(createdItem.id).toMatch(UUID_PATTERN);
    expect(createdItem.price).toBe(349.5);
    expect(createdItem.createdAt).toBe(createdItem.updatedAt);

    const read = await invoke<{data: Item}>(
      getItemHandler,
      buildApiEvent('GET', pathFor(createdItem.id), {pathParameters}),
    );
    expect(read.result.statusCode).toBe(200);
    expect(read.body.data).toStrictEqual(createdItem);

    const updated = await invoke<{data: Item}>(
      updateItemHandler,
      buildApiEvent('PUT', pathFor(createdItem.id), {pathParameters, body: {price: 299}}),
    );
    expect(updated.result.statusCode).toBe(200);
    expect(updated.body.data.price).toBe(299);
    expect(updated.body.data.name).toBe('Standing Desk');
    expect(updated.body.data.createdAt).toBe(createdItem.createdAt);
    expect(updated.body.data.updatedAt >= createdItem.updatedAt).toBe(true);

    expect(await deleteItemThroughApi(createdItem.id)).toBe(204);

    const afterDelete = await invoke(getItemHandler, buildApiEvent('GET', pathFor(createdItem.id), {pathParameters}));
    expect(afterDelete.result.statusCode).toBe(404);
    expect(await deleteItemThroughApi(createdItem.id)).toBe(404);
  });

  it('stores the item under the documented key, and keeps the key out of the response', async () => {
    const createdItem = await createItemThroughApi('Keyed');

    const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
    const {Item: storedRecord} = await documentClient.send(
      new GetCommand({TableName: tableName, Key: {PK: 'ITEM', SK: `ITEM#${createdItem.id}`}}),
    );

    expect(storedRecord?.entityType).toBe('Item');
    expect(storedRecord?.name).toBe('Keyed');
    expect(Object.keys(createdItem).sort()).toStrictEqual([
      'createdAt',
      'description',
      'id',
      'name',
      'price',
      'updatedAt',
    ]);
    await deleteItemThroughApi(createdItem.id);
  });

  it('lists oldest first, with the total, and paginates', async () => {
    const createdItems: Item[] = [];
    for (const name of ['First', 'Second', 'Third']) {
      createdItems.push(await createItemThroughApi(name));
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const fullList = await listItemsThroughApi();
    expect(fullList.total).toBe(3);
    expect(fullList.data).toStrictEqual(createdItems);

    const secondPage = await listItemsThroughApi({page: '2', limit: '2'});
    expect(secondPage.total).toBe(3);
    expect(secondPage.data).toStrictEqual([createdItems[2]]);

    for (const createdItem of createdItems) await deleteItemThroughApi(createdItem.id);
  });

  it('answers 404 when updating an unknown id, and does not create the item', async () => {
    const pathParameters = {id: UNKNOWN_ITEM_ID};

    const {result} = await invoke(
      updateItemHandler,
      buildApiEvent('PUT', pathFor(UNKNOWN_ITEM_ID), {pathParameters, body: {price: 1}}),
    );

    expect(result.statusCode).toBe(404);
    expect((await listItemsThroughApi()).total).toBe(0);
  });

  it('rejects an invalid body before anything is written', async () => {
    const {result} = await invoke(
      createItemHandler,
      buildApiEvent('POST', '/v1/items', {body: {name: 'No price', description: 'x'}}),
    );

    expect(result.statusCode).toBe(409);
    expect((await listItemsThroughApi()).total).toBe(0);
  });
});
