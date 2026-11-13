---
name: review-accessibility
description: Reviews a rechnum pull request's frontend changes for accessibility against WCAG 2.2 AA - keyboard and focus, names and ARIA, contrast, sizing and reflow, forms and language. Use when asked for an accessibility review of a pull request, or when review-pr runs it. Takes the pull request number.
---

# Review a pull request: accessibility

Review pull request `$ARGUMENTS` for accessibility. rechnum aims at WCAG 2.2 AA: people work in
it all day, many only with the keyboard, a screen reader or zoom. Correctness and security have
their own reviews; stay on what users with disabilities meet.

## Read first

1. `gh pr view $ARGUMENTS --json title,body,files` and `gh pr diff $ARGUMENTS`.
2. The changed components in full, their templates and the `ui/` components they use
   (`frontend/src/app/ui`), so you judge what the user meets, not the diff alone.
3. `frontend/CLAUDE.md`, the tokens in `frontend/src/styles.css` (contrast notes) and ADR 0014.

Where a behaviour depends on the browser, such as focus after an overlay closes, say what you
could not confirm from the code.

## What to look for

**Keyboard and focus**

- Something only reachable with the mouse: click handlers on non-interactive elements, hover-only
  content, drag without an alternative.
- Focus lost to `<body>`: an element that is removed, hidden or disabled while it has focus, an
  overlay that returns focus to an element that is no longer visible.
- Focus order that differs from the visual order; a dialog or drawer without a focus trap, Esc,
  or focus back on what opened it; a modal that leaves the page behind it reachable.
- Shortcuts that clash with the browser, screen readers or keyboard layouts (AltGr on German
  keyboards), or that act on something not visible.
- Focus outlines removed or hidden behind other elements (`FOCUS_OUTLINE` in `ui/focus.ts`).

**Names, roles and states**

- Icon-only controls without a name; names that do not contain the visible label (2.5.3).
- Wrong or missing roles and states: `aria-expanded`, `aria-current`, `aria-checked`,
  `aria-haspopup`, `aria-invalid`; ARIA that contradicts the native element.
- Content hidden with `aria-hidden` that is focusable or the only source of information, and
  decorative content that is read out twice.
- Changes announced only visually: errors, saved states, loading, counts.

**Seeing and sizing**

- Text or UI parts below the contrast the tokens document (4.5:1 text, 3:1 large text and UI);
  colors used outside the tokens; meaning carried by color alone.
- Pointer targets below 24×24 CSS px without enough spacing (2.5.8).
- Layouts that need horizontal scrolling at 320 CSS px or 400 % zoom, text cut off without a way
  to read it, fixed heights that clip enlarged text.
- Motion without `motion-reduce`.

**Forms and language**

- Inputs without a label, errors not tied to their field, required fields marked only visually.
- Texts not marked for translation, or German texts not using the formal "Sie" (frontend
  CLAUDE.md); a `lang` that does not match the content.

## Report

Return the findings as a JSON list in a fenced block, in the same shape as `/code-review`, so
review-pr reads all lanes alike; it rates and orders them:

```json
[
  {
    "file": "<repo-relative path>",
    "line": <line>,
    "summary": "<one sentence, with the WCAG criterion>",
    "failure_scenario": "<who meets it and how>",
    "fix": "<what to change>"
  }
]
```

`line` is null when the finding is about something missing, such as a policy no migration
defines; then `file` is where it belongs and `summary` says what is missing. Give no severity:
review-pr rates every lane's findings on one scale. No findings: an empty list
and one line saying so. Do not change any files.
