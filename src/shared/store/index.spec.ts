import assert from 'node:assert/strict';
import {afterEach, beforeEach, describe, it} from 'node:test';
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
