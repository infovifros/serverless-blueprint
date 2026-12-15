import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {loadFunctionDefinitions} from '../../../shared/testing/test-helpers';
import {handler as swaggerJsonHandler} from './handler';

describe('GET /v1/swagger.json', () => {
  it('returns the OpenAPI spec with every HTTP route in it', async () => {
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
});
