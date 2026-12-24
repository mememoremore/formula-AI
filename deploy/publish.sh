#!/usr/bin/env bash
set -euo pipefail
prefix="ghcr.io/${GITHUB_REPOSITORY,,}-prod"
printf '%s' "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
trap 'docker logout ghcr.io >/dev/null' EXIT

# A public source repository can grant anonymous access to newly linked packages.
# Only a metadata-only scratch image may be sent before privacy is confirmed.
check_visibility() {
  local image="$1" package url visibility
  package=${image##*/}
  url="users/$GITHUB_REPOSITORY_OWNER/packages/container/$package"
  if ! docker buildx imagetools inspect "$image:visibility-check" >/dev/null 2>&1; then
    printf 'FROM scratch\nLABEL purpose="visibility-check"\n' |
      docker buildx build --provenance=false --push --tag "$image:visibility-check" -
  fi
  visibility=$(gh api "$url" --jq '.visibility')
  local expected=${IMAGE_VISIBILITY:-private}
  if [[ "$visibility" != "$expected" ]]; then
    echo "::error::$package is not $expected. Upload blocked."
    exit 1
  fi
  local response
  response=$(curl --silent --show-error --max-time 15 -o /dev/null -w '%{http_code}' \
    "https://ghcr.io/token?service=ghcr.io&scope=repository:${image#ghcr.io/}:pull")
  if [[ "$expected" == public ]]; then
    [[ "$response" == 200 ]] || { echo "::error::Anonymous pull unavailable for $package"; exit 1; }
  elif [[ "$expected" != private || ( "$response" != 403 && "$response" != 401 ) ]]; then
    echo "::error::Anonymous pull denial not confirmed for $package"
    exit 1
  fi
}

check_visibility "$prefix-app"
check_visibility "$prefix-recognition"

# Only Docker inputs affect each image. UI edits can keep the previous worker.
backend=(Dockerfile .dockerignore package.json package-lock.json nuxt.config.ts tsconfig.json prisma.config.ts server shared scripts prisma)
fingerprint() {
  git ls-tree -r HEAD -- "$@" | sha256sum | cut -d' ' -f1
}

publish() {
  local image="$1" context="$2" digest
  local -a cache=()
  if [[ "$context" == . ]]; then
    # Only export the final image's inline cache, never public build stages.
    cache=(--cache-from "type=registry,ref=$prefix-app:buildcache"
           --cache-to type=inline --tag "$prefix-app:buildcache")
  fi
  if ! docker buildx imagetools inspect "$image" >/dev/null 2>&1; then
    docker buildx build --platform linux/amd64 --push --tag "$image" "${cache[@]}" \
      --label "org.opencontainers.image.revision=$GITHUB_SHA" "$context"
  fi
  digest=$(docker buildx imagetools inspect "$image" | awk '/^Digest:/ {print $2}')
  [[ $digest =~ ^sha256:[a-f0-9]{64}$ ]]
  printf '%s\n' "${digest#sha256:}" >> release.txt
}

printf '%s\n' "$(fingerprint "${backend[@]}")" > release.txt
publish "$prefix-app:$(fingerprint "${backend[@]}" app public)" .
publish "$prefix-recognition:$(fingerprint services/recognition)" services/recognition
