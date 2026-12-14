#!/usr/bin/env bash
# ─── Verify the packaged service on the real Lambda runtime ───────────────────
#
# Packages the service exactly as a deploy would, unpacks the zip into the official AWS Lambda
# Node.js image and loads every handler there. Nothing is deployed and no AWS credentials are used.
#
# serverless-offline runs handlers on your local Node, which is more permissive than Lambda: it
# happily loads ESM-only dependencies and handlers with a callback parameter. This check catches
# both before a deploy does.
#
# Usage:
#   npm run verify:lambda                 # stage dev, image tag taken from provider.runtime
#   bash scripts/verify-lambda-runtime.sh prod
#
# Handlers that read environment variables while loading can get them through LAMBDA_VERIFY_ENV:
#   LAMBDA_VERIFY_ENV="OPENAI_API_KEY=x GOOGLE_MAPS_API_KEY=x" npm run verify:lambda
#
# Requires Docker.
# ──────────────────────────────────────────────────────────────────────────────

set -euo pipefail

STAGE="${1:-dev}"
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_ROOT"

if ! docker info >/dev/null 2>&1; then
  echo "Docker is not running. Start Docker and run this again." >&2
  exit 1
fi

echo "→ Reading the service configuration (stage: $STAGE)…"
SERVICE_CONFIG_JSON="$(npx serverless print --stage "$STAGE" --format json)"

read_config() {
  node -e '
    const config = JSON.parse(process.argv[1]);
    const handlers = [...new Set(Object.values(config.functions ?? {}).map((fn) => fn.handler).filter(Boolean))];
    const output = {
      service: config.service,
      nodeMajor: (String(config.provider?.runtime ?? "").match(/^nodejs(\d+)\.x$/) ?? [])[1] ?? "",
      handlers: JSON.stringify(handlers),
    };
    process.stdout.write(String(output[process.argv[2]]));
  ' "$SERVICE_CONFIG_JSON" "$1"
}

SERVICE_NAME="$(read_config service)"
NODE_MAJOR="$(read_config nodeMajor)"
HANDLERS_JSON="$(read_config handlers)"

if [[ -z "$NODE_MAJOR" ]]; then
  echo "provider.runtime is not a nodejsNN.x runtime; nothing to verify." >&2
  exit 1
fi

echo "→ Packaging $SERVICE_NAME…"
npx serverless package --stage "$STAGE" >/dev/null

PACKAGE_ZIP="$PROJECT_ROOT/.serverless/$SERVICE_NAME.zip"
UNPACKED_DIR="$(mktemp -d)"
trap 'rm -rf "$UNPACKED_DIR"' EXIT
unzip -q "$PACKAGE_ZIP" -d "$UNPACKED_DIR"

PACKAGE_SIZE_MB="$(du -m "$PACKAGE_ZIP" | cut -f1)"
echo "→ Package: ${PACKAGE_SIZE_MB} MB zipped (Lambda limit: 50 MB direct upload, 250 MB unzipped)"

EXTRA_ENV_ARGS=()
for env_pair in ${LAMBDA_VERIFY_ENV:-}; do
  EXTRA_ENV_ARGS+=(-e "$env_pair")
done

echo "→ Loading every handler in public.ecr.aws/lambda/nodejs:${NODE_MAJOR}…"
docker run --rm \
  --entrypoint /var/lang/bin/node \
  -v "$UNPACKED_DIR:/var/task:ro" \
  -v "$PROJECT_ROOT/scripts/verify-lambda-runtime.js:/opt/verify-lambda-runtime.js:ro" \
  -e HANDLERS_JSON="$HANDLERS_JSON" \
  -e SERVICE_NAME="$SERVICE_NAME" \
  -e SERVICE_STAGE="$STAGE" \
  -e AWS_REGION="us-east-1" \
  -e AWS_ACCESS_KEY_ID="verify" \
  -e AWS_SECRET_ACCESS_KEY="verify" \
  ${EXTRA_ENV_ARGS[@]+"${EXTRA_ENV_ARGS[@]}"} \
  "public.ecr.aws/lambda/nodejs:${NODE_MAJOR}" \
  --no-experimental-require-module /opt/verify-lambda-runtime.js
