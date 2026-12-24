#!/bin/bash
set -euo pipefail
umask 077
cd /home/ubuntu/formula-ai
state=/var/lib/formula-release
source /usr/local/lib/formula-release/web-bundle.sh
exec 9>"$state/lock"
flock -n 9
release=$1
allow_migration=$2
backend=$3
app="ghcr.io/mememoremore/formula-ai-prod-app@sha256:$4"
recognition="ghcr.io/mememoremore/formula-ai-prod-recognition@sha256:$5"
current=compose.release.yaml
candidate="$state/candidate.yaml"
previous="$state/before.yaml"
compose() { sh deploy/compose.sh "$@"; }

worker=$app
web=$app
bundle=${6:-}
mount=
available() { df -Pm . | awk 'NR==2 {print $4}'; }
if [[ -f $current && $(head -1 "$current") == "# backend $backend" ]]; then
  worker=$(docker inspect -f '{{.Config.Image}}' formula-ai-prod-worker-1)
  if can_use_web_bundle "$allow_migration" "$bundle" "$worker" "$recognition" "$current"; then
    test "$(available)" -gt 1536
    prepare_web_bundle "$state/web" "$release" "$bundle" "$worker"
    web=$worker
    mount="      - $state/web/$bundle:/app/.output:ro"
  fi
fi

cat > "$candidate" <<EOF
# backend $backend
services:
  initialize:
    image: $web
  web:
    image: $web
    environment:
      FORMULA_RELEASE_MARKER: /run/formula/release
    volumes:
      - /var/lib/formula-release/public:/run/formula:ro
$mount
  worker:
    image: $worker
  recognition:
    image: $recognition
EOF

next() {
  docker compose --project-name formula-ai-prod --env-file deploy/.env.production \
    -f compose.production.yaml -f "$candidate" "$@"
}

next config --quiet
changed=true
if cmp -s "$candidate" "$current"; then
  changed=false
  echo 'Images already deployed'
elif [[ -z "$mount" ]]; then
  test "$(available)" -gt 3072
  next pull --policy missing web worker recognition
fi
test "$(available)" -gt 1024

migrate=false
if ! status=$(next --profile setup run --rm --no-deps initialize node node_modules/prisma/build/index.js migrate status 2>&1); then
  printf '%s\n' "$status"
  grep -Eq '^Following migrations? have not yet been applied:' <<< "$status" || exit 1
  [[ $allow_migration == true ]] || { echo 'Review migration status before approval'; exit 1; }
  migrate=true
fi

# A confirmation retry must not replace the last known rollback version.
if [[ $changed == true && -f $current ]]; then
  cp "$current" "$state/rollback.yaml"
elif [[ ! -f $state/rollback.yaml || ! -f $current ]]; then
  printf 'services: {}\n' > "$state/rollback.yaml"
fi
restore() {
  local status=$?
  trap - EXIT
  if (( status != 0 )); then
    if [[ $migration_started == true ]]; then
      echo "Database upgrade started. Check migration status and backup $backup before recovery."
    elif [[ $changed == true ]]; then
      cp "$state/rollback.yaml" "$current"
      compose up -d --wait --wait-timeout 300 storage recognition web worker
    fi
  fi
  exit "$status"
}

migration_started=false
trap restore EXIT
if [[ $migrate == true ]]; then
  backup="$state/backups/$release"
  mkdir -p "$backup"
  cp compose.production.yaml deploy/.env.production "$state/rollback.yaml" "$backup/"
  compose stop web worker
  compose exec -T postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$backup/database.dump"
  compose exec -T postgres pg_restore -l < "$backup/database.dump" >/dev/null
  compose stop storage
  volume=$(docker volume inspect -f '{{.Mountpoint}}' formula-ai-prod_storage_data)
  tar --sparse -czf "$backup/storage.tar.gz" -C "$volume" .
  tar -tzf "$backup/storage.tar.gz" >/dev/null
  (cd "$backup" && sha256sum database.dump storage.tar.gz > SHA256SUMS && sha256sum -c SHA256SUMS)
  compose up -d --wait storage
  migration_started=true
  next --profile setup run --rm --no-deps initialize
elif [[ $(docker inspect -f '{{.Config.Image}}' formula-ai-prod-worker-1) != "$worker" ]]; then
  next --profile setup run --rm --no-deps initialize node --import=tsx scripts/queue-setup.ts
fi

install -m 600 "$candidate" "$current.tmp"
mv "$current.tmp" "$current"
compose up -d --wait --wait-timeout 300 --no-deps recognition web worker
curl -fsS --max-time 15 https://www.ideal-formula.top/login >/dev/null
curl -fsS --max-time 15 https://www.ideal-formula.top/api/health >/dev/null
install -m 644 /dev/null "$state/public/release.tmp"
echo "$release" > "$state/public/release.tmp"
mv "$state/public/release.tmp" "$state/public/release"
trap - EXIT
echo "Verified $release"
retire_web_bundles "$state/web" "$current" "$state/rollback.yaml" || echo "Web bundle cleanup needs review"

# Retire only digests explicitly recorded by this deployer, never global Docker data.
if ! cmp -s "$current" "$state/rollback.yaml"; then
  if [[ -f $previous ]]; then
    while read -r image; do
      if ! grep -Fq -- "$image" "$current" "$state/rollback.yaml"; then
        docker image rm "$image" || echo "Kept $image"
      fi
    done < <(awk '$1 == "image:" && $2 ~ /^ghcr.io\/mememoremore\/formula-ai-prod-(app|recognition)@sha256:[a-f0-9]{64}$/ {print $2}' "$previous")
  fi
  cp "$state/rollback.yaml" "$previous"
fi
