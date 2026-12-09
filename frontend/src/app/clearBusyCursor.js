const SILENT_AUTO_ACCEPT_CLASS = 'hollowrun-silent-auto-accept';

/** Clear wait/progress cursors left on the document during background work. */
export function clearBusyCursor() {
  try {
    for (const target of [document.documentElement, document.body]) {
      if (!target?.style) continue;
      const cursor = String(target.style.cursor || '').toLowerCase();
      if (cursor === 'wait' || cursor === 'progress') {
        target.style.cursor = document.documentElement.classList.contains(SILENT_AUTO_ACCEPT_CLASS)
          ? 'default'
          : '';
      }
    }
  } catch {
    // Ignore cursor cleanup failures.
  }
}

/** Force a normal cursor while background auto-accept polls are running. */
export function setSilentAutoAcceptCursor(enabled) {
  try {
    document.documentElement.classList.toggle(SILENT_AUTO_ACCEPT_CLASS, enabled === true);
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
