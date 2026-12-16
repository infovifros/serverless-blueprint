import {describe, expect, it, vi} from 'vitest';
import {InvokeCommand, LambdaClient} from '@aws-sdk/client-lambda';

import {loadFunctionDefinitions, silenceConsole} from '../../../shared/testing/test-helpers';
import {handler as warmUpHandler} from './handler';

describe('warm-up handler', () => {
  silenceConsole();

  it('declares at most two parameters, as Lambda nodejs24.x and later require', () => {
    expect(warmUpHandler.length).toBeLessThanOrEqual(2);
  });

  it('pings every HTTP items function asynchronously with the keep-warm header', async () => {
    const sendMock = vi.spyOn(LambdaClient.prototype, 'send').mockImplementation(async () => ({StatusCode: 202}));
    process.env.SERVICE_NAME = 'unit-test-service';
    process.env.SERVICE_STAGE = 'test';

    const result = await warmUpHandler({} as never, {} as never);

    expect(result).toBe('Warm-up cycle complete');
    const invokeInputs = sendMock.mock.calls.map(([sentCommand]) => {
      const invokeCommand = sentCommand as unknown as InvokeCommand;
      expect(invokeCommand).toBeInstanceOf(InvokeCommand);
      return invokeCommand.input;
    });

    const expectedFunctionNames = Object.keys(loadFunctionDefinitions('items.yml')).map(
      (functionName) => `unit-test-service-test-${functionName}`,
    );
    expect(invokeInputs.map((invokeInput) => invokeInput.FunctionName).sort()).toStrictEqual(
      expectedFunctionNames.sort(),
    );

    for (const invokeInput of invokeInputs) {
      expect(invokeInput.InvocationType).toBe('Event');
      const payload = JSON.parse(Buffer.from(invokeInput.Payload as Uint8Array).toString('utf8')) as {
        headers: Record<string, string>;
      };
      expect(payload.headers['X-KEEP-LAMBDA-WARN']).toBe('BBBBBBBBBBBPPPP000');
    }
  });

  it('pings the local functions when the service name and stage are not set', async () => {
    vi.stubEnv('SERVICE_NAME', undefined);
    vi.stubEnv('SERVICE_STAGE', undefined);
    const sendMock = vi.spyOn(LambdaClient.prototype, 'send').mockImplementation(async () => ({StatusCode: 202}));

    await warmUpHandler({} as never, {} as never);

    const firstCommand = sendMock.mock.calls[0][0] as unknown as InvokeCommand;
    expect(firstCommand.input.FunctionName).toMatch(/^serverless-blueprint-local-/);
    vi.unstubAllEnvs();
  });

  it('keeps going when one ping fails', async () => {
    let callCount = 0;
    const sendMock = vi.spyOn(LambdaClient.prototype, 'send').mockImplementation(async () => {
      callCount += 1;
      if (callCount === 1) throw new Error('throttled');
      return {StatusCode: 202};
    });

    const result = await warmUpHandler({} as never, {} as never);

    expect(result).toBe('Warm-up cycle complete');
    expect(sendMock).toHaveBeenCalledTimes(Object.keys(loadFunctionDefinitions('items.yml')).length);
  });
});
