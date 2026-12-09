/** Clear wait/progress cursors left on the document during background work. */
export function clearBusyCursor() {
  try {
    for (const target of [document.documentElement, document.body]) {
      if (!target?.style) continue;
      const cursor = String(target.style.cursor || '').toLowerCase();
      if (cursor === 'wait' || cursor === 'progress') {
        target.style.cursor = '';
      }
    }
  } catch {
    // Ignore cursor cleanup failures.
  }
}
