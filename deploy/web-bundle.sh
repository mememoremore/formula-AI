#!/bin/bash
# Sourced by upgrade.sh under its release lock.
can_use_web_bundle() {
  [[ "$1" == false && "$2" =~ ^[a-f0-9]{64}$ &&
     "$3" =~ ^ghcr\.io/mememoremore/formula-ai-prod-app@sha256:[a-f0-9]{64}$ ]] &&
    grep -Fxq "    image: $4" "$5"
}

prepare_web_bundle() (
  set -euo pipefail
  local directory=$1 release=$2 digest=$3 runtime=$4
  local url="https://github.com/mememoremore/formula-AI/releases/download/cd-web-$release/web.tar.gz"
  [[ "$release" =~ ^[0-9]+-[0-9]+$ && "$digest" =~ ^[a-f0-9]{64}$ ]] || exit 1
  install -d -m 755 "$directory"
  if [[ -f "$directory/$digest/server/index.mjs" ]]; then exit 0; fi

  local tmp
  tmp=$(mktemp -d "$directory/.incoming.XXXXXXXX")
  trap 'rm -rf -- "$tmp"' EXIT
  echo "Downloading web bundle for $release"
  curl -fsSL --proto '=https' --max-time 900 --connect-timeout 10 --max-filesize 104857600 \
    -o "$tmp/web.tar.gz" -w 'Transferred %{size_download} bytes in %{time_total}s\n' "$url"
  echo "$digest  $tmp/web.tar.gz" | sha256sum -c -

  # Never extract the archive as host root. Only the staging directory is writable.
  install -d -m 755 -o 65534 "$tmp/output"
  docker run --rm -i --pull never --network none --read-only --cap-drop ALL \
    --security-opt no-new-privileges --user 65534:65534 \
    -v "$tmp/output:/bundle:rw" "$runtime" sh -ec '
      tar -xzf - --no-same-owner -C /bundle
      test -s /bundle/server/index.mjs
      test -d /bundle/public
      chmod -R a+rX /bundle
    ' < "$tmp/web.tar.gz"
  chown -hR root:root "$tmp/output"
  mv -T "$tmp/output" "$directory/$digest"
)

retire_web_bundles() {
  local directory=$1 current=$2 rollback=$3 path
  for path in "$directory"/*; do
    [[ -d "$path" && "${path##*/}" =~ ^[a-f0-9]{64}$ ]] || continue
    if grep -Fq -- "$path:/app/.output:ro" "$current" "$rollback"; then
      continue
    elif [[ $? == 1 ]]; then
      rm -rf -- "$path" || return 1
    else
      return 1
    fi
  done
}
