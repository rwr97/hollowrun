import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parsePlaytimeData } from './steam-library.js';

const ROOT = '/tmp/hollowrun-playtime-tests';
const ACCOUNT_ID = '424242';

function writeLocalConfig(content, { encoding = 'utf8' } = {}) {
  rmSync(ROOT, { recursive: true, force: true });
  const configDir = path.join(ROOT, 'userdata', ACCOUNT_ID, 'config');
  mkdirSync(configDir, { recursive: true });
  const filePath = path.join(configDir, 'localconfig.vdf');
  if (encoding === 'utf16le') {
    writeFileSync(filePath, Buffer.from(`\ufeff${content}`, 'utf16le'));
  } else {
    writeFileSync(filePath, content, 'utf8');
  }
  return parsePlaytimeData(ROOT, ACCOUNT_ID);
}

const CLASSIC_VDF = `"UserLocalConfigStore"
{
	"Software"
	{
		"Valve"
		{
			"Steam"
			{
				"apps"
				{
					"730"
					{
						"LastPlayed"		"1700000000"
						"Playtime"		"120"
					}
					"570"
					{
						"Playtime"		"60"
						"PlaytimeDisconnected"		"30"
					}
				}
			}
		}
	}
}
`;

const SAME_LINE_VDF = `"UserLocalConfigStore"
{
	"Software"
	{
		"Valve"
		{
			"Steam"
			{
				"apps"		{
					"730"		{
						"LastPlayed"		"1700000000"
						"Playtime"		"240"
					}
				}
			}
		}
	}
}
`;

test('parsePlaytimeData reads classic UTF-8 localconfig apps playtime', () => {
  const map = writeLocalConfig(CLASSIC_VDF);
  assert.deepEqual(map.get(730), { playtimeMinutes: 120, lastPlayed: 1700000000 });
  assert.deepEqual(map.get(570), { playtimeMinutes: 90, lastPlayed: 0 });
});

test('parsePlaytimeData reads UTF-16 LE Steam localconfig files', () => {
  const map = writeLocalConfig(CLASSIC_VDF, { encoding: 'utf16le' });
  assert.deepEqual(map.get(730), { playtimeMinutes: 120, lastPlayed: 1700000000 });
  assert.equal(map.get(570)?.playtimeMinutes, 90);
});

test('parsePlaytimeData accepts same-line apps and appid braces', () => {
  const map = writeLocalConfig(SAME_LINE_VDF);
  assert.deepEqual(map.get(730), { playtimeMinutes: 240, lastPlayed: 1700000000 });
});
