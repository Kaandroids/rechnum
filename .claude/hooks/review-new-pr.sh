#!/usr/bin/env bash
# Every new pull request gets a code review right after it is opened (the user's rule).
input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty')
if printf '%s' "$cmd" | grep -Eq 'gh[[:space:]]+pr[[:space:]]+create'; then
  pr=$(printf '%s' "$input" | jq -r '.tool_response.stdout // empty' | grep -Eo 'https://github.com/[^ ]+/pull/[0-9]+' | tail -1)
  jq -n --arg pr "${pr:-the pull request just opened}" '{hookSpecificOutput: {hookEventName: "PostToolUse",
    additionalContext: ("A pull request was opened: " + $pr + ". Run /code-review high on it now, fix the valid findings, push the fixes to the same pull request, and report the findings with what was fixed or declined.")}}'
fi
exit 0
