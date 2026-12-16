import {describe, expect, it} from 'vitest';
import {DynamoDBDocumentClient} from '@aws-sdk/lib-dynamodb';
import {DynamoDBBaseModel} from '@vifros/aws-serverless-core';

import {DynamoDbItemStore} from './dynamodb-item.store';
import {UNKNOWN_ITEM_ID, UUID_PATTERN, silenceConsole} from '../testing/test-helpers';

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
 * what was sent. `src/api/items/items.integration-spec.ts` runs the same store against a real DynamoDB API (AWS Emulator).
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

    expect(createdItem.id).toMatch(UUID_PATTERN);
    const putCommand = client.sent.find((command) => command.name === 'PutCommand');
    expect(putCommand?.input.TableName).toBe('items-table');
    expect(putCommand?.input.ConditionExpression).toBe('attribute_not_exists(PK)');
    expect(putCommand?.input.Item?.PK).toBe('ITEM');
    expect(putCommand?.input.Item?.SK).toBe(`ITEM#${createdItem.id}`);
    expect(putCommand?.input.Item?.entityType).toBe('Item');
  });

  it('returns only the API fields: the table attributes never leave the store', async () => {
    const {store} = buildStore();

    const createdItem = await store.create({name: 'Webcam', description: '1080p', price: 59});

    expect(Object.keys(createdItem).sort()).toStrictEqual([
      'createdAt',
      'description',
      'id',
      'name',
      'price',
      'updatedAt',
    ]);
    expect(createdItem.createdAt).toBe(createdItem.updatedAt);
    expect(Date.parse(createdItem.createdAt)).not.toBeNaN();
    expect(await store.findById(createdItem.id)).toStrictEqual(createdItem);
  });

  it('reads an item consistently, and returns undefined for an unknown id', async () => {
    const {store, client} = buildStore();

    expect(await store.findById(UNKNOWN_ITEM_ID)).toBeUndefined();

    const getCommand = client.sent.find((command) => command.name === 'GetCommand');
    expect(getCommand?.input.Key).toStrictEqual({PK: 'ITEM', SK: `ITEM#${UNKNOWN_ITEM_ID}`});
    expect(getCommand?.input.ConsistentRead).toBe(true);
  });

  it('lists every item oldest first', async () => {
    const {store, client} = buildStore();
    const firstItem = await store.create({name: 'First', description: 'one', price: 1});
    await pause(5);
    const secondItem = await store.create({name: 'Second', description: 'two', price: 2});
    await pause(5);
    const thirdItem = await store.create({name: 'Third', description: 'three', price: 3});

    expect(await store.findAll()).toStrictEqual([firstItem, secondItem, thirdItem]);

    // The key condition uses #name placeholders, safe from DynamoDB reserved words.
    const queryCommand = client.sent.find((command) => command.name === 'QueryCommand');
    expect(queryCommand?.input.ExpressionAttributeNames).toStrictEqual({'#partitionKey': 'PK', '#sortKey': 'SK'});
  });

  it('updates only the given fields, keeps id and createdAt, and moves updatedAt', async () => {
    const {store} = buildStore();
    const createdItem = await store.create({name: 'Mouse', description: 'Wireless', price: 25});
    await pause(5);

    const updatedItem = await store.update(createdItem.id, {price: 30});

    expect(updatedItem?.price).toBe(30);
    expect(updatedItem?.name).toBe('Mouse');
    expect(updatedItem?.description).toBe('Wireless');
    expect(updatedItem?.id).toBe(createdItem.id);
    expect(updatedItem?.createdAt).toBe(createdItem.createdAt);
    expect(Date.parse(updatedItem?.updatedAt ?? '')).toBeGreaterThan(Date.parse(createdItem.updatedAt));
  });

  it('does not create an item when updating an unknown id', async () => {
    const {store, client} = buildStore();

    expect(await store.update(UNKNOWN_ITEM_ID, {price: 1})).toBeUndefined();

    const updateCommand = client.sent.find((command) => command.name === 'UpdateCommand');
    expect(updateCommand?.input.ConditionExpression).toBe('attribute_exists(PK)');
    expect(client.records.size).toBe(0);
  });

  it('lets an unexpected DynamoDB error through instead of reporting "not found"', async () => {
    const {store, client} = buildStore();
    client.send = async () => {
      throw Object.assign(new Error('Rate exceeded'), {name: 'ProvisionedThroughputExceededException'});
    };

    await expect(store.update(UNKNOWN_ITEM_ID, {price: 1})).rejects.toThrow(/Rate exceeded/);
  });

  it('deletes an item for good, once, and reports whether it existed', async () => {
    const {store, client} = buildStore();
    const createdItem = await store.create({name: 'Cable', description: 'USB-C', price: 9});

    expect(await store.delete(createdItem.id)).toBe(true);
    expect(client.records.size).toBe(0);
    expect(await store.findById(createdItem.id)).toBeUndefined();
    expect(await store.delete(createdItem.id)).toBe(false);
  });
});
