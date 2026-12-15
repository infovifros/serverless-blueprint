import {randomUUID} from 'node:crypto';
import {DynamoDBClient} from '@aws-sdk/client-dynamodb';
import {DynamoDBDocumentClient} from '@aws-sdk/lib-dynamodb';
import {DynamoDBBaseModel, HandlerError} from '@vifros/aws-serverless-core';
import {StatusCodes} from 'http-status-codes';

import {ErrorMessages} from '../enums/error-messages.enum';
import {CreateItemPayload, Item, ItemStore, UpdateItemPayload} from './item.store';

/**
 * Every item lives under one partition key and is addressed by its id in the sort key:
 *
 *   PK = "ITEM"      SK = "ITEM#<id>"
 *
 * One partition keeps this example small: a single query lists everything, and it can be read
 * consistently. A table that grows large needs its partition key chosen from how it is queried
 * (per tenant, per owner, …) instead.
 */
const ITEM_PARTITION = 'ITEM';
const ITEM_ENTITY_TYPE = 'Item';

interface ItemKey {
  PK: string;
  SK: string;
}

const toItemKey = (itemId: string): ItemKey => ({PK: ITEM_PARTITION, SK: `${ITEM_PARTITION}#${itemId}`});

/** A stored record: the item plus the table's own attributes. */
type ItemRecord = Item & ItemKey & {entityType: string};

/** Drops the table's own attributes, so they never reach an API response. */
function toItem(record: ItemRecord): Item {
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    price: record.price,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

const isConditionalCheckFailure = (error: unknown): boolean =>
  error instanceof Error && error.name === 'ConditionalCheckFailedException';

/** Items in a DynamoDB table, through the base model of `@vifros/aws-serverless-core`. */
export class DynamoDbItemStore implements ItemStore {
  constructor(private readonly model: DynamoDBBaseModel) {}

  /**
   * Builds the store for the table named in `ITEMS_TABLE_NAME`.
   *
   * The client takes no explicit endpoint, region or credentials. Deployed, the Lambda runtime
   * provides them. Locally, `npm start` sets `AWS_ENDPOINT_URL`, which the AWS SDK reads by itself, so
   * the same code talks to the AWS Emulator.
   */
  static fromEnvironment(): DynamoDbItemStore {
    const tableName = process.env.ITEMS_TABLE_NAME;
    if (!tableName) {
      throw new HandlerError(ErrorMessages.ItemsTableNotConfigured, StatusCodes.INTERNAL_SERVER_ERROR);
    }

    const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
      marshallOptions: {removeUndefinedValues: true},
    });
    return new DynamoDbItemStore(new DynamoDBBaseModel(documentClient, tableName));
  }

  async findAll(): Promise<Item[]> {
    // The base model pages through every result. It always sends ExpressionAttributeNames, and
    // DynamoDB rejects an empty one, so the key attributes are written as #names here.
    const {Items: records} = await this.model.query({
      KeyConditionExpression: '#partitionKey = :partition AND begins_with(#sortKey, :prefix)',
      ExpressionAttributeNames: {'#partitionKey': 'PK', '#sortKey': 'SK'},
      ExpressionAttributeValues: {':partition': ITEM_PARTITION, ':prefix': `${ITEM_PARTITION}#`},
    });

    return (records as ItemRecord[])
      .map(toItem)
      .sort((firstItem, secondItem) => firstItem.createdAt.localeCompare(secondItem.createdAt));
  }

  async findById(itemId: string): Promise<Item | undefined> {
    const {Item: record} = await this.model.read(toItemKey(itemId), {ConsistentRead: true});
    return record ? toItem(record as ItemRecord) : undefined;
  }

  async create(payload: CreateItemPayload): Promise<Item> {
    const newItemId = randomUUID();

    // The base model stamps createdAt and updatedAt. The condition makes an id collision an error
    // instead of a silent overwrite.
    await this.model.create(
      {...toItemKey(newItemId), entityType: ITEM_ENTITY_TYPE, id: newItemId, ...payload},
      {ConditionExpression: 'attribute_not_exists(PK)'},
    );

    return (await this.findById(newItemId)) as Item;
  }

  async update(itemId: string, payload: UpdateItemPayload): Promise<Item | undefined> {
    try {
      // Without the condition DynamoDB would create the item: an update is an upsert by default.
      await this.model.update({...toItemKey(itemId), ...payload}, {ConditionExpression: 'attribute_exists(PK)'});
    } catch (error) {
      if (isConditionalCheckFailure(error)) return undefined;
      throw error;
    }

    return this.findById(itemId);
  }

  async delete(itemId: string): Promise<boolean> {
    const existingItem = await this.findById(itemId);
    if (!existingItem) return false;

    const permanently = true;
    await this.model.delete(toItemKey(itemId), permanently);
    return true;
  }
}
