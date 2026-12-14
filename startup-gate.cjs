const { execFileSync } = require('node:child_process');
const path = require('node:path');

function isSteamClientReady(status) {
  return status?.success === true
    && status?.steamClientConnected === true
    && /^7656\d{13}$/.test(String(status?.activeUser?.steamId || ''));
}

function hasDotnetDesktopRuntime(version = 10, run = execFileSync) {
  const programFiles = process.env.ProgramW6432 || process.env.ProgramFiles;
  const candidates = [
    process.env.DOTNET_ROOT_X64 && path.join(process.env.DOTNET_ROOT_X64, 'dotnet.exe'),
    programFiles && path.join(programFiles, 'dotnet', 'dotnet.exe')
  ].filter(Boolean);
  const requiredMajor = Number(version);

  for (const executable of [...new Set(candidates)]) {
    try {
      const output = run(executable, ['--list-runtimes'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      const found = String(output).split(/\r?\n/).some(line => {
        const match = line.match(/^Microsoft\.WindowsDesktop\.App\s+(\d+)\./);
        return match && Number(match[1]) === requiredMajor;
      });
      if (found) return true;
    } catch {}
  }
  return false;
}

module.exports = { hasDotnetDesktopRuntime, isSteamClientReady };
