import {describe, expect, it} from 'vitest';

import {handler as swaggerUiHandler} from './handler';

describe('GET /v1/swagger', () => {
  it('returns an HTML page that loads the spec', async () => {
    const response = await swaggerUiHandler();

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('text/html');
    expect(response.body).toMatch(/<div id="swagger-ui">/);
    expect(response.body).toMatch(/\/v1\/swagger\.json/);
  });
});
