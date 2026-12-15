#!/usr/bin/env node
'use strict';

/**
 * Creates (or updates) this service's AWS resources in the local AWS Emulator.
 *
 * The resources are not described a second time for local use: this script reads the `resources`
 * section of `serverless.yml`, exactly as a deploy would resolve it for the `local` stage, and sends it
 * to the emulator as a CloudFormation stack. Add a table, a queue or a bucket to `serverless.yml` and it
 * exists locally on the next `npm start`.
 *
 * Run through `scripts/local/aws-emulator.js`, which provides the environment (endpoint, certificate).
 */

const {spawnSync} = require('node:child_process');
const path = require('node:path');
const {
  CloudFormationClient,
  CreateStackCommand,
  DeleteStackCommand,
  DescribeEventsCommand,
  DescribeStackEventsCommand,
  DescribeStacksCommand,
  UpdateStackCommand,
} = require('@aws-sdk/client-cloudformation');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const stage = process.argv[2] || 'local';
const POLL_INTERVAL_MILLISECONDS = 500;
const TIMEOUT_MILLISECONDS = 120_000;

if (!process.env.AWS_ENDPOINT_URL) {
  process.stderr.write('✖ AWS_ENDPOINT_URL is not set. Run this through: npm run local:resources\n');
  process.exit(1);
}

/** The service configuration with every `${…}` variable resolved, as `serverless print` gives it. */
function readServiceConfiguration() {
  const result = spawnSync('npx', ['serverless', 'print', '--stage', stage, '--format', 'json'], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32', // npx is a .cmd shim on Windows
  });
  if (result.status !== 0) {
    process.stderr.write(result.stdout + result.stderr);
    throw new Error(`"serverless print --stage ${stage}" failed`);
  }
  // Warnings may precede the JSON document.
  return JSON.parse(result.stdout.slice(result.stdout.indexOf('{')));
}

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function waitForStack(cloudFormation, stackName) {
  const deadline = Date.now() + TIMEOUT_MILLISECONDS;
  for (;;) {
    const {Stacks} = await cloudFormation.send(new DescribeStacksCommand({StackName: stackName}));
    const stack = Stacks[0];
    if (!stack.StackStatus.endsWith('_IN_PROGRESS')) return stack;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for stack ${stackName}`);
    await sleep(POLL_INTERVAL_MILLISECONDS);
  }
}

/**
 * The template for the emulator: the one of `serverless.yml`, minus the retention policies.
 *
 * In AWS, `DeletionPolicy: Retain` protects real data when a stack is deleted. Locally the data is
 * disposable, and a retained table or queue would outlive a failed attempt and collide by name with
 * the next one. So here every resource is deleted with its stack.
 */
function buildLocalTemplate(template) {
  const resources = {};
  for (const [name, resource] of Object.entries(template.Resources)) {
    const {DeletionPolicy: _deletionPolicy, UpdateReplacePolicy: _updateReplacePolicy, ...localResource} = resource;
    resources[name] = localResource;
  }
  return {AWSTemplateFormatVersion: '2010-09-09', ...template, Resources: resources};
}

/** Every reason the emulator gives for a failed stack: resource failures and validation errors. */
async function readFailureReasons(cloudFormation, stackName) {
  const reasons = new Set();

  const {StackEvents = []} = await cloudFormation.send(new DescribeStackEventsCommand({StackName: stackName}));
  for (const event of StackEvents) {
    const isResourceFailure =
      event.ResourceStatus?.endsWith('_FAILED') && event.ResourceType !== 'AWS::CloudFormation::Stack';
    if (isResourceFailure) {
      reasons.add(`${event.LogicalResourceId} (${event.ResourceType}): ${event.ResourceStatusReason}`);
    }
  }

  try {
    const {OperationEvents = []} = await cloudFormation.send(
      new DescribeEventsCommand({StackName: stackName, Filters: {FailedEvents: true}}),
    );
    for (const event of OperationEvents) {
      if (event.ValidationStatusReason) {
        reasons.add(`${event.LogicalResourceId} (${event.ResourceType}): ${event.ValidationStatusReason}`);
      }
    }
  } catch {
    // Validation details are a bonus; the resource failures above are enough to act on.
  }

  return [...reasons];
}

/** The stack's status, or undefined when it does not exist. */
async function readStackStatus(cloudFormation, stackName) {
  try {
    const {Stacks} = await cloudFormation.send(new DescribeStacksCommand({StackName: stackName}));
    return Stacks[0].StackStatus;
  } catch (error) {
    if (/does not exist/i.test(error.message)) return undefined;
    throw error;
  }
}

/** A stack whose creation failed cannot be updated: CloudFormation only lets it be deleted. */
const STATUSES_TO_RECREATE = ['CREATE_FAILED', 'ROLLBACK_COMPLETE', 'ROLLBACK_FAILED', 'DELETE_FAILED'];

async function deleteStack(cloudFormation, stackName) {
  await cloudFormation.send(new DeleteStackCommand({StackName: stackName}));
  const deadline = Date.now() + TIMEOUT_MILLISECONDS;
  for (;;) {
    const status = await readStackStatus(cloudFormation, stackName);
    if (status === undefined || status === 'DELETE_COMPLETE') return;
    if (status === 'DELETE_FAILED') throw new Error(`Could not delete stack ${stackName}. Run: npm run local:reset`);
    if (Date.now() > deadline) throw new Error(`Timed out deleting stack ${stackName}`);
    await sleep(POLL_INTERVAL_MILLISECONDS);
  }
}

async function main() {
  const configuration = readServiceConfiguration();
  const template = configuration.resources;
  const resourceNames = Object.keys(template?.Resources ?? {});

  if (resourceNames.length === 0) {
    process.stdout.write('✔ serverless.yml declares no resources; nothing to create.\n');
    return;
  }

  const stackName = `${configuration.service}-${stage}-resources`;
  const cloudFormation = new CloudFormationClient({});
  const parameters = {
    StackName: stackName,
    TemplateBody: JSON.stringify(buildLocalTemplate(template)),
    Capabilities: ['CAPABILITY_NAMED_IAM'],
  };

  process.stdout.write(`→ Creating ${resourceNames.length} resource(s) in the emulator (stack ${stackName})…\n`);

  let existingStatus = await readStackStatus(cloudFormation, stackName);
  if (STATUSES_TO_RECREATE.includes(existingStatus)) {
    process.stdout.write(`  The previous attempt ended as ${existingStatus}; recreating the stack.\n`);
    await deleteStack(cloudFormation, stackName);
    existingStatus = undefined;
  }

  if (existingStatus !== undefined && existingStatus !== 'DELETE_COMPLETE') {
    try {
      await cloudFormation.send(new UpdateStackCommand(parameters));
    } catch (error) {
      if (!/No updates are to be performed/i.test(error.message)) throw error;
      process.stdout.write('✔ Resources are already up to date.\n');
      return;
    }
  } else {
    await cloudFormation.send(new CreateStackCommand(parameters));
  }

  const stack = await waitForStack(cloudFormation, stackName);

  if (!['CREATE_COMPLETE', 'UPDATE_COMPLETE'].includes(stack.StackStatus)) {
    const reasons = await readFailureReasons(cloudFormation, stackName);
    for (const reason of reasons) process.stderr.write(`  ✖ ${reason}\n`);
    if (reasons.some((reason) => /already exists/i.test(reason))) {
      process.stderr.write(
        '  A resource with that name was created outside this stack. Start clean: npm run local:reset\n',
      );
    }
    throw new Error(
      `Stack ${stackName} ended as ${stack.StackStatus}. Fix the cause above and run: npm run local:resources\n` +
        '  If the emulator does not support the resource, see docs/local-development.md § "When a resource is not supported".',
    );
  }

  for (const name of resourceNames) {
    process.stdout.write(`  ✔ ${name} (${template.Resources[name].Type})\n`);
  }
}

main().catch((error) => {
  process.stderr.write(`\n✖ ${error.message}\n`);
  process.exit(1);
});
