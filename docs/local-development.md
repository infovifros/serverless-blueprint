# Local development on AWS Emulator

Locally, every AWS resource this service uses lives in **[AWS Emulator](https://github.com/aws/aws-emulator)**,
AWS's own emulator of the AWS APIs ([user guide](https://docs.aws.amazon.com/emulator/latest/userguide/what-is-service.html)).
One container serves DynamoDB, SQS, S3, SNS, SSM Parameter Store, Secrets Manager, EventBridge and
CloudFormation. There is no DynamoDB Local, ElasticMQ, `serverless-s3-local` or similar: one tool, one
port, one way of doing things.

The Lambda functions and the HTTP API still run in `serverless-offline`, on your machine's Node.js 26.

```
  curl / Postman / app
          │ http://localhost:4000
          ▼
  serverless-offline ── runs the handlers of src/ on Node.js 26
          │ AWS SDK v3, https://127.0.0.1:9297
          ▼
  AWS Emulator (Docker) ── DynamoDB, SQS, S3, SNS, SSM, Secrets Manager, EventBridge, …
```

## Requirements

- Docker, running (Docker Desktop, Colima, Rancher Desktop, or the Docker daemon on Linux).
- Node.js 26 (`nvm use`).
- Optional: the AWS CLI v2, to look inside the emulator.

## Daily use

```bash
npm start
```

That one command:

1. starts the emulator (the first run builds its image: a few minutes and about 2 GB; later starts take
   about five seconds),
2. creates the resources declared in `serverless.yml` inside it,
3. starts `serverless-offline` on http://localhost:4000, wired to the emulator.

Stop the API with `Ctrl+C`. The emulator keeps running, so the next `npm start` is fast and your data
is still there.

| Command | What it does |
|---------|--------------|
| `npm start` | Emulator + resources + API on port 4000 |
| `npm run local:up` | Start only the emulator |
| `npm run local:resources` | Create or update the resources of `serverless.yml` in the emulator |
| `npm run local:reset` | Restart the emulator empty and recreate the resources |
| `npm run local:down` | Stop the emulator (all its data is discarded) |
| `npm run local:update` | Rebuild the image with the newest emulator build, then reset |
| `npm run local:status` | Whether it is running, and where |
| `npm run local:logs` | Follow the emulator's log (`-- --no-follow` prints it and exits) |
| `npm run local:exec -- <command>` | Run any command pointed at the emulator |
| `npm run -s local:env` | Print the shell exports that point a terminal at the emulator |
| `npm run test:integration` | Run the integration tests against the emulator |

Ports already taken? `npm start -- --httpPort 4710 --lambdaPort 4711` moves the API, and
`AWS_EMULATOR_PORT=9397 npm start` moves the emulator (use the same variable with the other
`local:*` commands).

## Looking inside the emulator

With the AWS CLI:

```bash
npm run local:exec -- aws dynamodb list-tables
npm run local:exec -- aws dynamodb scan --table-name serverless-blueprint-local-items
npm run local:exec -- aws sqs list-queues
```

Or point a whole terminal at it, and use `aws`, a script or a GUI client from there:

```bash
eval "$(npm run -s local:env)"
aws s3 ls
```

`local:exec` and `local:env` also remove `AWS_PROFILE` and any session token, so a command run this way
cannot reach a real AWS account by accident.

## Adding a resource

Resources are described **once**, as CloudFormation, in `config/resources/*.yml`. `serverless deploy`
creates them in AWS; `npm start` creates the same ones in the emulator. There is no second, local-only
definition to keep in sync.

To add, for example, a queue:

1. Give it a name in `serverless.yml`, next to the others:

   ```yaml
   custom:
     jobsQueueName: ${self:service}-${self:provider.stage}-jobs
   ```

2. Describe it in a new `config/resources/sqs.yml` and list that file under `resources:` in
   `serverless.yml`:

   ```yaml
   Resources:
     JobsQueue:
       Type: AWS::SQS::Queue
       Properties:
         QueueName: ${self:custom.jobsQueueName}
   ```

3. Allow the functions to use it, under `provider.iam.role.statements`
   (`Resource: !GetAtt JobsQueue.Arn`).
4. Pass what the code needs as an environment variable, in **both** `config/env/local.yml` and
   `config/env/dev.yml`. Prefer a value built from a name (`${self:custom.jobsQueueName}`) over
   `!Ref` / `!GetAtt`: `serverless-offline` does not resolve CloudFormation functions in environment
   variables.
5. Run `npm run local:resources` (or just `npm start`).

In the code, create the AWS SDK client **with no endpoint, region or credentials**:

```typescript
const sqsClient = new SQSClient({});
```

Deployed, the Lambda runtime provides them. Locally, `npm start` sets `AWS_ENDPOINT_URL`, which the AWS
SDK reads on its own. Code that branches on "am I local?" is code that is never tested locally: do not
write it.

For SQS, address the queue by name (`GetQueueUrl`) or build its URL from `AWS_ENDPOINT_URL` locally:
a queue URL is the one thing that differs between the emulator and AWS.

## The example: items in DynamoDB

`src/shared/store/` shows the pattern end to end:

- `item.store.ts` — the `Item` model and the `ItemStore` contract the business logic depends on.
- `dynamodb-item.store.ts` — the implementation, on `DynamoDBBaseModel` from
  `@vifros/aws-serverless-core`. Same code locally (emulator) and deployed (AWS).
- `index.ts` — `getItemStore()`, which builds the store on first use.
- `config/resources/dynamodb.yml` — the table.

Unit tests (`npm test`) replace the store with `src/shared/testing/in-memory-item.store.ts` and need no Docker.
Integration tests (`npm run test:integration`, `src/api/items/items.integration-spec.ts`) run the real handlers against the
emulator's DynamoDB, and refuse to start if `AWS_ENDPOINT_URL` is not the local emulator.

## Things to know

- **Everything is in memory.** `npm run local:down`, `local:reset`, or restarting Docker discards all
  data. The resources come back on the next `npm start`; the data does not. Put data you always need
  in a script you can re-run, or create it through the API.
- **`DeletionPolicy: Retain` is ignored locally.** In AWS it keeps a table when its stack is deleted.
  In the emulator every resource is deleted with its stack, so a failed attempt leaves nothing behind
  and `npm run local:resources` can simply be run again after fixing the definition. Its error output
  names the resource and the reason.
- **Several services on one machine.** Each has its own emulator container (the Docker Compose project
  is the `package.json` name) and needs its own port: `AWS_EMULATOR_PORT=9397 npm start`.
- **HTTPS with a certificate generated on each start.** The emulator writes it to
  `.aws-emulator/9297/ca.pem` (git-ignored). Node reads `NODE_EXTRA_CA_CERTS` only when the process
  starts, which is why the API, the tests and ad-hoc commands are launched through
  `scripts/local/aws-emulator.js`. A process started on its own (an IDE run configuration, a debugger)
  needs the variables from `npm run -s local:env`.
- **`127.0.0.1`, not `localhost`,** in `AWS_ENDPOINT_URL`. With a host name the SDKs address S3 buckets
  as `bucket.localhost`, which the emulator does not serve.
- **No request signing.** The emulator runs with `--auth off`, bound to `127.0.0.1`: any credentials
  work, none expire, and nothing real is ever sent. It also runs with `--telemetry off`.
- **Account `000000000000`, region `us-east-1`.** ARNs look like
  `arn:aws:dynamodb:us-east-1:000000000000:table/serverless-blueprint-local-items`.
- **IAM is not enforced.** A missing permission only shows up in AWS. Review
  `provider.iam.role.statements` whenever the code calls a new action.
- **The functions do not run in the emulator.** `serverless-offline` runs them, so event sources
  (an SQS queue or a schedule triggering a function) are not wired locally by this blueprint. Invoke the
  handler directly (`npx serverless invoke local --function <name> --data '{…}'`, through
  `npm run local:exec --`) or cover it with a test.
- **`serverless-offline` is more permissive than Lambda.** Run `npm run verify:lambda` before a deploy.

## What has been verified

Checked with emulator `1.0.1234` (2026-12-14) and AWS SDK for JavaScript v3, on Node.js 26:

| Service | Verified |
|---------|----------|
| DynamoDB | Tables with sort key and GSI, put/get/update/delete, conditions, query with paging, scan, transactions, batch get, TTL settings |
| SQS | Standard and FIFO queues, dead-letter redrive policy, send/receive/delete, message attributes |
| S3 | Buckets, put/get/list, presigned URLs |
| SSM Parameter Store | `String` and `SecureString`, get by name and by path |
| Secrets Manager | Create and read a secret |
| EventBridge | Rules and `PutEvents` |
| SNS | Topics, subscriptions and `Publish` are accepted. **Delivery to an SQS subscription was not observed** — do not rely on SNS fan-out locally |
| CloudFormation | Create and update a stack with DynamoDB, SQS, S3, SNS and SSM resources |

The emulator is new and does not implement every API or property. An operation it does not know
answers HTTP 501.

### When a resource is not supported

If `npm start` stops at "Creating resources" with a failed resource, the emulator does not support that
resource type or one of its properties.

1. Read the reason printed next to the resource, and `npm run local:logs`.
2. If it is a property that only matters in AWS (encryption, point-in-time recovery, tags), keep it for
   deployed stages only, with a per-stage value in `custom` — not by removing it.
3. If the whole resource type is unsupported, keep it in `config/resources/`, and leave it out of the
   `local` stage with a condition (`Condition: IsDeployed`). Say so in a comment next to it.

Do not add a second emulator for that one resource.

## CI

`.github/workflows/validations.yml` runs `npm run test:integration` on every pull request. GitHub's
Ubuntu runners ship with Docker, so the job builds the emulator image and runs the tests with no extra
setup.

## Updating the emulator

`local/aws-emulator/Dockerfile` installs the current long-term-support package (`LTS/latest`), so the
image holds the build that was current on the day it was built. To take the newest one:

```bash
npm run local:update        # rebuilds the image, restarts the emulator empty, recreates the resources
npm run test:integration    # confirm the service still works on it
```

`npm run local:status` prints the version in use. The image (`aws-emulator:local`, about 2 GB) is shared
by every service built from this blueprint on the same machine; each service still runs its own
container, under a Docker Compose project named after its `package.json` name.
