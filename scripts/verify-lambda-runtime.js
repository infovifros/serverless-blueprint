#!/usr/bin/env node
// Runs INSIDE the official AWS Lambda Node.js image (see verify-lambda-runtime.sh).
//
// Loads the handler of every packaged function the way the Lambda runtime does and reports the ones that
// would fail at cold start:
//   - the module cannot be loaded (missing dependency, ESM-only dependency, code that throws on import);
//   - the export is missing or is not a function;
//   - the function declares a third `callback` parameter, which Lambda nodejs24.x+ rejects.
//
// Each function is loaded in its own process, as each one is its own Lambda with its own package.
// `--no-experimental-require-module` is required: the Lambda runtime does not allow `require()` of an ES
// module while a plain `node` does, so without it the check would pass for code that fails once deployed.

'use strict';

const {spawnSync} = require('node:child_process');
const path = require('node:path');

const PACKAGES_ROOT = '/packages';

function loadHandler(functionName, handlerReference) {
  const separatorIndex = handlerReference.lastIndexOf('.');
  const loadedModule = require(path.join(PACKAGES_ROOT, functionName, handlerReference.slice(0, separatorIndex)));
  const exportName = handlerReference.slice(separatorIndex + 1);
  const handlerFunction = loadedModule[exportName];

  if (typeof handlerFunction !== 'function') {
    throw new Error(`export "${exportName}" is ${typeof handlerFunction}, expected a function`);
  }
  if (handlerFunction.length > 2) {
    throw new Error(
      `declares ${handlerFunction.length} parameters: Lambda nodejs24.x+ rejects handlers with a callback ` +
        '(Runtime.CallbackHandlerDeprecated); use async (event, context) and return the result',
    );
  }
}

if (process.argv.length === 4) {
  try {
    loadHandler(process.argv[2], process.argv[3]);
    process.exit(0);
  } catch (error) {
    process.stderr.write(`${error?.code ? `${error.code}: ` : ''}${String(error?.message ?? error).split('\n')[0]}`);
    process.exit(1);
  }
}

const handlers = Object.entries(JSON.parse(process.env.HANDLERS_JSON ?? '{}'));
let failures = 0;

for (const [functionName, handlerReference] of handlers) {
  const result = spawnSync(
    process.execPath,
    ['--no-experimental-require-module', __filename, functionName, handlerReference],
    {cwd: path.join(PACKAGES_ROOT, functionName), encoding: 'utf8'},
  );
  if (result.status === 0) {
    console.log(`  ok    ${functionName}`);
  } else {
    failures += 1;
    console.log(`  FAIL  ${functionName} (${handlerReference})\n        ${result.stderr.trim()}`);
  }
}

console.log(`\n${handlers.length - failures} of ${handlers.length} functions load on Node ${process.version} (Lambda image).`);
process.exit(failures === 0 && handlers.length > 0 ? 0 : 1);
