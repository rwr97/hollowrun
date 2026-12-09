import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDefaultAccountPreferences,
  createDefaultProfilePreferences,
  normalizeAccountPreferences,
  normalizeProfilePreferences,
  normalizeRecentlyAcceptedFriends
} from './profile-preferences.js';
import { normalizeFriendInviteAcceptResult } from './friend-invites.js';

test('normalizeAccountPreferences defaults auto-accept off and empty recent list', () => {
  assert.deepEqual(normalizeAccountPreferences(null), createDefaultAccountPreferences());
  assert.deepEqual(normalizeAccountPreferences({ autoAcceptFriendInvites: true }), {
    autoAcceptFriendInvites: true,
    recentlyAcceptedFriends: []
  });
  assert.deepEqual(normalizeAccountPreferences({ autoAcceptFriendInvites: 'yes' }), {
    autoAcceptFriendInvites: false,
    recentlyAcceptedFriends: []
  });
});

test('normalizeRecentlyAcceptedFriends keeps newest unique Steam IDs', () => {
  const normalized = normalizeRecentlyAcceptedFriends([
    { steamId: '76561198000000001', personaName: 'Alpha', acceptedAt: 300 },
    { steamId: '76561198000000001', personaName: 'Alpha Duplicate', acceptedAt: 100 },
    { steamId: 'not-valid', personaName: 'Nope', acceptedAt: 400 },
    { steamId: '76561198000000002', personaName: 'Beta', acceptedAt: 200 }
  ]);
  assert.deepEqual(normalized, [
    { steamId: '76561198000000001', personaName: 'Alpha', acceptedAt: 300 },
    { steamId: '76561198000000002', personaName: 'Beta', acceptedAt: 200 }
  ]);
});

test('normalizeProfilePreferences keeps only valid Steam account entries', () => {
  const normalized = normalizeProfilePreferences({
    version: 99,
    accounts: {
      '76561198000000000': {
        autoAcceptFriendInvites: true,
        recentlyAcceptedFriends: [
          { steamId: '76561198000000001', personaName: 'Friend One', acceptedAt: 10 }
        ]
      },
      'not-a-steam-id': { autoAcceptFriendInvites: true },
      '123': { autoAcceptFriendInvites: true }
    }
  });

  assert.equal(normalized.version, createDefaultProfilePreferences().version);
  assert.deepEqual(normalized.accounts, {
    '76561198000000000': {
      autoAcceptFriendInvites: true,
      recentlyAcceptedFriends: [
        { steamId: '76561198000000001', personaName: 'Friend One', acceptedAt: 10 }
      ]
    }
  });
});

test('clearRecentlyAcceptedFriends empties only the recent list field shape', () => {
  const cleared = normalizeAccountPreferences({
    autoAcceptFriendInvites: true,
    recentlyAcceptedFriends: [
      { steamId: '76561198000000001', personaName: 'Alpha', acceptedAt: 300 }
    ]
  });
  assert.equal(cleared.autoAcceptFriendInvites, true);
  assert.deepEqual(
    normalizeAccountPreferences({
      ...cleared,
      recentlyAcceptedFriends: []
    }).recentlyAcceptedFriends,
    []
  );
});

test('normalizeFriendInviteAcceptResult validates worker payloads and friends', () => {
  const result = normalizeFriendInviteAcceptResult({
    success: true,
    steamId: '76561198000000000',
    accepted: 2,
    pending: 2,
    failed: 0,
    acceptedFriends: [
      { steamId: '76561198000000001', personaName: 'Alpha', acceptedAt: 111 },
      { steamId: '76561198000000002', personaName: 'Beta', acceptedAt: 222 }
    ]
  }, '76561198000000000');

  assert.equal(result.success, true);
  assert.equal(result.accepted, 2);
  assert.deepEqual(result.acceptedFriends, [
    { steamId: '76561198000000001', personaName: 'Alpha', acceptedAt: 111 },
    { steamId: '76561198000000002', personaName: 'Beta', acceptedAt: 222 }
  ]);
  assert.equal(
    normalizeFriendInviteAcceptResult(
      { success: true, steamId: '76561198000000000' },
      '76561198111111111'
    ).success,
    false
  );
});
