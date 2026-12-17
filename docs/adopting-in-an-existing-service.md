# Bringing an existing service up to the blueprint

A step-by-step procedure for an AI agent (or a person) to apply what this blueprint does to a service
that already exists: Node.js 26 on Lambda, the maintained Serverless fork (osls 4), the current core library,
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
grep -nE '"(serverless[a-z0-9-]*|osls|patch-package)"' package.json   # framework and every plugin (steps 6, 7)
grep -n '"@vifros/aws-serverless-core"' package.json              # core library version (step 5)
grep -rn "frameworkVersion\|include:\|exclude:" --include=serverless.yml . --exclude-dir=node_modules   # step 6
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

**With esbuild (step 8b) this only concerns the packages listed as `external`**: the bundled ones become CommonJS.
Without a bundler the service compiles to CommonJS. The Lambda runtime rejects `require()` of an ES module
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

## 5. Core library `@vifros/aws-serverless-core` ≥ 1.1.5

```bash
npm install @vifros/aws-serverless-core@^1.1.5
```

1.1.2 is the first version that runs on Lambda `nodejs26.x`; 1.1.4 adds the DynamoDB fixes the AWS
Emulator setup of step 12 relies on. 1.1.5 masks every credential in logs and alerts, logs the errors answered to the
caller, and lets a `HandlerError` carry response headers.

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
4. Look at what it logs: run one signed-in request locally and search the output for the token and the password
   (`grep -cE "Bearer ey|<the password>"`). The copies we found wrote both. Mask by field name at any depth, in the
   logs **and** in the SNS alerts.

Replacing a local copy with the npm package can change error texts, headers and status codes. Do it in its own pull
request, with the comparison of step 13.

## 6. Serverless Framework → osls 4

Upstream `serverless` 3.x is unmaintained and does not know `nodejs26.x`; upstream 4.x is a different,
non-open-source product. [osls](https://github.com/oss-serverless/osls) is the maintained MIT fork.
Install it **under the name `serverless`**, so `serverless.yml`, the plugins and every command keep
working:

```bash
npm install -D "serverless@npm:osls@^4.11.0"
```

`package.json` ends up with `"serverless": "npm:osls@^4.11.0"`. osls 4 is the continuation of osls 3 /
Serverless Framework v3 — it is **not** upstream Serverless v4. Its full list of changes is
`docs/guides/upgrading-to-v4.md` in the osls repository; the ones that matter in practice:

| What | Do this |
|---|---|
| `frameworkVersion` pinned to v3 | Every command fails with `FRAMEWORK_VERSION_MISMATCH`. Set `frameworkVersion: ">=4.0.0 <5.0.0"` in **every** `serverless.yml` of the repository (look for nested services too). |
| Invalid configuration is now an error | `configValidationMode` defaults to `error`. Run `npx serverless print --stage <stage>` and fix each property it names. Do not lower the mode. |
| `package.include` / `package.exclude` | Removed. Move the entries into `package.patterns`: an `include` entry as is, an `exclude` entry prefixed with `!`. Put former `include` entries first. |
| Plugins that call `provider.request()` / `provider.sdk` | Those AWS SDK v2 surfaces are gone (`AWS_SDK_V2_SURFACE_REMOVED`). Find them: `grep -rn "provider.request\|provider.sdk" node_modules/<plugin>`. Upgrade the plugin (`serverless-plugin-split-stacks` ≥ 1.15.0 is fixed). |
| A plugin declares `serverless@2 \|\| 3` as peer | npm warns but the plugin may well work (`serverless-plugin-typescript` did). Tell npm with an override: `"overrides": {"<plugin>": {"serverless": "$serverless"}}`. |
| A plugin depends on `serverless-offline@13` | It drags a second `serverless-offline` and upstream `serverless` 3 back into `node_modules` (`serverless-s3-local` 0.8.5 does). Override it: `"overrides": {"<plugin>": {"serverless-offline": "$serverless-offline"}}`, then `npm uninstall <plugin> && npm install -D <plugin>` so the lockfile re-resolves. |
| AWS credentials | Resolved the AWS CLI way: `~/.aws/config` is always read, SSO profiles work, `mfa_serial` and `role_arn` are honoured. A profile with static keys **and** a `role_arn` section now assumes the role. CI with environment credentials is unaffected. |
| Node.js | osls 4 needs Node ≥ 20.19. A deploy step that runs inside `serverless/github-action` (Node 18) cannot run it — see step 8. |

- Always run it as `npx serverless …` or through npm scripts. A globally installed `serverless` is a
  different program.
- Do **not** switch the package manager to pnpm for this: with pnpm's default layout the framework
  packages dev dependencies into the zip and leaves transitive ones out.
- Installing osls can move production dependencies it shares with the service (AWS SDK v3 packages,
  `luxon`, …) to newer in-range versions. Compare the lockfile before and after for non-dev entries; if a
  direct dependency moved and you do not want that in this change, reinstall it at its previous version
  (`npm install <name>@<old version>`) and restore its range in `package.json`.

**Check:** `npx serverless --version` prints `osls version: 4.x`; `npm ls serverless serverless-offline`
shows exactly one of each and no `invalid`; `npx serverless print --stage <stage>` succeeds for every
stage with no warnings.

**Check that the deployed output did not change.** Before this step, on the old framework, run
`npx serverless package --stage <stage>` and keep a copy of `.serverless/`. Run it again after. Compare
every `.serverless/*.json` (ignore the timestamp in artifact paths and `serverless-state.json`) and the
file list of the zip. Templates should be identical; explain any difference in the pull request. If
packaging needs AWS credentials, use read-only ones — packaging does not deploy.

## 7. `serverless-offline` 14

```bash
npm install -D serverless-offline@^14.8.5
```

14.x is the line for osls 4 and knows `nodejs26.x`. If the service carries
`patches/serverless-offline+13.*.patch` from an earlier version of this guide, delete it; if that was
the only patch, remove `patch-package` from `devDependencies` and from `postinstall` too.

- Companion plugins: `serverless-offline-sqs` ≥ 9 (earlier versions pull in AWS SDK v2).
- Do not set `useInProcess: true` under `custom.serverless-offline`: it was only needed while the
  blueprint kept its demo data in memory. State belongs in a resource (see step 12).

**Check:** the service starts locally and answers. If the usual port is taken:
`npx serverless offline start --stage local --httpPort 4710 --lambdaPort 4711`.

## 8. CI

- Lint, unit tests and `npx serverless print --stage <stage>` for each stage on every pull request
  (see `.github/workflows/validations.yml` here).
- **Deploy step:** `serverless/github-action@v3.x` runs inside its own container with Node 18,
  ignoring `setup-node`; its global `serverless` hands over to the one in `node_modules`, which is now
  osls, and osls refuses Node 18. The step **must** be replaced with plain steps:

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

## 8b. Bundle with esbuild

Replaces `serverless-plugin-typescript`, which puts all of `node_modules` in one zip. In this blueprint each function went from
17 MB unzipped to 3 MB.

```bash
npm uninstall serverless-plugin-typescript
npm install -D serverless-esbuild esbuild
```

1. In `serverless.yml`: replace the plugin (keep it before `serverless-offline`), copy `custom.esbuild`, set
   `package.individually: true`, and empty `package.patterns`.
2. Find what a bundle cannot see, and list it under `package.patterns` or turn it into an `import`:
   `grep -rnE "readFile|__dirname|require\\(" --include=*.ts src`.
3. In `tsconfig.json` set `isolatedModules` and `noEmit`, and fix what `npx tsc --noEmit` reports. Add the `typecheck` script
   and run it in CI: esbuild does not check types.
4. Decorators that need `emitDecoratorMetadata` (typegoose, TypeORM, NestJS) are **not supported by esbuild**. With
   typegoose it works when every `@prop` declares its `type`; add a test for that. Otherwise the service stays on its
   current plugin.
5. Copy the `overrides` for `archiver-utils`, `bestzip` and `readdir-glob`.
6. Keep `concurrency`, `zipConcurrency` and `skipRebuild`. In a service with 82 functions, packaging took 9.1 GB without
   them and 3.1 GB with them. A CI machine that runs out of memory does not say so: the job ends with "The runner has
   received a shutdown signal", and the deploy would end the same way.
7. Files that are read at runtime and still need a pattern: the WASM of a generated Prisma client. List the generated
   folder, never `@prisma/client` as `external` (it ships about 160 MB).
8. Set `NODE_OPTIONS=--enable-source-maps` only if no library reads a stack in normal requests. **mongoose does, on every
   query**: the first one of each container parses the whole source map. In a real service it went from 0.2 s to 1.9 s and
   memory from 181 to 342 MB. Look for others with `grep -rn "new Error().stack" node_modules/<library>/lib`.

**Check:** the CloudFormation template only changes in the artifact keys and `NODE_OPTIONS`; step 9 loads every function.
After the first deploy, compare the duration and memory of real requests in the `REPORT` log lines with those from before:
comparing answers does not show that a service got slower.

## 9. Verify on the real Lambda runtime (no deploy)

Copy from the blueprint: `scripts/verify-lambda-runtime.sh` and `scripts/verify-lambda-runtime.js`, and
add the script `"verify:lambda": "bash scripts/verify-lambda-runtime.sh"`.

```bash
npm run verify:lambda          # stage dev; needs Docker
```

It packages every function as a deploy would (it needs `package.individually: true`), unpacks the zips into `public.ecr.aws/lambda/nodejs:26` and
loads every handler with the same module rules as Lambda. It must end with
`N of N functions load`. Each `FAIL` names the handler and the cause:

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
mkdir -p /tmp/pkg && unzip -qo .serverless/<function>.zip -d /tmp/pkg
docker run -d --name ric -p 9000:8080 -v /tmp/pkg:/var/task:ro public.ecr.aws/lambda/nodejs:26 path/to/handler.handler
curl -s -XPOST localhost:9000/2015-03-31/functions/function/invocations -d '{"headers":{"host":"x"}}'
docker rm -f ric
```

## 10. Unit tests

Use Vitest, as the blueprint does. Copy `vitest.config.mts`, `vitest.integration.config.mts` and
`src/shared/testing/test-helpers.ts`, and adjust the source folders. Tests live next to the file they test and are named
`.spec.ts` (`handler.ts` → `handler.spec.ts`); there is no `test/` folder.

```bash
npm install -D vitest @vitest/coverage-v8
```

```jsonc
// package.json
"typecheck": "tsc --noEmit",
"test": "vitest run --coverage",
"test:watch": "vitest"
```

- Add `coverage/` to `.gitignore`.
- Write, at minimum: one test per handler that invokes it with `buildApiEvent()` (real headers) and
  asserts status code and body, and the wiring checks from `src/project-wiring.spec.ts` (every
  function points to a real handler; committed schemas match their interfaces).
- Set the coverage thresholds once the suite covers the service; do not add a gate that fails on day one.

If the service already has a test suite (mocha, jest), keep it until moving it is its own piece of work. On Node 26, `mocha` 10 fails to start
(`yargs` is loaded as an ES module): move to `mocha@^11`.

## 11. Dependencies and audit

```bash
npm update            # in-range updates only
npm audit fix         # never --force
npm audit --omit=dev  # production: aim for 0
```

Advisories in development tooling that have no fixed release can often be cleared with a scoped
`overrides` entry instead of waiting: see the `overrides` block in the blueprint's `package.json`
(`glob` 14 for `typescript-json-schema`). After adding
one, reinstall the affected package so the lockfile re-resolves, and run the full checks again.

An override may stop being needed after an update: remove them one at a time and run `npm audit` again.

Report what remains and why in the pull request. Take a major version only when there is a reason (an advisory, a
version without support) and step 13 shows the same answers. Known traps:

| Package | What to know |
|---|---|
| `ajv-formats` 3 | `date-time` and `time` now require a time zone: `2020-01-01T00:00:00` is rejected. Safe only if no schema uses `format`. |
| `firebase-admin` 14, `openai` 6 and 7 | No change for the modular API (`firebase-admin/auth`) and chat completions; they drop old Node.js versions. |
| `yamljs` | Unmaintained: use `yaml`. |
| ESLint 10, TypeScript 7, Vitest 5 | Move them in the blueprint first, so every service follows the same versions. |

---

## 12. Local AWS resources → AWS Emulator

The blueprint runs every local AWS resource in [AWS Emulator](https://github.com/aws/aws-emulator),
AWS's own emulator, instead of one tool per service. Read `docs/local-development.md` first. This step
is independent from the others: do it in its own pull request.

1. Copy `local/aws-emulator/Dockerfile`, `docker-compose.yml`, `scripts/local/aws-emulator.js` and
   `scripts/local/deploy-resources.js` unchanged: the Docker Compose project takes the service's
   `package.json` name, and the image is shared between services. Add
   `.aws-emulator/` to `.gitignore`. If the service does not bundle with esbuild, also exclude `local/**`,
   `.aws-emulator/**` and `docker-compose.yml` in `package.patterns`.
2. Copy the `start`, `local:*` and `test:integration` scripts from `package.json`, and add
   `@aws-sdk/client-cloudformation` to `devDependencies`.
3. Make sure every resource the code uses is declared under `resources:` in `serverless.yml`. A table
   or queue that only existed in a `docker-compose.yml`, a `serverless-dynamodb-local` seed or a setup
   script must become CloudFormation in `config/resources/`. If the real resource belongs to another
   stack, declare it for the `local` stage only, with a CloudFormation `Condition`.
4. Remove the old local backends and everything that points at them:

   | Remove | Replace with |
   |--------|--------------|
   | `dynamodb-local` / `amazon/dynamodb-local` container, `serverless-dynamodb-local` | the emulator |
   | ElasticMQ container, `serverless-offline-sqs` endpoint settings | the emulator |
   | `serverless-s3-local`, MinIO | the emulator |
   | `endpoint: 'http://localhost:8000'`, `region: 'localhost'`, `DynamoDBBaseModel.getConfigurations()`, `if (IS_OFFLINE)` branches | a client built with `{}` — `AWS_ENDPOINT_URL` does the rest |
   | hard-coded local credentials in code | nothing: `npm start` provides them |

   Databases that are not AWS APIs (MongoDB, PostgreSQL, Redis) stay as they are.
5. Run `npm start`. If a resource fails to create, follow
   `docs/local-development.md` § "When a resource is not supported".
6. Add an integration test per AWS service the code uses, modelled on
   `src/api/items/items.integration-spec.ts`, and add `npm run test:integration` to CI.

**Check:** `npm run local:reset && npm run test:integration` passes, `npm start` serves a read and a
write that go through each resource, and `git grep -n "localhost:8000\|localhost:9324\|IS_OFFLINE"`
finds nothing in `src/`.

Known limits to plan for: the emulator keeps data in memory only, does not enforce IAM, and did not
deliver SNS messages to SQS subscriptions when this guide was written. A function triggered by a queue
or a schedule is still triggered by `serverless-offline` plugins or invoked by hand.

---

## 13. Folder structure, with proof that no answer changed

Optional, and always its own pull request. Move the code to `src/api`, `src/events` and `src/shared`, with
`spec/request.interface.ts` and its schema in each endpoint.

1. Move with `git mv` from a script that also rewrites the imports, in a commit that changes nothing else: reviewers see
   renames. Update `config/functions/`, the schema and Swagger generators, the lint globs and the coverage configuration.
2. Function names must not change: Lambda would create new functions.
3. Regenerate the schemas and compare them with the committed ones. A different **order** inside an `enum` comes from the
   type checker and changes the text of validation errors: keep the committed file.
4. Compare the resolved configuration before and after, for every stage: `npx serverless print --stage dev --format json`.
   Only handler paths may differ.

**Compare the answers of both versions.** Types and unit tests do not prove that an endpoint still answers the same:

1. Two worktrees, the old version and the new one, each started locally against the same emulated resources, with a
   database created again from the same template before each run.
2. One script that sends the same requests to both, over **every** route: no token, invalid and expired token, missing
   fields, wrong types, unknown ids, other languages and the valid case. Save status, headers and body.
3. Normalise ids, dates and signatures, and compare the two files and the rows left in the database. The result must be
   0 differences.
4. Check the run before trusting it. Every route needs at least one 2xx, and the number of 500 answers must be the
   expected one: two versions that fail in the same way are also "identical".

**Calls to third parties.** AWS Emulator only replaces AWS. Point every other address at a stand-in HTTP server that logs
what it receives, and block the rest. `serverless-offline` runs each function in a worker thread with **its own
environment**: a `NODE_OPTIONS=--require guard.js` set on the main process does not reach the functions. Wrap
`worker_threads.Worker` to pass it on, and prove it with a request that has to be blocked. Addresses written as constants
in the code are the ones that escape.

**Run what would be deployed.** `serverless-offline` takes shortcuts that Lambda does not (`IS_OFFLINE`, its own worker, no
TLS to the database). For a service in production, also run the zips of both versions with `/var/runtime/bootstrap` of the
Lambda images, behind a small HTTP server that speaks the Runtime API, and send them the same requests. Start the container
with `--dns 127.0.0.1`, so nothing outside can be reached. Then compare the CloudFormation templates, and check the
`sslmode` of the real `DATABASE_URL` against a local Postgres with TLS: `pg` verifies the certificate with `require`.

A deploy of this change updates code and handler path separately, so each function can fail for a few seconds: say so in
the pull request.

---

## Definition of done

Run from a clean checkout on Node 26; all of it must pass:

```bash
rm -rf node_modules .serverless .esbuild coverage
npm ci                                   # schemas up to date, no patch step
npm run lint
npm run typecheck
npm test
npm run test:integration                 # needs Docker; only once step 12 is done
npx serverless print --stage dev   > /dev/null     # and every other stage
npx serverless package --stage dev
npm run verify:lambda                    # N of N functions load
npm audit --omit=dev
```

Then start the service locally and call at least one read endpoint, one write endpoint with a valid
body, and one with an invalid body.

The pull request description states: what was changed, the output of the commands above, anything from
this guide that did not apply, and — always — that **no real deployment was made**.

## What this guide deliberately does not do

- Deploy anything.
- Move to upstream Serverless Framework v4 (a different, non-open-source product).
- Change the package manager.
- Raise `tsconfig` `target`.
