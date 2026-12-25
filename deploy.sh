#!/bin/sh
set -eu
cd "$(dirname "$0")"

work=$(mktemp -d "${TMPDIR:-/tmp}/redditMatrix.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
site="$work/site"
mkdir "$site"

# Pin the source and the Pages parent before running any slow checks. A build
# that finishes late must never adopt a newer deployment as its parent.
source_commit=$(git rev-parse --short HEAD)
remote=$(git remote get-url --push origin)
tip=$(git ls-remote --refs "$remote" refs/heads/pages)
expected=${tip%%[[:space:]]*}

pnpm validate
pnpm run lint
pnpm test
node scripts/build.mjs pages "$site"
cp "$site/index.html" "$site/404.html"
touch "$site/.nojekyll"
# Run every browser test once, in the engine closest to an iPhone when it can.
MATRIX_BROWSER=webkit MATRIX_TEST_BUILD="$site" pnpm run test:portable
MATRIX_BROWSER=chromium MATRIX_TEST_BUILD="$site" pnpm run test:rest

git -C "$site" init -b pages
git -C "$site" remote add origin "$remote"
if [ -n "$expected" ]; then
  git -C "$site" fetch --depth=1 origin refs/heads/pages
  current=$(git -C "$site" rev-parse FETCH_HEAD)
else
  current=$(git -C "$site" ls-remote --refs origin refs/heads/pages)
fi
if [ "$current" != "$expected" ]; then
  echo 'Pages branch changed during build, skipping stale deployment' >&2
  exit 1
fi
if [ -n "$expected" ]; then
  git -C "$site" reset --soft "$expected"
fi
git -C "$site" add --force --all
if git -C "$site" diff --cached --quiet; then
  echo 'Pages already up to date'
  exit 0
fi
git -C "$site" commit -m "Deploy $source_commit"
# A concurrent push after the check still fails the fast-forward check.
git -C "$site" push origin HEAD:refs/heads/pages
