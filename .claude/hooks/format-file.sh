#!/usr/bin/env bash
# Formats a file right after Claude edits it, using the same tools CI enforces
# (Spotless/palantir for Java, Prettier for the frontend).
file=$(jq -r '.tool_input.file_path // empty')
[ -f "$file" ] || exit 0
root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}"
rel="${file#"$root"/}"

case "$rel" in
  backend/*.java)
    cd "$root/backend" && ./mvnw -q -o -B spotless:apply -DspotlessFiles="$(printf '%s' "$file" | sed 's/[.[\*^$]/\\&/g')" >/dev/null 2>&1
    ;;
  frontend/*.ts|frontend/*.html|frontend/*.scss|frontend/*.json|frontend/*.js)
    cd "$root/frontend" && ./node_modules/.bin/prettier --write --ignore-unknown "$file" >/dev/null 2>&1
    ;;
esac
exit 0
