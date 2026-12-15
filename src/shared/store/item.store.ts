// ─── Item model ───────────────────────────────────────────────────────────────

/** Shape of a single Item as stored and returned by the API. */
export interface Item {
  /** Auto-generated UUID v4. */
  id: string;
  /** Display name of the item. */
  name: string;
  /** Human-readable description. */
  description: string;
  /** Unit price in USD. Must be ≥ 0. */
  price: number;
  /** ISO 8601 timestamp of when the item was created. */
  createdAt: string;
  /** ISO 8601 timestamp of the most recent update. */
  updatedAt: string;
}

/** Fields accepted when creating a new item (id and timestamps are auto-generated). */
export type CreateItemPayload = Omit<Item, 'id' | 'createdAt' | 'updatedAt'>;

/** Fields accepted when updating an item — all fields are optional (partial update). */
export type UpdateItemPayload = Partial<CreateItemPayload>;

// ─── Store contract ───────────────────────────────────────────────────────────

/**
 * What the business logic needs from wherever items are kept.
 *
 * The API runs on `DynamoDbItemStore` in every stage, the local one included (there the table lives in
 * the AWS Emulator). Unit tests run on an in-memory implementation of this same contract.
 */
export interface ItemStore {
  /** Returns all items, ordered by creation date (oldest first). */
  findAll(): Promise<Item[]>;
  /** Returns the item with the given id, or `undefined` if not found. */
  findById(itemId: string): Promise<Item | undefined>;
  /** Creates a new item, assigns a UUID and timestamps, and returns the full record. */
  create(payload: CreateItemPayload): Promise<Item>;
  /** Partially updates an item. Returns the updated item, or `undefined` if the id was not found. */
  update(itemId: string, payload: UpdateItemPayload): Promise<Item | undefined>;
  /** Deletes an item. Returns `true` if it existed, `false` if not found. */
  delete(itemId: string): Promise<boolean>;
}
