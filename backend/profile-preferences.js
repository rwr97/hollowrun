import fs from 'fs';
import jsonStorage from '../json-storage.cjs';
import { PROFILE_PREFERENCES_FILE } from './config.js';
import { runtime } from './runtime.js';

const { writeJsonAtomically } = jsonStorage;

const PROFILE_PREFERENCES_VERSION = 1;

export function createDefaultAccountPreferences() {
  return {
    autoAcceptFriendInvites: false
  };
}

export function normalizeAccountPreferences(value) {
  const defaults = createDefaultAccountPreferences();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;
  return {
    autoAcceptFriendInvites: value.autoAcceptFriendInvites === true
  };
}

export function createDefaultProfilePreferences() {
  return {
    version: PROFILE_PREFERENCES_VERSION,
    accounts: {}
  };
}

export function normalizeProfilePreferences(value) {
  const defaults = createDefaultProfilePreferences();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;

  const accounts = {};
  if (value.accounts && typeof value.accounts === 'object' && !Array.isArray(value.accounts)) {
    for (const [steamId, entry] of Object.entries(value.accounts)) {
      if (!/^7656\d{13}$/.test(steamId)) continue;
      accounts[steamId] = normalizeAccountPreferences(entry);
    }
  }

  return {
    version: PROFILE_PREFERENCES_VERSION,
    accounts
  };
}

export function loadProfilePreferences() {
  try {
    return normalizeProfilePreferences(JSON.parse(fs.readFileSync(PROFILE_PREFERENCES_FILE, 'utf8')));
  } catch {
    return createDefaultProfilePreferences();
  }
}

export function saveProfilePreferences() {
  try {
    writeJsonAtomically(PROFILE_PREFERENCES_FILE, normalizeProfilePreferences(runtime.profilePreferences));
    return true;
  } catch {
    return false;
  }
}

export function getAccountProfilePreferences(steamId) {
  const normalizedId = String(steamId || '');
  if (!/^7656\d{13}$/.test(normalizedId)) return createDefaultAccountPreferences();
  return normalizeAccountPreferences(runtime.profilePreferences?.accounts?.[normalizedId]);
}

export function setAccountProfilePreferences(steamId, patch) {
  const normalizedId = String(steamId || '');
  if (!/^7656\d{13}$/.test(normalizedId)) {
    throw new TypeError('A connected Steam account is required.');
  }
  if (!runtime.profilePreferences) {
    runtime.profilePreferences = createDefaultProfilePreferences();
  }

  const current = getAccountProfilePreferences(normalizedId);
  const next = normalizeAccountPreferences({
    ...current,
    ...(patch && typeof patch === 'object' ? patch : {})
  });
  runtime.profilePreferences.accounts[normalizedId] = next;
  if (!saveProfilePreferences()) {
    throw new Error('HollowRun could not save profile preferences.');
  }
  return next;
}

function describeFriendInviteError(reason) {
  switch (reason) {
    case 'steam-client-unavailable':
      return 'Steam is not connected.';
    case 'client-auth-failed':
      return 'HollowRun could not use the running Steam client session.';
    case 'unavailable':
      return 'HollowRun could not check friend invites right now.';
    default:
      return typeof reason === 'string' && reason.trim() ? reason.trim() : null;
  }
}

export function getPublicAccountProfilePreferences(steamId) {
  const preferences = getAccountProfilePreferences(steamId);
  const inviteState = runtime.friendInviteAutoAccept || {};
  const matchesAccount = inviteState.steamId === String(steamId || '');
  return {
    ...preferences,
    autoAcceptFriendInvitesStatus: {
      active: preferences.autoAcceptFriendInvites === true,
      lastRunAt: matchesAccount ? inviteState.lastRunAt || null : null,
      lastAccepted: matchesAccount ? Number(inviteState.lastAccepted) || 0 : 0,
      lastError: matchesAccount ? describeFriendInviteError(inviteState.lastError) : null,
      running: matchesAccount ? inviteState.running === true : false
    }
  };
}
