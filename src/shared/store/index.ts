import {DynamoDbItemStore} from './dynamodb-item.store';
import {ItemStore} from './item.store';

export type {CreateItemPayload, Item, ItemStore, UpdateItemPayload} from './item.store';

let activeItemStore: ItemStore | undefined;

/**
 * The store the business logic uses. Built on first use and kept for the lifetime of the Lambda
 * container, so the DynamoDB client and its connections are reused across invocations.
 *
 * It is created here, on first use, and not when the module loads: a handler that needs configuration
 * while loading fails to initialise in Lambda.
 *
 * @example
 * import {getItemStore} from '../../../shared/store';
 * const allItems = await getItemStore().findAll();
 */
export function getItemStore(): ItemStore {
  activeItemStore ??= DynamoDbItemStore.fromEnvironment();
  return activeItemStore;
}

/** Replaces the store. For tests: pass an in-memory implementation, or `undefined` to reset. */
export function setItemStore(itemStore: ItemStore | undefined): void {
  activeItemStore = itemStore;
}
