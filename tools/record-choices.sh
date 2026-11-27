#!/bin/sh
# Records the real model's choice of accounts (the step "choose") for every sample document: each goes through the
# account assignment in a test database up to its candidates, found with the stand-in embeddings the tests and local
# runs use, then the real model is asked and its answer kept in backend/src/main/resources/analysis/recorded/.
#
#   tools/record-choices.sh
#
# Needs Docker, your own login (gcloud auth application-default login) and the Google Cloud project in
# RECHNUM_ASK_PROJECT (default: rechnum). It calls Google and costs money; only sample documents are sent. Run it
# after the samples' answers of calls A to C and of the description are recorded.
set -eu
cd "$(dirname "$0")/../backend"
output=$(mktemp)
trap 'rm -f "$output"' EXIT
if RECHNUM_RECORD_CHOICES="${RECHNUM_ASK_PROJECT:-rechnum}" ./mvnw -q test -Djacoco.skip=true -Dtest=RecordChoices > "$output" 2>&1; then
    grep -E '^RECORDED ' "$output" | sed -E 's/^RECORDED //'
else
    grep -vE '^\{"time"' "$output" | tail -40 >&2
    echo "The choices were not recorded." >&2
    exit 1
fi
