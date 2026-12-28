#!/usr/bin/env bash
set -euo pipefail

job="$1"
side=after
[ "$job" != before ] || side=before
ref=$(jq -er ".$side" run/run.json)
mkdir -p out

git init -q app
cd app
git remote add origin https://github.com/tprei/dividimos.git
git fetch -q --depth 1 origin "$ref"
git checkout -q --detach FETCH_HEAD
if [ "$side" = after ] && [ -s ../run/fix.patch ]; then git apply --index ../run/fix.patch; fi
echo "$side: $ref, tree $(git write-tree)"
git write-tree > ../out/tree
