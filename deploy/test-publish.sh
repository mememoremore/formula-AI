#!/bin/bash
set -eu
script=$(realpath "$(dirname "$0")/publish.sh")
testdir=$(mktemp -d)
trap 'rm -f "$testdir/release.txt"; rmdir "$testdir"' EXIT
cd "$testdir"
export GH_TOKEN=dummy GITHUB_ACTOR=example GITHUB_REPOSITORY=owner/project GITHUB_REPOSITORY_OWNER=owner GITHUB_SHA=dummy
docker() {
  case "$*" in
    login*) cat >/dev/null ;;
    *inspect*) printf 'Digest: sha256:%064d\n' 0 ;;
    logout*) return 0 ;;
    *) exit 1 ;;
  esac
}
gh() { echo "$VISIBILITY"; }
curl() { echo "$HTTP"; }
git() { echo example; }
export -f docker gh curl git

if VISIBILITY=public HTTP=403 bash "$script"; then exit 1; fi
if VISIBILITY=private HTTP=200 bash "$script"; then exit 1; fi
test ! -e release.txt
VISIBILITY=private HTTP=403 bash "$script"
test "$(wc -l < release.txt)" = 3
echo "Privacy gates and manifest checks passed"
