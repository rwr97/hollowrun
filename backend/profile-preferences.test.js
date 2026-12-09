import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createDefaultAccountPreferences,
  createDefaultProfilePreferences,
  normalizeAccountPreferences,
  normalizeProfilePreferences
} from './profile-preferences.js';
import { normalizeFriendInviteAcceptResult } from './friend-invites.js';

test('normalizeAccountPreferences defaults auto-accept off', () => {
  assert.deepEqual(normalizeAccountPreferences(null), createDefaultAccountPreferences());
  assert.deepEqual(normalizeAccountPreferences({ autoAcceptFriendInvites: true }), {
    autoAcceptFriendInvites: true
  });
  assert.deepEqual(normalizeAccountPreferences({ autoAcceptFriendInvites: 'yes' }), {
    autoAcceptFriendInvites: false
  });
});

test('normalizeProfilePreferences keeps only valid Steam account entries', () => {
  const normalized = normalizeProfilePreferences({
    version: 99,
    accounts: {
      '76561198000000000': { autoAcceptFriendInvites: true },
      'not-a-steam-id': { autoAcceptFriendInvites: true },
      '123': { autoAcceptFriendInvites: true }
    }
  });

  assert.equal(normalized.version, createDefaultProfilePreferences().version);
  assert.deepEqual(normalized.accounts, {
    '76561198000000000': { autoAcceptFriendInvites: true }
  });
});

test('normalizeFriendInviteAcceptResult validates worker payloads', () => {
  assert.deepEqual(
    normalizeFriendInviteAcceptResult({
      success: true,
      steamId: '76561198000000000',
      accepted: 2,
      pending: 2,
      failed: 0
    }, '76561198000000000'),
    {
      success: true,
      steamId: '76561198000000000',
      accepted: 2,
      pending: 2,
      failed: 0
    }
  );
  assert.equal(
    normalizeFriendInviteAcceptResult(
      { success: true, steamId: '76561198000000000' },
      '76561198111111111'
    ).success,
    false
  );
});
