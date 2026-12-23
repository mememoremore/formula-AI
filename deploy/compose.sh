#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ -f compose.release.yaml ]; then
  set -- -f compose.release.yaml "$@"
fi
exec docker compose --project-name formula-ai-prod --env-file deploy/.env.production -f compose.production.yaml "$@"
