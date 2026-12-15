import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';
import {DynamoDBDocumentClient} from '@aws-sdk/lib-dynamodb';
import {DynamoDBBaseModel, HandlerError} from '@vifros/aws-serverless-core';

import {getItemStore, setItemStore} from '../src/shared/store';
import {DynamoDbItemStore} from '../src/shared/store/dynamodb-item.store';
import {UNKNOWN_ITEM_ID, UUID_PATTERN, silenceConsole} from './helpers';

type StoredRecord = Record<string, unknown>;

interface SentCommand {
  name: string;
  input: Record<string, unknown> & {
    Key?: {PK: string; SK: string};
    Item?: StoredRecord & {PK: string; SK: string};
    ConditionExpression?: string;
    ExpressionAttributeNames?: Record<string, string>;
    ExpressionAttributeValues?: Record<string, unknown>;
  };
}

/**
 * A document client that keeps records in a `Map` and applies the few DynamoDB rules the store relies
 * on (conditions, key lookup, prefix query). It also records every command, so the tests can assert on
 * what was sent. `test/integration/` runs the same store against a real DynamoDB API (AWS Emulator).
 */
class FakeDocumentClient {
  readonly records = new Map<string, StoredRecord>();
  readonly sent: SentCommand[] = [];

  async send(command: {constructor: {name: string}; input: SentCommand['input']}): Promise<Record<string, unknown>> {
    const name = command.constructor.name;
    const {input} = command;
    this.sent.push({name, input});

    const keyOf = (key: {PK: string; SK: string}): string => `${key.PK}|${key.SK}`;
    const conditionFailed = (): Error =>
      Object.assign(new Error('The conditional request failed'), {name: 'ConditionalCheckFailedException'});

    switch (name) {
      case 'PutCommand': {
        const item = input.Item as StoredRecord & {PK: string; SK: string};
        if (input.ConditionExpression === 'attribute_not_exists(PK)' && this.records.has(keyOf(item))) {
          throw conditionFailed();
        }
        this.records.set(keyOf(item), item);
        return {};
      }
      case 'GetCommand':
        return {Item: this.records.get(keyOf(input.Key as {PK: string; SK: string}))};
      case 'UpdateCommand': {
        const key = input.Key as {PK: string; SK: string};
        const existingRecord = this.records.get(keyOf(key));
        if (input.ConditionExpression === 'attribute_exists(PK)' && !existingRecord) throw conditionFailed();
        const updatedRecord: StoredRecord = {...key, ...existingRecord};
        for (const [placeholder, attributeName] of Object.entries(input.ExpressionAttributeNames ?? {})) {
          const valuePlaceholder = placeholder.replace('#attrName', ':val');
          updatedRecord[attributeName] = input.ExpressionAttributeValues?.[valuePlaceholder];
        }
        this.records.set(keyOf(key), updatedRecord);
        return {};
      }
      case 'QueryCommand': {
        const values = input.ExpressionAttributeValues as {':partition': string; ':prefix': string};
        const items = [...this.records.values()].filter(
          (record) => record.PK === values[':partition'] && String(record.SK).startsWith(values[':prefix']),
        );
        return {Items: items};
      }
      case 'DeleteCommand':
        this.records.delete(keyOf(input.Key as {PK: string; SK: string}));
        return {};
      default:
        throw new Error(`FakeDocumentClient does not handle ${name}`);
    }
  }
}

function buildStore(): {store: DynamoDbItemStore; client: FakeDocumentClient} {
  const client = new FakeDocumentClient();
  const model = new DynamoDBBaseModel(client as unknown as DynamoDBDocumentClient, 'items-table');
  return {store: new DynamoDbItemStore(model), client};
}

const pause = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));

describe('DynamoDbItemStore', () => {
  silenceConsole();

  it('creates the item under PK "ITEM" / SK "ITEM#<id>", and refuses to overwrite an existing key', async () => {
    const {store, client} = buildStore();

    const createdItem = await store.create({name: 'Webcam', description: '1080p', price: 59});

    assert.match(createdItem.id, UUID_PATTERN);
    const putCommand = client.sent.find((command) => command.name === 'PutCommand');
    assert.equal(putCommand?.input.TableName, 'items-table');
    assert.equal(putCommand?.input.ConditionExpression, 'attribute_not_exists(PK)');
    assert.equal(putCommand?.input.Item?.PK, 'ITEM');
    assert.equal(putCommand?.input.Item?.SK, `ITEM#${createdItem.id}`);
    assert.equal(putCommand?.input.Item?.entityType, 'Item');
  });

  it('returns only the API fields: the table attributes never leave the store', async () => {
    const {store} = buildStore();

    const createdItem = await store.create({name: 'Webcam', description: '1080p', price: 59});

    assert.deepEqual(Object.keys(createdItem).sort(), ['createdAt', 'description', 'id', 'name', 'price', 'updatedAt']);
    assert.equal(createdItem.createdAt, createdItem.updatedAt);
    assert.ok(!Number.isNaN(Date.parse(createdItem.createdAt)));
    assert.deepEqual(await store.findById(createdItem.id), createdItem);
  });

  it('reads an item consistently, and returns undefined for an unknown id', async () => {
    const {store, client} = buildStore();

    assert.equal(await store.findById(UNKNOWN_ITEM_ID), undefined);

    const getCommand = client.sent.find((command) => command.name === 'GetCommand');
    assert.deepEqual(getCommand?.input.Key, {PK: 'ITEM', SK: `ITEM#${UNKNOWN_ITEM_ID}`});
    assert.equal(getCommand?.input.ConsistentRead, true);
  });

  it('lists every item oldest first', async () => {
    const {store, client} = buildStore();
    const firstItem = await store.create({name: 'First', description: 'one', price: 1});
    await pause(5);
    const secondItem = await store.create({name: 'Second', description: 'two', price: 2});
    await pause(5);
    const thirdItem = await store.create({name: 'Third', description: 'three', price: 3});

    assert.deepEqual(await store.findAll(), [firstItem, secondItem, thirdItem]);

    // DynamoDB rejects a query whose ExpressionAttributeNames is empty.
    const queryCommand = client.sent.find((command) => command.name === 'QueryCommand');
    assert.deepEqual(queryCommand?.input.ExpressionAttributeNames, {'#partitionKey': 'PK', '#sortKey': 'SK'});
  });

  it('updates only the given fields, keeps id and createdAt, and moves updatedAt', async () => {
    const {store} = buildStore();
    const createdItem = await store.create({name: 'Mouse', description: 'Wireless', price: 25});
    await pause(5);

    const updatedItem = await store.update(createdItem.id, {price: 30});

    assert.ok(updatedItem);
    assert.equal(updatedItem.price, 30);
    assert.equal(updatedItem.name, 'Mouse');
    assert.equal(updatedItem.description, 'Wireless');
    assert.equal(updatedItem.id, createdItem.id);
    assert.equal(updatedItem.createdAt, createdItem.createdAt);
    assert.ok(updatedItem.updatedAt > createdItem.updatedAt);
  });

  it('does not create an item when updating an unknown id', async () => {
    const {store, client} = buildStore();

    assert.equal(await store.update(UNKNOWN_ITEM_ID, {price: 1}), undefined);

    const updateCommand = client.sent.find((command) => command.name === 'UpdateCommand');
    assert.equal(updateCommand?.input.ConditionExpression, 'attribute_exists(PK)');
    assert.equal(client.records.size, 0);
  });

  it('lets an unexpected DynamoDB error through instead of reporting "not found"', async () => {
    const {store, client} = buildStore();
    client.send = async () => {
      throw Object.assign(new Error('Rate exceeded'), {name: 'ProvisionedThroughputExceededException'});
    };

    await assert.rejects(store.update(UNKNOWN_ITEM_ID, {price: 1}), /Rate exceeded/);
  });

  it('deletes an item for good, once, and reports whether it existed', async () => {
    const {store, client} = buildStore();
    const createdItem = await store.create({name: 'Cable', description: 'USB-C', price: 9});

    assert.equal(await store.delete(createdItem.id), true);
    assert.equal(client.records.size, 0);
    assert.equal(await store.findById(createdItem.id), undefined);
    assert.equal(await store.delete(createdItem.id), false);
  });
});

describe('getItemStore', () => {
  const originalTableName = process.env.ITEMS_TABLE_NAME;

  beforeEach(() => setItemStore(undefined));

  afterEach(() => {
    setItemStore(undefined);
    if (originalTableName === undefined) delete process.env.ITEMS_TABLE_NAME;
    else process.env.ITEMS_TABLE_NAME = originalTableName;
  });

  it('builds the DynamoDB store once and reuses it', () => {
    process.env.ITEMS_TABLE_NAME = 'items-table';

    const itemStore = getItemStore();

    assert.ok(itemStore instanceof DynamoDbItemStore);
    assert.equal(getItemStore(), itemStore);
  });

  it('fails with a clear 500 when ITEMS_TABLE_NAME is not set', () => {
    delete process.env.ITEMS_TABLE_NAME;

    assert.throws(getItemStore, (error: unknown) => {
      assert.ok(error instanceof HandlerError);
      assert.match(error.message, /ITEMS_TABLE_NAME is not set/);
      assert.equal(error.statusCode, 500);
      return true;
    });
  });
});
