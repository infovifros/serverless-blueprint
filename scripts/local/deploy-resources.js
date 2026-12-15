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

async function stackExists(cloudFormation, stackName) {
  try {
    await cloudFormation.send(new DescribeStacksCommand({StackName: stackName}));
    return true;
  } catch (error) {
    if (/does not exist/i.test(error.message)) return false;
    throw error;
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
    TemplateBody: JSON.stringify({AWSTemplateFormatVersion: '2010-09-09', ...template}),
    Capabilities: ['CAPABILITY_NAMED_IAM'],
  };

  process.stdout.write(`→ Creating ${resourceNames.length} resource(s) in the emulator (stack ${stackName})…\n`);

  if (await stackExists(cloudFormation, stackName)) {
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
    const {StackEvents} = await cloudFormation.send(new DescribeStackEventsCommand({StackName: stackName}));
    for (const event of StackEvents.filter((stackEvent) => stackEvent.ResourceStatus.endsWith('_FAILED'))) {
      process.stderr.write(`  ✖ ${event.LogicalResourceId} (${event.ResourceType}): ${event.ResourceStatusReason}\n`);
    }
    throw new Error(
      `Stack ${stackName} ended as ${stack.StackStatus}. The emulator does not implement every resource ` +
        'type or property; see docs/local-development.md § "When a resource is not supported".',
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
