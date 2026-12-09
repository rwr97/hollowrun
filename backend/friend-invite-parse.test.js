import assert from 'node:assert/strict';
import test from 'node:test';

// Mirror of HollowRun.Worker pending-invite section + invite_row extraction for regression coverage.
function extractReceivedInviteSection(html) {
  const sentIndex = Math.max(
    html.indexOf('id="search_results_sentinvites"'),
    html.indexOf("id='search_results_sentinvites'")
  );
  const receivedIndex = Math.max(
    html.indexOf('id="search_results"'),
    html.indexOf("id='search_results'")
  );
  if (receivedIndex >= 0) {
    const endIndex = sentIndex > receivedIndex ? sentIndex : html.length;
    return html.slice(receivedIndex, endIndex);
  }
  if (sentIndex >= 0) return html.slice(0, sentIndex);
  return html;
}

function parseReceivedFriendInvites(html) {
  const section = extractReceivedInviteSection(html);
  const rowPattern = /<div\b[^>]*\bclass\s*=\s*["'][^"']*\binvite_row\b[^"']*["'][^>]*>/gi;
  const steamIdPattern = /\bdata-steamid\s*=\s*["'](7656\d{13})["']/i;
  const personaPattern = /\bdata-persona\s*=\s*["']([^"']+)["']/i;
  const invites = [];
  const seen = new Set();
  const rows = [...section.matchAll(rowPattern)];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const blockStart = row.index;
    const blockEnd = index + 1 < rows.length
      ? rows[index + 1].index
      : Math.min(section.length, blockStart + 4000);
    const opening = row[0];
    const block = section.slice(blockStart, blockEnd);
    const steamId = (opening.match(steamIdPattern) || block.match(steamIdPattern) || [])[1];
    if (!steamId || seen.has(steamId)) continue;
    seen.add(steamId);
    const personaName = (opening.match(personaPattern) || block.match(personaPattern) || [])[1] || steamId;
    invites.push({ steamId, personaName });
  }
  return invites;
}

test('parseReceivedFriendInvites reads only received invites with names', () => {
  const html = `
    <div id="search_results">
      <div class="invite_row selectable" data-steamid="76561198000000001" data-persona="Alpha"></div>
      <div class="invite_row" data-steamid="76561198000000002" data-persona="Beta"></div>
    </div>
    <div id="search_results_sentinvites">
      <div class="invite_row" data-steamid="76561198000000099" data-persona="Sent"></div>
    </div>
  `;
  assert.deepEqual(parseReceivedFriendInvites(html), [
    { steamId: '76561198000000001', personaName: 'Alpha' },
    { steamId: '76561198000000002', personaName: 'Beta' }
  ]);
});

test('parseReceivedFriendInvites ignores sent-only pages', () => {
  const html = `
    <div id="search_results_sentinvites">
      <div class="invite_row" data-steamid="76561198000000099" data-persona="Sent"></div>
    </div>
  `;
  assert.deepEqual(parseReceivedFriendInvites(html), []);
});
