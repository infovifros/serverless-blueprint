import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {handler as swaggerUiHandler} from './handler';

describe('GET /v1/swagger', () => {
  it('returns an HTML page that loads the spec', async () => {
    const response = await swaggerUiHandler();

    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'text/html');
    assert.match(response.body, /<div id="swagger-ui">/);
    assert.match(response.body, /\/v1\/swagger\.json/);
  });
});
