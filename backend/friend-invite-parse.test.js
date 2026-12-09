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

function parseReceivedFriendInviteSteamIds(html) {
  const section = extractReceivedInviteSection(html);
  const pattern = /class\s*=\s*["'][^"']*\binvite_row\b[^"']*["'][^>]*\bdata-steamid\s*=\s*["'](7656\d{13})["']|\bdata-steamid\s*=\s*["'](7656\d{13})["'][^>]*\bclass\s*=\s*["'][^"']*\binvite_row\b/gi;
  const steamIds = [];
  const seen = new Set();
  let match;
  while ((match = pattern.exec(section)) !== null) {
    const steamId = match[1] || match[2];
    if (!steamId || seen.has(steamId)) continue;
    seen.add(steamId);
    steamIds.push(steamId);
  }
  return steamIds;
}

test('parseReceivedFriendInviteSteamIds reads only received invites', () => {
  const html = `
    <div id="search_results">
      <div class="invite_row selectable" data-steamid="76561198000000001"></div>
      <div class="invite_row" data-steamid="76561198000000002"></div>
    </div>
    <div id="search_results_sentinvites">
      <div class="invite_row" data-steamid="76561198000000099"></div>
    </div>
  `;
  assert.deepEqual(parseReceivedFriendInviteSteamIds(html), [
    '76561198000000001',
    '76561198000000002'
  ]);
});

test('parseReceivedFriendInviteSteamIds ignores sent-only pages', () => {
  const html = `
    <div id="search_results_sentinvites">
      <div class="invite_row" data-steamid="76561198000000099"></div>
    </div>
  `;
  assert.deepEqual(parseReceivedFriendInviteSteamIds(html), []);
});
