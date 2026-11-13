const IS_APPLE = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

/**
 * Folds the sidebar: ⌘\ on Apple devices, Ctrl+\ elsewhere, as people know shortcuts on their
 * system. It takes exactly that modifier: on Windows, AltGr arrives as Ctrl+Alt, and AltGr+ß is
 * how German keyboards type a backslash.
 */
export const SIDEBAR_SHORTCUT = {
  aria: IS_APPLE ? 'Meta+\\' : 'Control+\\',
  hint: IS_APPLE ? '⌘\\' : 'Ctrl+\\',
  matches: (event: KeyboardEvent) =>
    event.key === '\\' &&
    !event.altKey &&
    !event.shiftKey &&
    (IS_APPLE ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey),
};
