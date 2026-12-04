#!/usr/bin/env bash
# Check a staging host image at IMAGE:sha-SHA (MMR-905).
#
# Usage: check-staging-image.sh IMAGE SHA
#
# Prints the image's manifest digest and exits 0 when the tag exists, carries
# a linux/amd64 image, and that image's org.opencontainers.image.revision label
# is SHA. Exits 3 when the tag does not exist, and 1 when it exists but fails a
# check or the registry cannot be read. Reads anonymously when DOCKER_CONFIG
# points at an empty directory.
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: check-staging-image.sh IMAGE SHA" >&2
  exit 2
fi
image=$1
sha=$2
ref="$image:sha-$sha"

errors=$(mktemp)
trap 'rm -f "$errors"' EXIT

# Resolve the tag once, then check the image at that digest, so the digest
# printed is the one checked even if the tag moves meanwhile.
if ! digest=$(docker buildx imagetools inspect "$ref" --format '{{.Manifest.Digest}}' 2> "$errors"); then
  # Only the tag itself missing is "not found" for the reference; content an
  # existing tag points at being gone is an error, never a missing tag.
  if grep -Fq "$ref: not found" "$errors"; then
    echo "$ref does not exist." >&2
    exit 3
  fi
  cat "$errors" >&2
  exit 1
fi
config=$(docker buildx imagetools inspect "$image@$digest" --format '{{json .Image}}')

# A single-platform manifest prints one image config; an index prints a map
# from platform to config. Either way the chosen config must itself say
# linux/amd64.
revision=$(jq -r '
  (if has("architecture") then . else .["linux/amd64"] end)
  | if . == null or .os != "linux" or .architecture != "amd64" then "<no linux/amd64 image>"
    else (.config.Labels["org.opencontainers.image.revision"] // "<no revision label>") end
' <<< "$config")

if [ "$revision" != "$sha" ]; then
  echo "$ref ($digest) has revision $revision, not $sha." >&2
  exit 1
fi

printf '%s\n' "$digest"
