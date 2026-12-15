import {randomUUID} from 'node:crypto';

import {CreateItemPayload, Item, ItemStore, UpdateItemPayload} from '../src/shared/store';

// ─── In-memory store ──────────────────────────────────────────────────────────

/**
 * In-memory implementation of `ItemStore`, backed by a `Map`.
 *
 * It is the test double for the unit tests: they exercise the business logic and the handlers without
 * a database. The API itself always runs on `DynamoDbItemStore`.
 */
export class InMemoryItemStore implements ItemStore {
  private readonly items: Map<string, Item>;

  constructor() {
    this.items = new Map();
  }

  // ── Public API ─────────────────────────────────────────────────────────────

  /** Returns all items as an array, ordered by creation date (oldest first). */
  async findAll(): Promise<Item[]> {
    return Array.from(this.items.values()).sort(
      (firstItem, secondItem) => new Date(firstItem.createdAt).getTime() - new Date(secondItem.createdAt).getTime(),
    );
  }

  /** Returns the item with the given id, or `undefined` if not found. */
  async findById(itemId: string): Promise<Item | undefined> {
    return this.items.get(itemId);
  }

  /** Creates a new item, assigns a UUID and timestamps, and returns the full record. */
  async create(payload: CreateItemPayload): Promise<Item> {
    const newItemId = randomUUID();
    const currentTimestamp = new Date().toISOString();

    const newItem: Item = {
      id: newItemId,
      ...payload,
      createdAt: currentTimestamp,
      updatedAt: currentTimestamp,
    };

    this.items.set(newItemId, newItem);
    return newItem;
  }

  /**
   * Partially updates an existing item.
   * Returns the updated item, or `undefined` if the id was not found.
   */
  async update(itemId: string, payload: UpdateItemPayload): Promise<Item | undefined> {
    const existingItem = this.items.get(itemId);
    if (!existingItem) return undefined;

    const updatedItem: Item = {
      ...existingItem,
      ...payload,
      updatedAt: new Date().toISOString(),
    };

    this.items.set(itemId, updatedItem);
    return updatedItem;
  }

  /**
   * Deletes an item by id.
   * Returns `true` if the item existed and was deleted, `false` if not found.
   */
  async delete(itemId: string): Promise<boolean> {
    return this.items.delete(itemId);
  }
}
