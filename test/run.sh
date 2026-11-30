#!/usr/bin/env bash
# Run all tests.
set -euo pipefail

cd "$(dirname "$0")/.."

status=0
for suite in test/test-*.js; do
  echo "### $suite"
  node "$suite" || status=1
  echo
done
exit "$status"
