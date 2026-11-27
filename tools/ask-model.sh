#!/bin/sh
# Asks the real model about one PDF with the prompt of call A, or of call B with --call-b, or of call C with
# --call-c, or describes its positions with --describe (from the recorded answers of calls A and C), and prints
# the answer and its cost.
#
#   tools/ask-model.sh <pdf> [--record] [--call-b | --call-c | --describe]
#
# Needs your own login (gcloud auth application-default login) and the Google Cloud project in
# RECHNUM_ASK_PROJECT (default: rechnum). It calls Google and costs money. Customers' documents are
# not for it until the contract with Google allows them (ADR 0038, #360). With --record the answer
# is kept as the recorded answer for that file (backend/src/main/resources/analysis/recorded/), which
# is refused for a file that is no sample document (tools/sample-documents/out).
set -eu
[ $# -ge 1 ] || { echo "usage: tools/ask-model.sh <pdf> [--record] [--call-b | --call-c | --describe]" >&2; exit 2; }
[ -f "$1" ] || { echo "No such file: $1" >&2; exit 2; }
pdf=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
record=false
prompt=call-a
shift
for option in "$@"; do
    case "$option" in
        --record) record=true ;;
        --call-b) prompt=call-b ;;
        --call-c) prompt=call-c ;;
        --describe) prompt=describe ;;
        *) echo "Unknown option: $option" >&2; exit 2 ;;
    esac
done
cd "$(dirname "$0")/../backend"
output=$(mktemp)
trap 'rm -f "$output"' EXIT
# Maven's own output is noise when all goes well, and the only thing to read when it does not.
if RECHNUM_ASK_PROJECT="${RECHNUM_ASK_PROJECT:-rechnum}" ./mvnw -q test -Dtest=AskTheModel -Dpdf="$pdf" -Drecord="$record" -Dprompt="$prompt" > "$output" 2>&1; then
    grep -E '^(ANSWER|ASKED) ' "$output" | sed -E 's/^(ANSWER|ASKED) //'
else
    grep -vE '^\{"time"' "$output" >&2
    echo "The model was not asked, or gave nothing to use." >&2
    exit 1
fi
