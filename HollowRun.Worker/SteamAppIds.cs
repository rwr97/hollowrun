namespace HollowRun.Worker;

internal static class SteamAppIds
{
    internal const uint SpacewarAppId = 480;

    // Real games start at AppID 10 (Counter-Strike). These ids are Valve tools,
    // the Steam client, Spacewar, or the Steamworks redistributable.
    private static readonly HashSet<uint> ExcludedNonGameAppIds = new()
    {
        5,
        7,
        8,
        9,
        SpacewarAppId,
        228980
    };

    internal static bool IsGame(uint appId) => appId > 0 && !ExcludedNonGameAppIds.Contains(appId);
}
