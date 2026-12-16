#!/usr/bin/env node
'use strict';

/**
 * Local AWS for this service, on AWS Emulator (https://github.com/aws/aws-emulator).
 *
 *   node scripts/local/aws-emulator.js <command>
 *
 *   start      up + resources, then `serverless offline` wired to the emulator   (npm start)
 *   up         build the image if needed, start the emulator, wait until healthy (npm run local:up)
 *   resources  create or update the service's AWS resources in the emulator      (npm run local:resources)
 *   reset      restart the emulator with empty state and recreate the resources  (npm run local:reset)
 *   down       stop the emulator; everything in it is discarded                  (npm run local:down)
 *   update     rebuild the image with the newest emulator build, then reset     (npm run local:update)
 *   status     say whether it is running and where                               (npm run local:status)
 *   logs       follow the emulator's log (`logs --no-follow` prints it and exits)  (npm run local:logs)
 *   env        print the shell exports that point the AWS CLI / SDKs at it       (npm run -s local:env)
 *   exec       run any command with that environment, e.g. `exec aws s3 ls`      (npm run local:exec -- …)
 *   test       up + resources, then the integration tests against the emulator   (npm run test:integration)
 *
 * The emulator keeps everything in memory: stopping it discards all data, and the resources are
 * recreated from `serverless.yml` on the next start. It serves HTTPS with a certificate generated on
 * each start, which is why Node has to be started through this script (NODE_EXTRA_CA_CERTS is read
 * once, when the process starts).
 */

const {spawn, spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const STATE_DIRECTORY = path.join(PROJECT_ROOT, '.aws-emulator');
/** Port inside the container. Fixed: the emulator names its certificate folder after it. */
const CONTAINER_PORT = 9297;
/** Port on this machine. Override with AWS_EMULATOR_PORT when 9297 is taken. */
const HOST_PORT = Number(process.env.AWS_EMULATOR_PORT || CONTAINER_PORT);
const CA_CERTIFICATE = path.join(STATE_DIRECTORY, String(CONTAINER_PORT), 'ca.pem');
const LOCAL_STAGE = 'local';
/**
 * Docker Compose project, named after the package so that two services built from this blueprint do
 * not share (or stop) each other's emulator.
 */
const COMPOSE_PROJECT = require(path.join(PROJECT_ROOT, 'package.json'))
  .name.replace(/^@/, '') // `@scope/name`: Docker Compose refuses a project that starts with a symbol
  .replace(/[^a-z0-9_-]/gi, '-')
  .toLowerCase();
/** npx and docker are .cmd shims on Windows, which Node only runs through a shell. */
const USE_SHELL = process.platform === 'win32';
const REGION = process.env.AWS_EMULATOR_REGION || 'us-east-1';

/**
 * Environment that makes the AWS CLI and every AWS SDK talk to the emulator instead of AWS.
 * 127.0.0.1, not localhost: with a host name the SDKs put S3 bucket names in the host, which the
 * emulator rejects.
 */
function emulatorEnvironment() {
  return {
    AWS_ENDPOINT_URL: `https://127.0.0.1:${HOST_PORT}`,
    AWS_REGION: REGION,
    AWS_DEFAULT_REGION: REGION,
    // The emulator runs with --auth off: any value is accepted. Real credentials are never sent.
    AWS_ACCESS_KEY_ID: 'local',
    AWS_SECRET_ACCESS_KEY: 'local',
    // Trust the emulator's certificate: Node reads the first, the AWS CLI and other SDKs the second.
    NODE_EXTRA_CA_CERTS: CA_CERTIFICATE,
    AWS_CA_BUNDLE: CA_CERTIFICATE,
    AWS_EC2_METADATA_DISABLED: 'true',
    AWS_DISABLE_HOST_PREFIX_INJECTION: 'true',
  };
}

/** Variables that would send requests to a real account, or sign them with real credentials. */
const VARIABLES_TO_REMOVE = ['AWS_PROFILE', 'AWS_DEFAULT_PROFILE', 'AWS_SESSION_TOKEN', 'AWS_SECURITY_TOKEN'];

function childEnvironment() {
  const environment = {...process.env, ...emulatorEnvironment()};
  for (const name of VARIABLES_TO_REMOVE) delete environment[name];
  return environment;
}

// Piping the output into `head` or closing the terminal is not an error.
process.stdout.on('error', (error) => {
  if (error.code !== 'EPIPE') throw error;
});

function fail(message) {
  process.stderr.write(`\n✖ ${message}\n`);
  process.exit(1);
}

function info(message) {
  process.stdout.write(`${message}\n`);
}

function compose(composeArguments, options = {}) {
  return spawnSync('docker', ['compose', '--project-name', COMPOSE_PROJECT, ...composeArguments], {
    cwd: PROJECT_ROOT,
    shell: USE_SHELL,
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    env: {
      ...process.env,
      AWS_EMULATOR_PORT: String(HOST_PORT),
      // The container runs as the current user, so the files it writes are readable here (Linux).
      AWS_EMULATOR_UID: String(process.getuid?.() ?? 1000),
      AWS_EMULATOR_GID: String(process.getgid?.() ?? 1000),
    },
  });
}

function requireDocker() {
  const probe = spawnSync('docker', ['info'], {stdio: 'ignore'});
  if (probe.error || probe.status !== 0) {
    fail('Docker is not running. Start Docker Desktop (or the Docker daemon) and try again.');
  }
}

/** True when the emulator container is running and published on the port this run expects. */
function isRunning() {
  const result = compose(['port', 'aws-emulator', String(CONTAINER_PORT)], {capture: true});
  return result.status === 0 && result.stdout.trim().endsWith(`:${HOST_PORT}`);
}

function up() {
  requireDocker();

  // Created here, by the current user: left to Docker it would belong to root on Linux.
  fs.mkdirSync(STATE_DIRECTORY, {recursive: true});

  if (isRunning() && fs.existsSync(CA_CERTIFICATE)) {
    info(`✔ AWS Emulator already running at https://127.0.0.1:${HOST_PORT}`);
    return;
  }

  info('→ Starting AWS Emulator (the first run builds the image, which takes a few minutes)…');
  // Also replaces a container left on another port, or by an older version of the Compose file.
  const result = compose(['up', '--detach', '--wait', '--remove-orphans', 'aws-emulator']);
  if (result.status !== 0) {
    fail(
      `AWS Emulator did not start. See its log with: npm run local:logs\n` +
        `  If port ${HOST_PORT} is taken, choose another: AWS_EMULATOR_PORT=9397 npm start`,
    );
  }
  info(`✔ AWS Emulator is ready at https://127.0.0.1:${HOST_PORT}`);
}

function down() {
  requireDocker();
  compose(['down', '--remove-orphans']);
  fs.rmSync(STATE_DIRECTORY, {recursive: true, force: true});
  info('✔ AWS Emulator stopped. Its data is gone; `npm start` recreates the resources.');
}

function requireRunning() {
  if (!isRunning() || !fs.existsSync(CA_CERTIFICATE)) {
    fail('AWS Emulator is not running. Start it with: npm run local:up');
  }
}

function resources() {
  requireRunning();
  const result = spawnSync(process.execPath, [path.join(__dirname, 'deploy-resources.js'), LOCAL_STAGE], {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
    env: childEnvironment(),
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function status() {
  requireDocker();
  if (!isRunning()) {
    info('AWS Emulator is not running. Start it with: npm run local:up');
    return;
  }
  info(`AWS Emulator is running at https://127.0.0.1:${HOST_PORT}`);
  const version = compose(['exec', '--no-TTY', 'aws-emulator', 'aws-emulator', '--version'], {capture: true});
  if (version.status === 0) info(version.stdout.trim().split('\n').slice(0, 2).join(', '));
  info(`CA certificate: ${CA_CERTIFICATE}`);
  info('Use the AWS CLI against it with: npm run local:exec -- aws dynamodb list-tables');
}

function printEnvironment() {
  const lines = Object.entries(emulatorEnvironment()).map(([name, value]) => `export ${name}='${value}'`);
  lines.push(`unset ${VARIABLES_TO_REMOVE.join(' ')}`);
  process.stdout.write(`${lines.join('\n')}\n`);
}

/** Replaces this process with a child that inherits the terminal, and exits with its code. */
function runForeground(command, commandArguments) {
  const child = spawn(command, commandArguments, {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
    env: childEnvironment(),
    shell: USE_SHELL,
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => child.kill(signal));
  }
  child.on('error', (error) => fail(`Could not run ${command}: ${error.message}`));
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}

function start(extraArguments) {
  up();
  resources();
  info('→ Starting serverless offline against the emulator…\n');
  runForeground('npx', [
    'serverless',
    'offline',
    'start',
    '--stage',
    LOCAL_STAGE,
    '--noPrependStageInUrl',
    ...extraArguments,
  ]);
}

/**
 * The environment `serverless.yml` gives the functions in the local stage (table names, flags, …), so
 * the integration tests see what a function sees under `serverless offline`.
 */
function localFunctionEnvironment() {
  const result = spawnSync('npx', ['serverless', 'print', '--stage', LOCAL_STAGE, '--format', 'json'], {
    cwd: PROJECT_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: USE_SHELL,
  });
  if (result.status !== 0) fail(`"serverless print --stage ${LOCAL_STAGE}" failed:\n${result.stdout}${result.stderr}`);

  const configuration = JSON.parse(result.stdout.slice(result.stdout.indexOf('{')));
  const environment = {};
  for (const [name, value] of Object.entries(configuration.provider?.environment ?? {})) {
    if (['string', 'number', 'boolean'].includes(typeof value)) environment[name] = String(value);
  }
  return environment;
}

function integrationTests(extraArguments) {
  up();
  resources();
  info('→ Running the integration tests against the emulator…\n');
  Object.assign(process.env, localFunctionEnvironment());
  runForeground('npx', ['vitest', 'run', '--config', 'vitest.integration.config.mts', ...extraArguments]);
}

function exec(commandLine) {
  if (commandLine.length === 0) fail('Nothing to run. Example: npm run local:exec -- aws sqs list-queues');
  requireRunning();
  runForeground(commandLine[0], commandLine.slice(1));
}

const [command, ...rest] = process.argv.slice(2);

switch (command) {
  case 'start':
    start(rest);
    break;
  case 'up':
    up();
    break;
  case 'resources':
    resources();
    break;
  case 'reset':
    down();
    up();
    resources();
    break;
  case 'down':
    down();
    break;
  case 'update':
    requireDocker();
    info('→ Rebuilding the image with the newest AWS Emulator build…');
    if (compose(['build', '--pull', '--no-cache', 'aws-emulator']).status !== 0) fail('The image could not be built.');
    down();
    up();
    resources();
    break;
  case 'status':
    status();
    break;
  case 'logs':
    requireDocker();
    compose(['logs', '--tail', '200', ...(rest.includes('--no-follow') ? [] : ['--follow']), 'aws-emulator']);
    break;
  case 'env':
    printEnvironment();
    break;
  case 'exec':
    exec(rest);
    break;
  case 'test':
    integrationTests(rest);
    break;
  default:
    fail('Usage: node scripts/local/aws-emulator.js <start|up|resources|reset|down|update|status|logs|env|exec|test>');
}
