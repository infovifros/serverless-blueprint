import assert from 'node:assert/strict';
import {describe, it, mock} from 'node:test';
import {InvokeCommand, LambdaClient} from '@aws-sdk/client-lambda';

import {loadFunctionDefinitions, silenceConsole} from '../../../shared/testing/test-helpers';
import {handler as warmUpHandler} from './handler';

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
