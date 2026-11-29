#!/usr/bin/env bash
# Print one version's section of a changelog: the lines after "## [TAG]" up to the next "## [".
# Exits 1 when the section is missing or empty, so a release never ships without its notes.
# Usage: scripts/release-notes.sh v1.3.0 CHANGELOG.md
set -euo pipefail
tag="${1:?usage: release-notes.sh TAG [CHANGELOG]}"
file="${2:-CHANGELOG.md}"
if [ ! -r "$file" ]; then
  echo "release-notes: cannot read $file" >&2
  exit 1
fi
notes=$(awk -v h="## [$tag]" '
  index($0, h) == 1 { on = 1; next }
  on && /^## \[/ { exit }
  on { print }
' "$file")
if [ -z "$(printf '%s' "$notes" | tr -d '[:space:]')" ]; then
  echo "release-notes: no \"## [$tag]\" section with content in $file" >&2
  exit 1
fi
printf '%s\n' "$notes"
