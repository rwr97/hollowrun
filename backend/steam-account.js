import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { runtime } from './runtime.js';

export function getSteamPath() {
  if (runtime.cachedSteamPath && fs.existsSync(runtime.cachedSteamPath)) return runtime.cachedSteamPath;
  runtime.cachedSteamPath = null;

  try {
    const output = execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'],
      { encoding: 'utf8', windowsHide: true }
    );
    const match = output.match(/SteamPath\s+REG_\w+\s+(.+)$/im);
    const registryPath = match?.[1]?.trim();
    if (registryPath && fs.existsSync(registryPath)) {
      runtime.cachedSteamPath = path.normalize(registryPath);
      return runtime.cachedSteamPath;
    }
  } catch (e) {}

  const defaultPaths = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam', 'D:\\Steam'];
  for (const p of defaultPaths) {
    if (fs.existsSync(p)) {
      runtime.cachedSteamPath = p;
      return runtime.cachedSteamPath;
    }
  }
  return null;
}

export function steamId64ToAccountId(steamId) {
  try {
    const accountId = BigInt(steamId) - 76561197960265728n;
    return accountId > 0n ? accountId.toString() : null;
  } catch (e) {
    return null;
  }
}

export function getRunningSteamAccountId() {
  try {
    const output = execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Valve\\Steam\\ActiveProcess', '/v', 'ActiveUser'],
      { encoding: 'utf8', windowsHide: true }
    );
    const match = output.match(/ActiveUser\s+REG_DWORD\s+0x([a-f0-9]+)/i);
    if (!match) return null;
    const accountId = parseInt(match[1], 16);
    return Number.isSafeInteger(accountId) && accountId > 0 ? String(accountId) : null;
  } catch (e) {
    return null;
  }
}

export function getActiveSteamUser(steamPath) {
  if (!steamPath) return null;
  const loginUsersFile = path.join(steamPath, 'config', 'loginusers.vdf');
  if (!fs.existsSync(loginUsersFile)) return null;

  try {
    const content = fs.readFileSync(loginUsersFile, 'utf8');
    const lines = content.split('\n');
    let currentUser = null;
    const users = [];

    for (const line of lines) {
      const trimmed = line.trim();
      const idMatch = trimmed.match(/"(7656\d+)"/);
      if (idMatch) {
        currentUser = { steamId: idMatch[1] };
        users.push(currentUser);
      } else if (currentUser) {
        const kvMatch = trimmed.match(/"([^"]+)"\s+"([^"]+)"/);
        if (kvMatch) currentUser[kvMatch[1]] = kvMatch[2];
      }
    }

    const usersWithAccountIds = users
      .map(user => ({ ...user, accountId: steamId64ToAccountId(user.steamId) }))
      .filter(user => user.accountId);
    const runningAccountId = getRunningSteamAccountId();
    const active = usersWithAccountIds.find(user => user.accountId === runningAccountId)
      || usersWithAccountIds.find(user => user.MostRecent === '1')
      || usersWithAccountIds[0];
    if (active) {
      return {
        steamId: active.steamId,
        accountId: active.accountId,
        personaName: active.PersonaName || active.AccountName || 'Steam User',
        accountName: active.AccountName || '',
        mostRecent: active.MostRecent === '1'
      };
    }
  } catch (err) {}
  return null;
}

export function getConnectedSteamUser(steamPath) {
  const runningAccountId = getRunningSteamAccountId();
  if (!runningAccountId) return null;
  const activeUser = getActiveSteamUser(steamPath);
  return activeUser?.accountId === runningAccountId ? activeUser : null;
}
