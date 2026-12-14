#!/usr/bin/env node
// Runs INSIDE the official AWS Lambda Node.js image (see verify-lambda-runtime.sh).
//
// Loads every handler of the packaged service the way the Lambda runtime does and reports the ones
// that would fail at cold start:
//   - the module cannot be loaded (missing dependency, ESM-only dependency, code that throws on import);
//   - the export is missing or is not a function;
//   - the function declares a third `callback` parameter, which Lambda nodejs24.x+ rejects.
//
// It must be started with `--no-experimental-require-module`: the Lambda runtime does not allow
// `require()` of an ES module, while a plain `node` does, so without the flag the check would pass
// for code that fails once deployed.

'use strict';

const path = require('node:path');

const TASK_ROOT = '/var/task';
const handlerReferences = JSON.parse(process.env.HANDLERS_JSON ?? '[]');
const failures = [];

for (const handlerReference of handlerReferences) {
  const separatorIndex = handlerReference.lastIndexOf('.');
  const modulePath = handlerReference.slice(0, separatorIndex);
  const exportName = handlerReference.slice(separatorIndex + 1);

  try {
    const loadedModule = require(path.join(TASK_ROOT, modulePath));
    const handlerFunction = loadedModule[exportName];

    if (typeof handlerFunction !== 'function') {
      throw new Error(`export "${exportName}" is ${typeof handlerFunction}, expected a function`);
    }
    if (handlerFunction.length > 2) {
      throw new Error(
        `declares ${handlerFunction.length} parameters — Lambda nodejs24.x+ rejects handlers with a callback ` +
          '(Runtime.CallbackHandlerDeprecated); use async (event, context) and return the result',
      );
    }
    console.log(`  ok    ${handlerReference}`);
  } catch (loadError) {
    const firstLine = String(loadError?.message ?? loadError).split('\n')[0];
    console.log(`  FAIL  ${handlerReference}\n        ${loadError?.code ? `${loadError.code}: ` : ''}${firstLine}`);
    failures.push(handlerReference);
  }
}

console.log(
  `\n${handlerReferences.length - failures.length} of ${handlerReferences.length} handlers load on Node ${process.version} (Lambda image).`,
);
process.exit(failures.length === 0 && handlerReferences.length > 0 ? 0 : 1);
