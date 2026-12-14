import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {describe, it, mock} from 'node:test';
import {InvokeCommand, LambdaClient} from '@aws-sdk/client-lambda';
import {parse as parseYaml} from 'yaml';

import {handler as swaggerJsonHandler} from '../src/api/docs/swagger-json/handler';
import {handler as swaggerUiHandler} from '../src/api/docs/swagger-ui/handler';
import {handler as warmUpHandler} from '../src/events/system/warm-up/handler';
import {silenceConsole} from './helpers';

// Compiled tests run from .test-build/test, the sources live two levels up.
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const readProjectFile = (relativePath: string): string => readFileSync(path.join(PROJECT_ROOT, relativePath), 'utf8');

interface FunctionDefinition {
  handler: string;
  events?: {httpApi?: {path: string; method: string}}[];
}

function loadFunctionDefinitions(fileName: string): Record<string, FunctionDefinition> {
  return parseYaml(readProjectFile(`config/functions/${fileName}`)) as Record<string, FunctionDefinition>;
}

describe('documentation handlers', () => {
  it('swagger-json returns the OpenAPI spec with every HTTP route in it', async () => {
    const response = await swaggerJsonHandler();
    const openApiSpec = JSON.parse(response.body) as {openapi: string; paths: Record<string, Record<string, unknown>>};

    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'application/json');
    assert.match(openApiSpec.openapi, /^3\./);

    const httpFunctions = {...loadFunctionDefinitions('items.yml'), ...loadFunctionDefinitions('docs.yml')};
    for (const [functionName, functionDefinition] of Object.entries(httpFunctions)) {
      const httpApiEvent = functionDefinition.events?.find((functionEvent) => functionEvent.httpApi)?.httpApi;
      assert.ok(httpApiEvent, `${functionName} has an httpApi event`);
      assert.ok(
        openApiSpec.paths[httpApiEvent.path]?.[httpApiEvent.method.toLowerCase()],
        `${httpApiEvent.method.toUpperCase()} ${httpApiEvent.path} is documented — run "npm run swagger"`,
      );
    }
  });

  it('swagger-ui returns an HTML page that loads the spec', async () => {
    const response = await swaggerUiHandler();

    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'text/html');
    assert.match(response.body, /<div id="swagger-ui">/);
    assert.match(response.body, /\/v1\/swagger\.json/);
  });
});

describe('warm-up handler', () => {
  silenceConsole();

  it('declares at most two parameters, as Lambda nodejs24.x and later require', () => {
    assert.ok(warmUpHandler.length <= 2);
  });

  it('pings every HTTP items function asynchronously with the keep-warm header', async () => {
    const sendMock = mock.method(LambdaClient.prototype, 'send', async () => ({StatusCode: 202}));
    process.env.SERVICE_NAME = 'unit-test-service';
    process.env.SERVICE_STAGE = 'test';

    const result = await warmUpHandler({} as never, {} as never);

    assert.equal(result, 'Warm-up cycle complete');
    const invokeInputs = sendMock.mock.calls.map((call) => {
      const invokeCommand = call.arguments[0] as unknown as InvokeCommand;
      assert.ok(invokeCommand instanceof InvokeCommand);
      return invokeCommand.input;
    });

    const expectedFunctionNames = Object.keys(loadFunctionDefinitions('items.yml')).map(
      (functionName) => `unit-test-service-test-${functionName}`,
    );
    assert.deepEqual(invokeInputs.map((invokeInput) => invokeInput.FunctionName).sort(), expectedFunctionNames.sort());

    for (const invokeInput of invokeInputs) {
      assert.equal(invokeInput.InvocationType, 'Event');
      const payload = JSON.parse(Buffer.from(invokeInput.Payload as Uint8Array).toString('utf8')) as {
        headers: Record<string, string>;
      };
      assert.equal(payload.headers['X-KEEP-LAMBDA-WARN'], 'BBBBBBBBBBBPPPP000');
    }
  });

  it('keeps going when one ping fails', async () => {
    let callCount = 0;
    const sendMock = mock.method(LambdaClient.prototype, 'send', async () => {
      callCount += 1;
      if (callCount === 1) throw new Error('throttled');
      return {StatusCode: 202};
    });

    const result = await warmUpHandler({} as never, {} as never);

    assert.equal(result, 'Warm-up cycle complete');
    assert.equal(sendMock.mock.callCount(), Object.keys(loadFunctionDefinitions('items.yml')).length);
  });
});

describe('project configuration', () => {
  const allFunctions = {
    ...loadFunctionDefinitions('items.yml'),
    ...loadFunctionDefinitions('docs.yml'),
    ...loadFunctionDefinitions('system.yml'),
  };

  it('every function points to a handler file that exists and exports "handler"', () => {
    for (const [functionName, functionDefinition] of Object.entries(allFunctions)) {
      const [modulePath, exportName] = functionDefinition.handler.split(/\.(?=[^.]+$)/);

      assert.equal(exportName, 'handler', `${functionName} exports "handler"`);
      assert.ok(existsSync(path.join(PROJECT_ROOT, `${modulePath}.ts`)), `${modulePath}.ts exists (${functionName})`);
    }
  });

  it('committed JSON schemas are in sync with their request interfaces', () => {
    const schemaEntries = [
      ...readProjectFile('scripts/schema-generator.sh').matchAll(/^\s*"(src\/[^":]+):[^":]+:(src\/[^"]+)"/gm),
    ];
    assert.ok(schemaEntries.length >= 2, 'schema-generator.sh lists the schemas');

    for (const [, interfacePath, schemaPath] of schemaEntries) {
      const interfaceHash = createHash('md5')
        .update(readFileSync(path.join(PROJECT_ROOT, interfacePath)))
        .digest('hex');

      assert.equal(
        readProjectFile(`${schemaPath}.md5`).trim(),
        interfaceHash,
        `${schemaPath} is stale — run "npm run schema" and commit the schema and its .md5`,
      );
    }
  });

  it('request schemas accept the headers API Gateway forwards', () => {
    const schemaEntries = [
      ...readProjectFile('scripts/schema-generator.sh').matchAll(/:(src\/[^"]+schemaValidator\.json)"/g),
    ];

    for (const [, schemaPath] of schemaEntries) {
      const requestSchema = JSON.parse(readProjectFile(schemaPath)) as {
        properties: {headers?: {additionalProperties?: unknown}};
      };

      assert.notEqual(
        requestSchema.properties.headers?.additionalProperties,
        false,
        `${schemaPath} would reject host, user-agent and every other ordinary header`,
      );
    }
  });
});
