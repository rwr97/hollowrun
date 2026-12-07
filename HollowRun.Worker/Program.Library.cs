using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading;
using Steamworks;

namespace HollowRun.Worker
{
    partial class Program
    {
        private static void VerifyLibraryOwnership(string? expectedSteamId)
        {
            try
            {
                if (!IsValidSteamId(expectedSteamId))
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        error = "Active Steam account is unavailable."
                    }));
                    return;
                }

                uint[] candidates = JsonSerializer.Deserialize<uint[]>(Console.In.ReadToEnd()) ?? [];
                candidates = candidates
                    .Where(SteamAppIds.IsGame)
                    .Distinct()
                    .Take(20000)
                    .ToArray();

                if (!SteamClientWebAuth.TryOpen(out SteamClientWebAuth.Session? openedSession, out _))
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        error = "Steam ownership verifier could not connect to the running Steam client."
                    }));
                    return;
                }
                using SteamClientWebAuth.Session clientSession = openedSession!;

                List<uint> ownedAppIds = [];
                foreach (uint candidate in candidates)
                {
                    try
                    {
                        if (clientSession.IsSubscribedToApp(candidate)) ownedAppIds.Add(candidate);
                    }
                    catch
                    {
                        // A failed individual lookup is not ownership evidence.
                    }
                }

                Console.WriteLine(JsonSerializer.Serialize(new {
                    success = true,
                    steamId = expectedSteamId,
                    ownedAppIds
                }));
            }
            catch (Exception ex)
            {
                Console.WriteLine(JsonSerializer.Serialize(new {
                    success = false,
                    error = $"Steam ownership verification failed: {ex.Message}"
                }));
            }
        }
    }
}
