# serverless-blueprint

Production-ready AWS Serverless starter built on [`@vifros/aws-serverless-core`](https://github.com/infovifros/aws-serverless-core).

Ships with a fully-functional CRUD API (entity: **Item**) on DynamoDB that demonstrates the recommended patterns for the platform.

Locally, every AWS resource lives in [AWS Emulator](https://github.com/aws/aws-emulator), AWS's own emulator of the AWS APIs: `npm start` brings up the emulator, the resources and the API. See [docs/local-development.md](docs/local-development.md).

---

## Requirements

- **Node.js 26** (`.nvmrc` / `.node-version` — run `nvm use`). The service deploys on the Lambda `nodejs26.x` runtime.
- npm 9.1.2 or newer.
- **Docker**, running — for the local AWS Emulator.

The `serverless` command comes from [osls](https://github.com/oss-serverless/osls), the maintained MIT fork of the Serverless Framework (osls 4.x). It is installed locally by `npm install`; always run it as `npx serverless` or through the npm scripts, not from a global install.

## Quick start

```bash
git clone <your-repo-url>
cd serverless-blueprint
nvm use          # Node 26
npm install
npm start
# → AWS Emulator started, resources created, API running at http://localhost:4000
```

The first `npm start` builds the emulator image (a few minutes, about 2 GB). After that it takes seconds.

Open Swagger UI: [http://localhost:4000/v1/swagger](http://localhost:4000/v1/swagger)

Port 4000 already taken? Pick others for this run: `npm start -- --httpPort 4710 --lambdaPort 4711`.
Emulator port 9297 taken? `AWS_EMULATOR_PORT=9397 npm start`.

Stop the emulator with `npm run local:down`, or start again from empty with `npm run local:reset`.

---

## Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/v1/items` | List all items (optional `?page=1&limit=20`) |
| `GET` | `/v1/items/:id` | Get a single item by UUID |
| `POST` | `/v1/items` | Create a new item |
| `PUT` | `/v1/items/:id` | Partially update an item |
| `DELETE` | `/v1/items/:id` | Delete an item (returns 204) |
| `GET` | `/v1/swagger` | Interactive Swagger UI |
| `GET` | `/v1/swagger.json` | Raw OpenAPI 3.0 spec |

Items are stored in a DynamoDB table (`config/resources/dynamodb.yml`). Locally the table lives in the emulator and starts empty; its data lasts until `npm run local:down` or `npm run local:reset`.

---

## Test with Postman

Import both files from the `docs/postman/` folder:

1. `docs/postman/serverless-blueprint.collection.json` — 7 ready-to-use requests
2. `docs/postman/serverless-blueprint.environment.json` — sets `baseUrl = http://localhost:4000`

Run requests in order: **List → Create → Get → Update → Delete**.
The Create request auto-stores the returned `id` in the `itemId` environment variable.

---

## Create a new endpoint with Claude Code

Open this project in Claude Code and run:

```
/project:new-endpoint
```

Describe what you need in plain English:

> *"I want a POST endpoint at `/v1/orders` called `create-order` that accepts `productId` (UUID, required), `quantity` (integer ≥ 1), and `notes` (string, optional)."*

Claude will create all required files and update all configuration automatically.

---

## Project structure

```
serverless-blueprint/
├── src/
│   ├── api/                  HTTP Lambdas (API Gateway connected), grouped by domain
│   │   ├── items/            CRUD for the Item resource
│   │   │   └── <action>/
│   │   │       ├── handler.ts             Lambda entry point — thin, no logic
│   │   │       ├── handler.spec.ts        Its tests, next to it
│   │   │       ├── <action>.ts            Business logic function
│   │   │       ├── <action>.spec.ts       Its tests, next to it
│   │   │       └── spec/
│   │   │           ├── request.interface.ts   Request type extending Request
│   │   │           └── schemaValidator.json   AJV schema (auto-generated, POST/PUT/PATCH)
│   │   └── docs/             Swagger UI + JSON spec handlers
│   ├── events/               Non-HTTP Lambda handlers (scheduled, SQS, EventBridge)
│   │   └── system/warm-up/   Keeps HTTP functions warm on a schedule
│   └── shared/
│       ├── enums/            Shared string enums (error messages, etc.)
│       ├── interfaces/       Base request / response interfaces
│       ├── store/            Item model, the ItemStore contract and its DynamoDB implementation
│       └── testing/          Test helpers and the in-memory ItemStore used by unit tests (never deployed)
├── config/
│   ├── env/                  Stage-specific environment variables (local.yml, dev.yml)
│   ├── functions/            Serverless function definitions, one file per domain
│   └── resources/            AWS resources as CloudFormation (deployed to AWS and to the emulator)
├── local/aws-emulator/       Dockerfile of the local AWS Emulator
├── docs/
│   ├── openapi/swagger-v1.json   Generated OpenAPI spec — commit this file
│   └── postman/              Postman collection + environment — import to test
├── scripts/
│   ├── local/                Local AWS: emulator lifecycle and resource creation
│   ├── schema-generator.sh   Generates JSON schemas from TS interfaces
│   └── generate-swagger.js   Generates docs/openapi/swagger-v1.json from function configs
├── docker-compose.yml        The local AWS Emulator service
└── serverless.yml            Main Serverless Framework config
```

---

## Scripts

| Command | Description |
|---------|-------------|
| `npm start` | Start the AWS Emulator, create the resources and start serverless-offline on port 4000 |
| `npm run local:up` / `local:down` / `local:reset` | Start, stop, or empty and recreate the local AWS Emulator |
| `npm run local:update` | Rebuild the emulator image with the newest build, then reset |
| `npm run local:resources` | Create or update the resources of `serverless.yml` in the emulator |
| `npm run local:exec -- <command>` | Run a command against the emulator, e.g. `aws dynamodb list-tables` |
| `npm run typecheck` | Type-check the project (the bundler and the test runner do not) |
| `npm test` | Run the unit tests (Vitest) with a coverage gate, no Docker needed |
| `npm run test:watch` | Unit tests in watch mode |
| `npm run test:integration` | Run the integration tests against the emulator |
| `npm run verify:lambda` | Load every handler in the real Lambda Node.js image, without deploying (needs Docker) |
| `npm run lint` | ESLint across all source files |
| `npm run lint:fix` | Auto-fix lint issues |
| `npm run schema` | Regenerate JSON schemas from TypeScript interfaces |
| `npm run swagger` | Regenerate `docs/openapi/swagger-v1.json` from function configs |

---

## Adding a new endpoint (manually)

1. Create `src/api/<domain>/<action-name>/` with:
   - `handler.ts` — Lambda entry point (thin, no business logic)
   - `<action-name>.ts` — Business logic function
   - `spec/request.interface.ts` — Request type
   - `spec/schemaValidator.json` — AJV schema, generated (POST/PUT/PATCH only)

2. Add the function to `config/functions/<domain>.yml`

3. If new domain: add `${file(config/functions/<domain>.yml)}` to `serverless.yml`

4. Update `scripts/schema-generator.sh` and `SCHEMA_MAP` in `scripts/generate-swagger.js` (POST/PUT/PATCH only)

5. Add the function name to `FUNCTIONS_TO_WARM` in `src/events/system/warm-up/handler.ts`

6. Run `npm run schema && npm run swagger` to regenerate the schemas and the OpenAPI spec

7. Add `<action>.spec.ts` and `handler.spec.ts` next to the files they test, and run `npm run lint && npm run typecheck && npm test`

Or just use `/project:new-endpoint` in Claude Code — it does all of this automatically.

---

## Upgrading an existing service

Already have a service and want it on Node.js 26, osls and the current core library?
[`docs/adopting-in-an-existing-service.md`](docs/adopting-in-an-existing-service.md) is a step-by-step
procedure written so an AI agent can follow it without further research: what to change, why, and how
to check each step, ending with a verification on the real Lambda runtime.

---

## Deploy to AWS

```bash
# Deploy to dev stage
npm run deploy:dev

# Make sure you have AWS credentials configured:
aws configure
```

Update `config/env/dev.yml` with your actual AWS resource ARNs before deploying.

The deploy creates the resources declared in `config/resources/` (the items table, kept on stack removal).

---

## Schema generation note

JSON schema files in `src/api/<domain>/<action>/spec/schemaValidator.json` are committed to source control.
They can be regenerated from TypeScript interfaces by running `npm run schema`.
The `postinstall` script attempts regeneration automatically but skips gracefully
if the generator encounters compatibility issues — the committed files are always used as fallback.
