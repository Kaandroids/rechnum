#!/bin/sh
# Asks the real model about one PDF with the prompt of call A and prints the answer and its cost.
#
#   tools/ask-model.sh <pdf> [--record]
#
# Needs your own login (gcloud auth application-default login) and the Google Cloud project in
# RECHNUM_ASK_PROJECT (default: rechnum). It calls Google and costs money: sample documents only,
# until the contract allows more (ADR 0038, #360). With --record the answer is kept as the recorded
# answer for that file (backend/src/main/resources/analysis/recorded/).
set -eu
[ $# -ge 1 ] || { echo "usage: tools/ask-model.sh <pdf> [--record]" >&2; exit 2; }
pdf=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
record=false
[ "${2:-}" = "--record" ] && record=true
cd "$(dirname "$0")/../backend"
RECHNUM_ASK_PROJECT="${RECHNUM_ASK_PROJECT:-rechnum}" ./mvnw -q test -Dtest=AskTheModel -Dpdf="$pdf" -Drecord="$record" \
    | grep -E '^(ANSWER|ASKED) ' | sed -E 's/^(ANSWER|ASKED) //'
