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
        private static void ReadIdleCommands(ConcurrentQueue<string> commands, ManualResetEventSlim stopSignal)
        {
            try
            {
                string? line = Console.In.ReadLine();
                if (line == null)
                {
                    // Immediate EOF means stdin is not a pipe. Keep idling and
                    // let the parent-process watchdog handle a killed backend.
                    return;
                }

                commands.Enqueue(line);
                while (!stopSignal.IsSet)
                {
                    line = Console.In.ReadLine();
                    if (line == null)
                    {
                        stopSignal.Set();
                        return;
                    }
                    commands.Enqueue(line);
                }
            }
            catch
            {
                // Stdin is unavailable. The parent-process watchdog still applies.
            }
        }

        private static void TryHandleIdleCommand(string command)
        {
            string requestId = "";
            try
            {
                using JsonDocument document = JsonDocument.Parse(command);
                JsonElement root = document.RootElement;
                if (root.ValueKind != JsonValueKind.Object) return;

                requestId = ReadJsonString(root, "requestId");
                if (requestId.Length == 0 || requestId.Length > 64) return;

                string op = ReadJsonString(root, "op");
                string steamId = ReadJsonString(root, "steamId");
                if (!IsValidSteamId(steamId) || !SteamClient.IsValid
                    || SteamClient.SteamId.Value.ToString() != steamId)
                {
                    WriteIdleHelper(requestId, Failure("unavailable"));
                    return;
                }

                Dictionary<string, object?> result = op switch
                {
                    "achievement-summary" => BuildAchievementSummary(steamId, activeIdleAppId),
                    "set-achievement" => IsAchievementId(ReadJsonString(root, "achievementId"))
                        && IsAchievementAction(ReadJsonString(root, "action"))
                            ? BuildAchievementState(
                                steamId,
                                activeIdleAppId,
                                ReadJsonString(root, "achievementId"),
                                ReadJsonString(root, "action"))
                            : Failure("invalid-request"),
                    "set-all-achievements" => IsAchievementAction(ReadJsonString(root, "action"))
                        ? BuildAllAchievementStates(steamId, activeIdleAppId, ReadJsonString(root, "action"))
                        : Failure("invalid-request"),
                    "achievement-icon" => IsAchievementId(ReadJsonString(root, "achievementId"))
                        ? BuildAchievementIcon(steamId, activeIdleAppId, ReadJsonString(root, "achievementId"))
                        : Failure("invalid-request"),
                    _ => Failure("invalid-request")
                };
                WriteIdleHelper(requestId, result);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Idle command failed: {ex.Message}");
                if (requestId.Length > 0 && requestId.Length <= 64)
                {
                    try { WriteIdleHelper(requestId, Failure("unavailable")); } catch { }
                }
            }
        }
    }
}
