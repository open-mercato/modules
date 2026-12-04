#!/usr/bin/env bash
# slot-swap [--to <npm>] <core id>...: free the core slot of each module ID the entry replaces (descriptor `replaces`),
# because `mercato module add` refuses an ID that is already registered from another package (spec 5.3, 11.4).
# Without --to the core registration is removed. With --to it points at <npm> instead: the entry ships a module with
# the same ID (a drop-in), so the ID never leaves src/modules.ts and modules that require it keep passing the
# dependency check of the mercato CLI (run 47005210885: sync_excel and sync_akeneo require data_sync).
# Runs as om-cell in the app directory.
set -euo pipefail
file=src/modules.ts
to=''
if [[ "${1:-}" == --to ]]; then
  to=${2:-}
  [[ "$to" =~ ^(@[a-z0-9~-][a-z0-9._~-]*/)?[a-z0-9~-][a-z0-9._~-]*$ ]] || { echo "slot-swap: bad package: $to" >&2; exit 1; }
  shift 2
fi
for id in "$@"; do
  [[ "$id" =~ ^[a-z][a-z0-9_]*$ ]] || { echo "slot-swap: bad module id: $id" >&2; exit 1; }
  if [[ -n "$to" ]]; then
    sed -i "s|{ id: '$id', from: '@open-mercato/core' }|{ id: '$id', from: '$to' }|" "$file"
    grep -qF "{ id: '$id', from: '$to' }" "$file" || { echo "slot-swap: $id is not registered from $to" >&2; exit 1; }
  else
    sed -i "/{ id: '$id', from: '@open-mercato\/core' },\{0,1\}/d" "$file"
  fi
  if grep -q "id: '$id', from: '@open-mercato/core'" "$file"; then
    echo "slot-swap: $id is still registered in $file" >&2
    exit 1
  fi
done
