import {afterEach, beforeEach, mock} from 'node:test';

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
