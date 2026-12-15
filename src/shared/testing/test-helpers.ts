import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {afterEach, beforeEach, mock} from 'node:test';
import {HandlerError} from '@vifros/aws-serverless-core';
import {parse as parseYaml} from 'yaml';

/** Shape of what a handler built with `APIHandler` returns to API Gateway. */
export interface LambdaResult {
  statusCode: number;
  body: string | null;
  headers?: Record<string, string>;
  isBase64Encoded?: boolean;
}

type LambdaEntryPoint = (event: Record<string, unknown>, context: unknown) => Promise<unknown>;

/**
 * Silences the console methods `Logger` writes to during each test and restores every mock afterwards.
 * Call it once inside a `describe` block.
 */
export function silenceConsole(): void {
  beforeEach(() => {
    for (const level of ['debug', 'info', 'warn', 'error'] as const) {
      mock.method(console, level, () => undefined);
    }
  });

  afterEach(() => {
    mock.restoreAll();
  });
}

/**
 * Builds an API Gateway HTTP API (payload 2.0) event with the headers a real client sends, so the
 * tests exercise schema validation the way a deployed function sees it.
 */
export function buildApiEvent(
  method: string,
  path: string,
  parts: {body?: unknown; pathParameters?: Record<string, string>; queryStringParameters?: Record<string, string>} = {},
): Record<string, unknown> {
  return {
    version: '2.0',
    routeKey: `${method} ${path}`,
    rawPath: path,
    headers: {
      accept: '*/*',
      'content-type': 'application/json',
      host: 'abc123.execute-api.us-east-1.amazonaws.com',
      'user-agent': 'unit-test',
      'x-forwarded-for': '203.0.113.10',
    },
    requestContext: {http: {method, path}},
    ...(parts.body !== undefined && {body: JSON.stringify(parts.body)}),
    ...(parts.pathParameters && {pathParameters: parts.pathParameters}),
    ...(parts.queryStringParameters && {queryStringParameters: parts.queryStringParameters}),
  };
}

/** Invokes a Lambda entry point and parses its JSON body. */
export async function invoke<TBody = unknown>(
  lambdaHandler: LambdaEntryPoint,
  event: Record<string, unknown>,
): Promise<{result: LambdaResult; body: TBody}> {
  const result = (await lambdaHandler(event, {})) as LambdaResult;
  const body = (result.body ? JSON.parse(result.body) : null) as TBody;
  return {result, body};
}

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const UNKNOWN_ITEM_ID = '00000000-0000-4000-8000-000000000000';

/** Asserts that a promise rejects with the 404 the items API uses, without raising an SNS alert. */
export async function assertItemNotFound(operation: Promise<unknown>): Promise<void> {
  await assert.rejects(operation, (error: unknown) => {
    assert.ok(error instanceof HandlerError);
    assert.equal(error.message, 'Item not found');
    assert.equal(error.statusCode, 404);
    assert.equal(error.alertFlag, false);
    return true;
  });
}

/** The repository root: the closest folder above the compiled tests that holds `package.json`. */
function findProjectRoot(): string {
  let folder = __dirname;
  while (!existsSync(path.join(folder, 'package.json'))) {
    const parentFolder = path.dirname(folder);
    if (parentFolder === folder) throw new Error('package.json not found above the tests');
    folder = parentFolder;
  }
  return folder;
}

export const PROJECT_ROOT = findProjectRoot();

export const readProjectFile = (relativePath: string): string =>
  readFileSync(path.join(PROJECT_ROOT, relativePath), 'utf8');

export interface FunctionDefinition {
  handler: string;
  events?: {httpApi?: {path: string; method: string}}[];
}

/** The functions declared in one file of `config/functions/`. */
export function loadFunctionDefinitions(fileName: string): Record<string, FunctionDefinition> {
  return parseYaml(readProjectFile(`config/functions/${fileName}`)) as Record<string, FunctionDefinition>;
}
