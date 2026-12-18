const SUPPRESS_BUSY_CURSOR_CLASS = 'hollowrun-suppress-busy-cursor';

/** Clear wait/progress cursors left on the document during background work. */
export function clearBusyCursor() {
  try {
    for (const target of [document.documentElement, document.body]) {
      if (!target?.style) continue;
      const cursor = String(target.style.cursor || '').toLowerCase();
      if (cursor === 'wait' || cursor === 'progress') {
        target.style.cursor = document.documentElement.classList.contains(SUPPRESS_BUSY_CURSOR_CLASS)
          ? 'default'
          : '';
      }
    }
  } catch {
    // Ignore cursor cleanup failures.
  }
}

/**
 * After launch loading finishes, force a normal cursor so background work
 * (polls, workers, status checks) never shows wait/progress.
 */
export function setAppReadyCursorMode(enabled) {
  try {
    if (typeof window !== 'undefined') {
      window.hollowrun?.setBusyCursorSuppressed?.(enabled === true);
    }
    document.documentElement.classList.toggle(SUPPRESS_BUSY_CURSOR_CLASS, enabled === true);
    if (enabled === true) {
      document.documentElement.style.cursor = 'default';
      if (document.body?.style) document.body.style.cursor = 'default';
      clearBusyCursor();
      return;
    }
    for (const target of [document.documentElement, document.body]) {
      if (!target?.style) continue;
      const cursor = String(target.style.cursor || '').toLowerCase();
      if (cursor === 'default' || cursor === 'wait' || cursor === 'progress') {
        target.style.cursor = '';
      }
    }
  } catch {
    // Ignore cursor mode failures.
  }
}
