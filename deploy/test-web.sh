#!/bin/bash
set -euo pipefail
source "$(dirname "$0")/web-bundle.sh"
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
digest=$(printf 'a%.0s' {1..64})
old=$(printf 'b%.0s' {1..64})
worker="ghcr.io/mememoremore/formula-ai-prod-app@sha256:$old"
recognition="ghcr.io/mememoremore/formula-ai-prod-recognition@sha256:$old"
echo "    image: $recognition" > "$root/current"
can_use_web_bundle false "$digest" "$worker" "$recognition" "$root/current"
if can_use_web_bundle true "$digest" "$worker" "$recognition" "$root/current"; then exit 1; fi
if can_use_web_bundle false "" "$worker" "$recognition" "$root/current"; then exit 1; fi
if can_use_web_bundle false "$digest" "$worker" "$recognition-changed" "$root/current"; then exit 1; fi

curl() { echo corrupted > "$tmp/web.tar.gz"; }
docker() { touch "$root/extracted"; return 1; }
export -f curl docker
export root
if bash -ec 'source "$1"; prepare_web_bundle "$root/web" 1-2 "$2" "$3"' \
    _ "$(dirname "$0")/web-bundle.sh" "$digest" "$worker" 2>/dev/null; then exit 1; fi
test ! -e "$root/extracted"
test -z "$(ls -A "$root/web")"

stale=$(printf 'c%.0s' {1..64})
mkdir -p "$root/web/"{"$digest","$old","$stale",unrelated}
echo "      - $root/web/$digest:/app/.output:ro" >> "$root/current"
echo "      - $root/web/$old:/app/.output:ro" > "$root/rollback"
retire_web_bundles "$root/web" "$root/current" "$root/rollback"
test -d "$root/web/$old"
test -d "$root/web/$digest"
test -d "$root/web/unrelated"
test ! -e "$root/web/$stale"
echo "Web routing, integrity and retention checks passed"

# Run the real upgrade flow against a disposable project and fake external commands.
unset -f curl docker
project=$root/project
state=$root/state
mkdir -p "$project/deploy" "$state/public" "$state/web/$digest/server"
touch "$state/web/$digest/server/index.mjs"
sed -e "s|/home/ubuntu/formula-ai|$project|" \
    -e "s|/var/lib/formula-release|$state|" \
    -e "s|/usr/local/lib/formula-release|$(realpath "$(dirname "$0")")|" \
    "$(dirname "$0")/upgrade.sh" > "$root/upgrade"
printf '# backend %s\n    image: %s\n' "$old" "$recognition" > "$project/compose.release.yaml"
echo 'echo "compose $*" >> "$root/events"' > "$project/deploy/compose.sh"
docker() {
  echo "docker $*" >> "$root/events"
  if [[ $1 == inspect ]]; then echo "$worker"; fi
}
df() { printf 'header\nroot 0 0 4096\n'; }
curl() { [[ ${unhealthy:-0} == 0 ]]; }
export worker
export -f docker df curl
bash "$root/upgrade" 2-1 false "$old" "$digest" "$old" "$digest"
grep -Fq "$state/web/$digest:/app/.output:ro" "$project/compose.release.yaml"
if grep -q ' pull ' "$root/events"; then exit 1; fi
cp "$project/compose.release.yaml" "$root/good"
cp "$state/rollback.yaml" "$root/prior"
bash "$root/upgrade" 2-2 false "$old" "$digest" "$old" "$digest"
cmp "$root/prior" "$state/rollback.yaml"
if unhealthy=1 bash "$root/upgrade" 3-1 false "$stale" "$digest" "$old" "$digest"; then exit 1; fi
grep -q ' pull --policy missing' "$root/events"
cmp "$root/good" "$project/compose.release.yaml"
test "$(cat "$state/public/release")" = 2-2
echo "Incremental deploy, confirmation retry and full release rollback passed"
