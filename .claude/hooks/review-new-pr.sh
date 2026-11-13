#!/usr/bin/env bash
# Every pull request Claude opens gets a review right away with the review-pr skill (Git workflow in
# CLAUDE.md).
# Only a `gh pr create` (or its alias `gh pr new`) that printed the new pull request's URL counts:
# the text in a commit message, --help, --dry-run or --web opens nothing.
pr=$(jq -r '
  select(.tool_input.command // "" | test("(^|[;&|(]|\\s)gh(\\s+-\\S+(\\s+[^-\\s]\\S*)?)*\\s+pr\\s+(create|new)\\b"))
  | .tool_response.stdout // ""' |
  grep -Eo 'https://github\.com/[^/[:space:]]+/[^/[:space:]]+/pull/[0-9]+' | tail -1)
if [ -n "$pr" ]; then
  jq -n --arg pr "$pr" '{hookSpecificOutput: {hookEventName: "PostToolUse",
    additionalContext: ("A pull request was opened: " + $pr + ". Review it now with the review-pr skill: /review-pr " + $pr)}}'
fi
exit 0
