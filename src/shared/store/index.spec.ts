import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {HandlerError} from '@vifros/aws-serverless-core';

import {getItemStore, setItemStore} from './index';
import {DynamoDbItemStore} from './dynamodb-item.store';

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

    expect(itemStore).toBeInstanceOf(DynamoDbItemStore);
    expect(getItemStore()).toBe(itemStore);
  });

  it('fails with a clear 500 when ITEMS_TABLE_NAME is not set', () => {
    delete process.env.ITEMS_TABLE_NAME;

    expect(getItemStore).toThrow(HandlerError);
    expect(getItemStore).toThrow(
      expect.objectContaining({message: expect.stringMatching(/ITEMS_TABLE_NAME is not set/), statusCode: 500}),
    );
  });
});
