import {describe, expect, it} from 'vitest';

import {loadFunctionDefinitions} from '../../../shared/testing/test-helpers';
import {handler as swaggerJsonHandler} from './handler';

describe('GET /v1/swagger.json', () => {
  it('returns the OpenAPI spec with every HTTP route in it', async () => {
    const response = await swaggerJsonHandler();
    const openApiSpec = JSON.parse(response.body) as {openapi: string; paths: Record<string, Record<string, unknown>>};

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/json');
    expect(openApiSpec.openapi).toMatch(/^3\./);

    const httpFunctions = {...loadFunctionDefinitions('items.yml'), ...loadFunctionDefinitions('docs.yml')};
    for (const [functionName, functionDefinition] of Object.entries(httpFunctions)) {
      const httpApiEvent = functionDefinition.events?.find((functionEvent) => functionEvent.httpApi)?.httpApi;
      const {path = '', method = ''} = httpApiEvent ?? {};

      expect(path, `${functionName} has an httpApi event`).not.toBe('');
      expect(
        openApiSpec.paths[path]?.[method.toLowerCase()],
        `${method.toUpperCase()} ${path} is documented — run "npm run swagger"`,
      ).toBeDefined();
    }
  });
});
