#!/usr/bin/env bash
# Every pull request Claude opens gets a code review right away (Git workflow in CLAUDE.md).
# Only a `gh pr create` (or its alias `gh pr new`) that printed the new pull request's URL counts:
# the text in a commit message, --help, --dry-run or --web opens nothing.
pr=$(jq -r '
  select(.tool_input.command // "" | test("(^|[;&|(]|\\s)gh(\\s+-\\S+(\\s+[^-\\s]\\S*)?)*\\s+pr\\s+(create|new)\\b"))
  | .tool_response.stdout // ""' |
  grep -Eo 'https://github\.com/[^/[:space:]]+/[^/[:space:]]+/pull/[0-9]+' | tail -1)
if [ -n "$pr" ]; then
  jq -n --arg pr "$pr" '{hookSpecificOutput: {hookEventName: "PostToolUse",
    additionalContext: ("A pull request was opened: " + $pr + ". Run /code-review high on it now. Fix the valid findings in small commits, run the same checks as CI locally, push to the same pull request, and report the findings with what was fixed or declined.")}}'
fi
exit 0
