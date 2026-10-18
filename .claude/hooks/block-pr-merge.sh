#!/usr/bin/env bash
# Blocks Claude from merging pull requests; merging is the user's job.
cmd=$(jq -r '.tool_input.command // empty')
if printf '%s' "$cmd" | grep -Eq 'gh[[:space:]]+pr[[:space:]]+merge|/pulls/[0-9]+/merge|/merges([^a-z]|$)|mergePullRequest|enablePullRequestAutoMerge'; then
  jq -n '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny",
    permissionDecisionReason: "Merging PRs is reserved for the user. Ask them to merge."}}'
fi
exit 0
