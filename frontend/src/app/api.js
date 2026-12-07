import { isUsableGameAppId, parseStoredTaskQueue } from '../app-utils.js';
import { API_BASE, FAVORITE_GAMES_STORAGE_PREFIX, TASK_QUEUE_STORAGE_PREFIX } from './constants.js';

export async function requestJson(path, options) {
  const response = await fetch(`${API_BASE}${path}`, options);
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.success === false) {
    throw new Error(data?.error || `Request failed (${response.status})`);
  }
  return data;
}

export async function streamCardDrops({ force = false, signal, onUpdate }) {
  const response = await fetch(`${API_BASE}/card-drops/stream${force ? '?force=1' : ''}`, {
    headers: { Accept: 'application/x-ndjson' },
    signal
  });
  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || `Request failed (${response.status})`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult = null;

  const processLine = line => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message?.success === false) throw new Error('Card-drop scan failed.');
    if (message?.success !== true) return;
    onUpdate(message);
    if (message.progress !== true) finalResult = message;
  };

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    let newlineIndex;
    while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
      processLine(buffer.slice(0, newlineIndex));
      buffer = buffer.slice(newlineIndex + 1);
    }
    if (done) break;
  }
  processLine(buffer);
  if (!finalResult) throw new Error('Card-drop scan ended without a final result.');
  return finalResult;
}

export function readStoredTaskQueue(steamId) {
  try {
    const stored = JSON.parse(localStorage.getItem(`${TASK_QUEUE_STORAGE_PREFIX}.${steamId}`) || '[]');
    return parseStoredTaskQueue(stored);
  } catch {
    return [];
  }
}

export function readFavoriteGames(steamId) {
  try {
    const stored = JSON.parse(localStorage.getItem(`${FAVORITE_GAMES_STORAGE_PREFIX}.${steamId}`) || '[]');
    return Array.from(new Set((Array.isArray(stored) ? stored : [])
      .map(Number)
      .filter(appId => isUsableGameAppId(appId))));
  } catch {
    return [];
  }
}
