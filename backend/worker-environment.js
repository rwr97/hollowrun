const BLOCKED_ENVIRONMENT_KEYS = new Set([
  'electron_app',
  'electron_run_as_node',
  'steamappid',
  'steamgameid'
]);

export function createSteamHelperEnvironment(environment = process.env) {
  return Object.fromEntries(Object.entries(environment).filter(([key]) => {
    const normalizedKey = key.toLowerCase();
    return !BLOCKED_ENVIRONMENT_KEYS.has(normalizedKey)
      && !normalizedKey.startsWith('hollowrun_');
  }));
}

export function createIdleWorkerEnvironment(appId, environment = process.env, parentPid = process.pid) {
  const normalizedAppId = String(appId);
  const idleEnvironment = {
    ...createSteamHelperEnvironment(environment),
    SteamAppId: normalizedAppId,
    SteamGameId: normalizedAppId
  };
  // Added after the hollowrun_* strip so the worker can exit if this process dies.
  if (Number.isInteger(parentPid) && parentPid > 0) {
    idleEnvironment.HOLLOWRUN_PARENT_PID = String(parentPid);
  }
  return idleEnvironment;
}
