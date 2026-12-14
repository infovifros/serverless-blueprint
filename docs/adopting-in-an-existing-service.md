# Bringing an existing service up to the blueprint

A step-by-step procedure for an AI agent (or a person) to apply what this blueprint does to a service
that already exists: Node.js 26 on Lambda, the maintained Serverless fork, the current core library,
unit tests and a check on the real Lambda runtime.

**How to use it.** Open the target service and give the agent this file:

> Follow `docs/adopting-in-an-existing-service.md` from `infovifros/serverless-blueprint` to bring this
> service up to the blueprint. Work on a branch, one pull request, do not deploy.

Every step says **what to change**, **why**, and **how to check it**. Do the steps in order; each one is
safe to commit on its own. Files named "copy from the blueprint" are meant to be copied verbatim from
this repository.

Ground rules for the agent:

- Work on a new branch from the service's integration branch. Never push to it directly, never deploy.
- Do not make unrelated improvements. Anything you notice that is not in this guide goes in the pull
  request description as a follow-up.
- "It works on `serverless offline`" is **not** proof that it works on Lambda. Step 9 is the proof.

---

## 0. Take stock first

Run these in the target service and keep the answers; later steps refer to them.

```bash
node -v; cat .node-version .nvmrc 2>/dev/null                     # local toolchain
grep -n "runtime:" serverless.yml                                 # Lambda runtime
grep -nE '"(serverless|osls|serverless-offline|serverless-plugin-typescript|patch-package)"' package.json
grep -n '"@vifros/aws-serverless-core"' package.json              # core library version (step 5)
grep -n "frameworkVersion" serverless.yml
grep -rnE "callback" --include=*.ts . --exclude-dir=node_modules | grep -vE "callbackWaitsForEmptyEventLoop"   # step 3
grep -rnE "from 'uuid'|require\('uuid'\)|from 'aws-sdk'|require\('aws-sdk'\)" --include=*.ts . --exclude-dir=node_modules  # step 4
ls patches 2>/dev/null; grep -n '"postinstall"' package.json      # existing patches
grep -rn "serverless/github-action\|node-version" .github/workflows 2>/dev/null   # CI (step 8)
```

If the service does **not** use `@vifros/aws-serverless-core` but has its own copy of the handler base
classes (for example a `core/` folder), steps 4 and 5 apply to that copy: read "If the service has its
own core" in step 5.

---

## 1. Node.js 26 toolchain

| File | Change |
|---|---|
| `.node-version` | `26.15.0` (create it) |
| `.nvmrc` | `26` (create it) |
| `package.json` | `"engines": {"node": ">=26"}` |
| `package.json` | `"@types/node": "^26"` in `devDependencies` |
| `.github/workflows/*.yml` | every `actions/setup-node` step: replace `node-version: "NN"` with `node-version-file: ".node-version"` |

```bash
source ~/.nvm/nvm.sh && nvm install 26 && nvm use 26
npm install -D @types/node@^26
```

**Check:** `node -v` prints `v26.x`; `npx tsc --noEmit` still passes.

## 2. Lambda runtime

In `serverless.yml`: `provider.runtime: nodejs26.x` (and any function-level `runtime:`).

**Why:** `nodejs22.x` is deprecated by Lambda on 2027-05-30; `nodejs26.x` is supported until 2029.

## 3. Remove `callback` from every handler

From `nodejs24.x` on, Lambda refuses to initialise a handler that **declares** a third parameter — even
an `async` function that never calls it. The function fails on every invocation with
`Runtime.CallbackHandlerDeprecated`.

```typescript
// Before
export async function handler(event: ScheduledEvent, _context: Context, callback: Callback): Promise<void> {
  // ...
  callback(null, 'done');
}

// After
export async function handler(event: ScheduledEvent, _context: Context): Promise<string> {
  // ...
  return 'done';
}
```

- `callback(null, value)` → `return value`. `callback(error)` → `throw error`.
- Remove the now-unused `Callback` import.
- `context.callbackWaitsForEmptyEventLoop = false` is **fine** and stays.

**Check:** the `grep` from step 0 returns nothing; step 9 reports no "declares 3 parameters".

## 4. No ESM-only dependency loaded with `require()`

The service compiles to CommonJS. The Lambda runtime rejects `require()` of an ES module
(`ERR_REQUIRE_ESM`), while plain Node 22+/26 and `serverless-offline` accept it — so this only shows
up after a deploy, or in step 9.

Known cases:

| Dependency | Problem | Fix |
|---|---|---|
| `uuid` ≥ 12 | ESM-only | Replace with `import {randomUUID} from 'node:crypto'` and call `randomUUID()` (same v4 format). Remove `uuid` and `@types/uuid`. If a transitive dependency needs `uuid`, keep it at 11.x or lower. |
| `@vifros/aws-serverless-core` ≤ 1.1.1 | depends on `uuid` 13 | Step 5. |
| `aws-sdk` (v2) | Not bundled in any runtime since `nodejs18.x`, and usually excluded from the zip | Use the `@aws-sdk/client-*` v3 package for that service. |
| `buffer-equal-constant-time` (via `jwa` / `jws` / `jsonwebtoken` / `google-auth-library` / `firebase-admin`) | Reads `SlowBuffer`, removed in Node 25, and throws on load | Make sure the lockfile has `jwa` ≥ 1.4.2 (under `jws` 3.x) and ≥ 2.0.1 (under `jws` 4.x): `npm update jwa jws`. Those versions never load the broken module. |

To find others, list the production dependencies that are ESM-only:

```bash
node -e '
const fs=require("fs"),path=require("path");
const lock=JSON.parse(fs.readFileSync("package-lock.json"));
for(const [location,meta] of Object.entries(lock.packages)){
  if(!location||meta.dev||!location.startsWith("node_modules/"))continue;
  try{const pkg=JSON.parse(fs.readFileSync(path.join(location,"package.json")));
    const exportsText=JSON.stringify(pkg.exports??"");
    if(pkg.type==="module"&&!/"require"|\.cjs/.test(exportsText))console.log(pkg.name+"@"+pkg.version);
  }catch{}}'
```

A package on that list is only a problem if the service's code (or a CommonJS dependency) `require()`s
it. Step 9 tells you for certain.

## 5. Core library `@vifros/aws-serverless-core` ≥ 1.1.2

```bash
npm install @vifros/aws-serverless-core@^1.1.2
```

Remove any `overrides` entry that pinned `uuid` for it.

What changes for the service:

- **Loads on Lambda.** 1.1.0 and 1.1.1 failed with `ERR_REQUIRE_ESM` because of `uuid` 13.
- **`Logger` survives circular references** (they used to crash the invocation with a stack overflow).
- **Headers pass through.** `APIHandler` puts *every* incoming header in `request.headers`, not only the
  tracing ones. A JSON Schema generated with `--noExtraProps` from an interface whose `headers` lists
  only specific keys will reject every real request with
  `must NOT have additional properties` on `host`, `user-agent`, …

  Fix it in the base request interface (see `src/shared/interfaces/request.interface.ts` here):

  ```typescript
  export interface Request {
    headers: {
      'x-transaction-request-id'?: string;
      // … the named tracing headers …
      /** Every other incoming header. Without this, --noExtraProps rejects real requests. */
      [headerName: string]: string | undefined;
    };
  }
  ```

  then regenerate **all** schemas. The generator only regenerates a schema when its own interface file
  changed, so delete the hash files first:

  ```bash
  find . -name "schemaValidator.json.md5" -not -path "./node_modules/*" -delete
  npm run schema
  ```

  **Check:** every regenerated `schemaValidator.json` has `"headers": {"additionalProperties": {"type": "string"}, …}`
  instead of `"additionalProperties": false`. Commit the schemas and their `.md5` files.

### If the service has its own core

Some services carry their own copy of the base classes (`core/libs/base-handle.class.ts`,
`logger.class.ts`). Either replace it with the npm package, or apply the same fixes to the copy:

1. `import {v4 as uuidv4} from 'uuid'` → `import {randomUUID as uuidv4} from 'node:crypto'`.
2. In `Logger.maskSensitiveFields`, track the objects on the current path and return `'[Circular]'`
   when one repeats (see the implementation in `infovifros/aws-serverless-core`, `src/libs/logger.class.ts`).
3. No handler class may accept or forward a `callback`.

## 6. Serverless Framework → osls

Upstream `serverless` 3.x is unmaintained and does not know `nodejs26.x`; upstream 4.x is a different,
non-open-source product. [osls](https://github.com/oss-serverless/osls) is the maintained MIT fork of
v3. Install it **under the name `serverless`**, so `serverless.yml`, the plugins and every command keep
working unchanged:

```bash
npm install -D "serverless@npm:osls@^3.82.1"
```

`package.json` ends up with `"serverless": "npm:osls@^3.82.1"`.

- Keep `frameworkVersion` in `serverless.yml` within v3, e.g. `">=3.1.0 <4.0.0"`.
- Always run it as `npx serverless …` or through npm scripts. A globally installed `serverless` may be
  upstream v4, which rejects `frameworkVersion <4`.
- Plugins that declare `serverless` as a peer dependency (`serverless-offline`,
  `serverless-plugin-typescript`, `serverless-plugin-split-stacks`, …) are satisfied by the alias.
- Do **not** switch the package manager to pnpm for this: with pnpm's default layout the framework
  packages dev dependencies into the zip and leaves transitive ones out.

**Check:** `npx serverless --version` prints `osls version: 3.x`; `npx serverless print --stage <stage>`
succeeds for every stage and no longer prints `Invalid configuration … provider.runtime`.

## 7. `serverless-offline` for `nodejs26.x`

`serverless-offline` 13.x is the last line that works with the v3 framework, and its runtime list
stops at `nodejs24.x`. Without a patch every local invocation throws `Unsupported runtime`.

```bash
npm install -D serverless-offline@13.10.2 patch-package@^8.0.1
mkdir -p patches
```

Copy `patches/serverless-offline+13.10.2.patch` from the blueprint, or create it with this content:

```diff
diff --git a/node_modules/serverless-offline/src/config/supportedRuntimes.js b/node_modules/serverless-offline/src/config/supportedRuntimes.js
index ab70410..1ca191c 100644
--- a/node_modules/serverless-offline/src/config/supportedRuntimes.js
+++ b/node_modules/serverless-offline/src/config/supportedRuntimes.js
@@ -17,6 +17,7 @@ export const supportedRuntimesArchitecture = {
   "nodejs20.x": [ARM64, X86_64],
   "nodejs22.x": [ARM64, X86_64],
   "nodejs24.x": [ARM64, X86_64],
+  "nodejs26.x": [ARM64, X86_64],
   "python3.7": [X86_64],
   "python3.8": [ARM64, X86_64],
   "python3.9": [ARM64, X86_64],
@@ -52,6 +53,9 @@ export const supportedNodejs = new Set([
   "nodejs20.x",
   "nodejs22.x",
   "nodejs24.x",
+  // Patched (patches/serverless-offline+*.patch): 13.x is the last line that runs on Serverless v3 and
+  // it stops at nodejs24.x, so without this every local invocation throws "Unsupported runtime".
+  "nodejs26.x",
 ])
 
 // PROVIDED
```

- Pin `"serverless-offline": "13.10.2"` exactly — the patch file name is tied to the version.
- Put `patch-package` **first** in `postinstall`: `"postinstall": "patch-package && <whatever was there>"`.
- If the service already has other patches, keep them; `patch-package` applies every file in `patches/`.
- `useInProcess: true` under `custom.serverless-offline` is only for services that keep state in memory
  between functions (the blueprint's demo store). A service with a real database does not need it.

**Check:** `npm ci` prints `serverless-offline@13.10.2 ✔`, and the service starts locally. If the usual
port is taken: `npx serverless offline start --stage local --httpPort 4710 --lambdaPort 4711`.

## 8. CI

- Lint, unit tests and `npx serverless print --stage <stage>` for each stage on every pull request
  (see `.github/workflows/validations.yml` here).
- **Deploy step:** `serverless/github-action@v3.x` runs upstream `serverless` inside its own container
  with Node 18, ignoring `setup-node` and the osls alias. Replace it with plain steps:

  ```yaml
  - uses: actions/setup-node@v4
    with:
      node-version-file: ".node-version"
      cache: "npm"
  - run: npm ci
  - run: npx serverless deploy --stage dev
  ```

  Keep the existing AWS credentials step (OIDC role or keys) exactly as it is. Do not trigger a deploy
  to test this; say in the pull request that the deploy workflow changed and is untested.

## 9. Verify on the real Lambda runtime (no deploy)

Copy from the blueprint: `scripts/verify-lambda-runtime.sh` and `scripts/verify-lambda-runtime.js`, and
add the script `"verify:lambda": "bash scripts/verify-lambda-runtime.sh"`.

```bash
npm run verify:lambda          # stage dev; needs Docker
```

It packages the service as a deploy would, unpacks the zip into `public.ecr.aws/lambda/nodejs:26` and
loads every handler with the same module rules as Lambda. It must end with
`N of N handlers load`. Each `FAIL` names the handler and the cause:

| Message | Cause | Go to |
|---|---|---|
| `ERR_REQUIRE_ESM: require() of ES Module …` | ESM-only dependency | Step 4 |
| `declares 3 parameters …` | `callback` parameter | Step 3 |
| `Cannot find module 'aws-sdk'` | AWS SDK v2 | Step 4 |
| `Cannot find module '<name>'` | The package is in `devDependencies` but used at runtime, or excluded by `package.patterns` | Move it to `dependencies` / fix the pattern |
| `Cannot read properties of undefined (reading 'prototype')` | `buffer-equal-constant-time` | Step 4 |
| An error about a missing environment variable | The handler reads configuration while loading | Pass dummy values: `LAMBDA_VERIFY_ENV="NAME=x OTHER=y" npm run verify:lambda` |

To invoke one handler through the real runtime interface:

```bash
mkdir -p /tmp/pkg && unzip -qo .serverless/<service>.zip -d /tmp/pkg
docker run -d --name ric -p 9000:8080 -v /tmp/pkg:/var/task:ro public.ecr.aws/lambda/nodejs:26 path/to/handler.handler
curl -s -XPOST localhost:9000/2015-03-31/functions/function/invocations -d '{"headers":{"host":"x"}}'
docker rm -f ric
```

## 10. Unit tests

If the service has no tests, set them up the way the blueprint does (Node's built-in runner, no new
dependencies). Copy from the blueprint: `tsconfig.test.json` and `test/helpers.ts`. Then:

```jsonc
// package.json
"test": "rm -rf .test-build && tsc --project tsconfig.test.json && node --test --experimental-test-coverage --test-coverage-exclude='.test-build/test/**' --test-coverage-exclude='test/**' '.test-build/test/**/*.test.js'"
```

- Add `.test-build/` to `.gitignore`, and `"!test/**"`, `"!.test-build/**"`, `"!patches/**"` to
  `package.patterns` in `serverless.yml`.
- Adjust `include` in `tsconfig.test.json` to the service's source folders.
- Write, at minimum: one test per handler that invokes it with `buildApiEvent()` (real headers) and
  asserts status code and body, and the wiring checks from `test/docs-and-system.test.ts` (every
  function points to a real handler; committed schemas match their interfaces).
- Add the coverage thresholds (`--test-coverage-lines=90 …`) once the suite covers the service; do not
  add a gate that fails on day one.

If the service already has a test suite (mocha, jest), keep it. On Node 26, `mocha` 10 fails to start
(`yargs` is loaded as an ES module): move to `mocha@^11`.

## 11. Dependencies and audit

```bash
npm update            # in-range updates only
npm audit fix         # never --force
npm audit --omit=dev  # production: aim for 0
```

Report what remains and why in the pull request. Do not take major-version bumps as part of this work.

---

## Definition of done

Run from a clean checkout on Node 26; all of it must pass:

```bash
rm -rf node_modules .build .serverless .test-build
npm ci                                   # patch applied, schemas up to date
npm run lint
npm test
npx tsc --noEmit
npx serverless print --stage dev   > /dev/null     # and every other stage
npx serverless package --stage dev
npm run verify:lambda                    # N of N handlers load
npm audit --omit=dev
```

Then start the service locally and call at least one read endpoint, one write endpoint with a valid
body, and one with an invalid body.

The pull request description states: what was changed, the output of the commands above, anything from
this guide that did not apply, and — always — that **no real deployment was made**.

## What this guide deliberately does not do

- Deploy anything.
- Move to upstream Serverless v4 or to osls 4 (a separate migration).
- Change the package manager.
- Raise `tsconfig` `target` or take major dependency upgrades.
