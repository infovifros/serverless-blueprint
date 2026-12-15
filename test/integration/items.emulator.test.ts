import assert from 'node:assert/strict';
import {before, describe, it, mock} from 'node:test';
import {DynamoDBClient} from '@aws-sdk/client-dynamodb';
import {DynamoDBDocumentClient, GetCommand} from '@aws-sdk/lib-dynamodb';

import {handler as createItemHandler} from '../../src/api/items/create-item/handler';
import {handler as deleteItemHandler} from '../../src/api/items/delete-item/handler';
import {handler as getItemHandler} from '../../src/api/items/get-item/handler';
import {handler as listItemsHandler} from '../../src/api/items/list-items/handler';
import {handler as updateItemHandler} from '../../src/api/items/update-item/handler';
import {Item, setItemStore} from '../../src/shared/store';
import {UNKNOWN_ITEM_ID, UUID_PATTERN, buildApiEvent, invoke, silenceConsole} from '../helpers';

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
  assert.equal(result.statusCode, 201);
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
  assert.equal(result.statusCode, 200);
  return body;
}

describe('items API on DynamoDB (AWS Emulator)', () => {
  silenceConsole();

  before(async () => {
    setItemStore(undefined);
    for (const level of ['debug', 'info', 'warn', 'error'] as const) mock.method(console, level, () => undefined);
    // Start from an empty table, whatever an earlier run or a manual test left behind.
    for (const leftoverItem of (await listItemsThroughApi()).data) {
      await deleteItemThroughApi(leftoverItem.id);
    }
  });

  it('creates, reads, updates and deletes an item', async () => {
    const createdItem = await createItemThroughApi('Standing Desk', 349.5);
    const pathParameters = {id: createdItem.id};
    assert.match(createdItem.id, UUID_PATTERN);
    assert.equal(createdItem.price, 349.5);
    assert.equal(createdItem.createdAt, createdItem.updatedAt);

    const read = await invoke<{data: Item}>(
      getItemHandler,
      buildApiEvent('GET', pathFor(createdItem.id), {pathParameters}),
    );
    assert.equal(read.result.statusCode, 200);
    assert.deepEqual(read.body.data, createdItem);

    const updated = await invoke<{data: Item}>(
      updateItemHandler,
      buildApiEvent('PUT', pathFor(createdItem.id), {pathParameters, body: {price: 299}}),
    );
    assert.equal(updated.result.statusCode, 200);
    assert.equal(updated.body.data.price, 299);
    assert.equal(updated.body.data.name, 'Standing Desk');
    assert.equal(updated.body.data.createdAt, createdItem.createdAt);
    assert.ok(updated.body.data.updatedAt >= createdItem.updatedAt);

    assert.equal(await deleteItemThroughApi(createdItem.id), 204);

    const afterDelete = await invoke(getItemHandler, buildApiEvent('GET', pathFor(createdItem.id), {pathParameters}));
    assert.equal(afterDelete.result.statusCode, 404);
    assert.equal(await deleteItemThroughApi(createdItem.id), 404);
  });

  it('stores the item under the documented key, and keeps the key out of the response', async () => {
    const createdItem = await createItemThroughApi('Keyed');

    const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
    const {Item: storedRecord} = await documentClient.send(
      new GetCommand({TableName: tableName, Key: {PK: 'ITEM', SK: `ITEM#${createdItem.id}`}}),
    );

    assert.equal(storedRecord?.entityType, 'Item');
    assert.equal(storedRecord?.name, 'Keyed');
    assert.deepEqual(Object.keys(createdItem).sort(), ['createdAt', 'description', 'id', 'name', 'price', 'updatedAt']);
    await deleteItemThroughApi(createdItem.id);
  });

  it('lists oldest first, with the total, and paginates', async () => {
    const createdItems: Item[] = [];
    for (const name of ['First', 'Second', 'Third']) {
      createdItems.push(await createItemThroughApi(name));
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    const fullList = await listItemsThroughApi();
    assert.equal(fullList.total, 3);
    assert.deepEqual(fullList.data, createdItems);

    const secondPage = await listItemsThroughApi({page: '2', limit: '2'});
    assert.equal(secondPage.total, 3);
    assert.deepEqual(secondPage.data, [createdItems[2]]);

    for (const createdItem of createdItems) await deleteItemThroughApi(createdItem.id);
  });

  it('answers 404 when updating an unknown id, and does not create the item', async () => {
    const pathParameters = {id: UNKNOWN_ITEM_ID};

    const {result} = await invoke(
      updateItemHandler,
      buildApiEvent('PUT', pathFor(UNKNOWN_ITEM_ID), {pathParameters, body: {price: 1}}),
    );

    assert.equal(result.statusCode, 404);
    assert.equal((await listItemsThroughApi()).total, 0);
  });

  it('rejects an invalid body before anything is written', async () => {
    const {result} = await invoke(
      createItemHandler,
      buildApiEvent('POST', '/v1/items', {body: {name: 'No price', description: 'x'}}),
    );

    assert.equal(result.statusCode, 409);
    assert.equal((await listItemsThroughApi()).total, 0);
  });
});
