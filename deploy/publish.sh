#!/usr/bin/env bash
set -euo pipefail
prefix="ghcr.io/${GITHUB_REPOSITORY,,}"
printf '%s' "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
trap 'docker logout ghcr.io >/dev/null' EXIT

# Only Docker inputs affect each image. UI edits can keep the previous worker.
backend=(Dockerfile .dockerignore package.json package-lock.json nuxt.config.ts tsconfig.json prisma.config.ts server shared scripts prisma)
fingerprint() {
  git ls-tree -r HEAD -- "$@" | sha256sum | cut -d' ' -f1
}

publish() {
  local image="$1" context="$2" digest
  if ! docker buildx imagetools inspect "$image" >/dev/null 2>&1; then
    docker buildx build --platform linux/amd64 --push --tag "$image" \
      --label "org.opencontainers.image.source=$GITHUB_SERVER_URL/$GITHUB_REPOSITORY" \
      --label "org.opencontainers.image.revision=$GITHUB_SHA" "$context"
  fi
  digest=$(docker buildx imagetools inspect "$image" | awk '/^Digest:/ {print $2}')
  [[ $digest =~ ^sha256:[a-f0-9]{64}$ ]]
  printf '%s\n' "${digest#sha256:}" >> release.txt
}

printf '%s\n' "$(fingerprint "${backend[@]}")" > release.txt
publish "$prefix-app:$(fingerprint "${backend[@]}" app public)" .
publish "$prefix-recognition:$(fingerprint services/recognition)" services/recognition
