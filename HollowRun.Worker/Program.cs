// HollowRun worker - zero-credential local Steam API idler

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
        private const int GhostHeartbeatTimeoutSeconds = 20;
        private static uint activeIdleAppId;
        private static int cardDropCheckInFlight;

        [DllImport("kernel32.dll")]
        private static extern IntPtr GetConsoleWindow();

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr windowHandle, int command);

        static void Main(string[] args)
        {
            if (args.Length > 0 && args[0] == "--presence-ghost")
            {
                RunPresenceGhost(args.Length > 1 ? args[1] : null);
                return;
            }

            if (args.Length > 0 && args[0] == "--check-card-drops")
            {
                CheckCardDrops(
                    args.Length > 1 ? args[1] : null,
                    args.Length > 2 && uint.TryParse(args[2], out uint cardAppId) ? cardAppId : 0
                );
                return;
            }

            if (args.Length > 0 && args[0] == "--scan-card-drops")
            {
                ScanCardDrops(args.Length > 1 ? args[1] : null);
                return;
            }

            if (args.Length > 0 && args[0] == "--achievement-summary")
            {
                GetAchievementSummary(
                    args.Length > 1 ? args[1] : null,
                    args.Length > 2 && uint.TryParse(args[2], out uint achievementAppId) ? achievementAppId : 0
                );
                return;
            }

            if (args.Length > 0 && args[0] == "--set-achievement")
            {
                SetAchievementState(
                    args.Length > 1 ? args[1] : null,
                    args.Length > 2 && uint.TryParse(args[2], out uint achievementAppId) ? achievementAppId : 0,
                    args.Length > 3 ? args[3] : null,
                    args.Length > 4 ? args[4] : null
                );
                return;
            }

            if (args.Length > 0 && args[0] == "--set-all-achievements")
            {
                SetAllAchievementStates(
                    args.Length > 1 ? args[1] : null,
                    args.Length > 2 && uint.TryParse(args[2], out uint achievementAppId) ? achievementAppId : 0,
                    args.Length > 3 ? args[3] : null
                );
                return;
            }

            if (args.Length > 0 && args[0] == "--achievement-icon")
            {
                GetAchievementIcon(
                    args.Length > 1 ? args[1] : null,
                    args.Length > 2 && uint.TryParse(args[2], out uint achievementAppId) ? achievementAppId : 0,
                    args.Length > 3 ? args[3] : null
                );
                return;
            }

            if (args.Length > 0 && args[0] == "--verify-library")
            {
                VerifyLibraryOwnership(args.Length > 1 ? args[1] : null);
                return;
            }

            if (args.Length > 0 && args[0] == "--accept-friend-invites")
            {
                AcceptFriendInvites(args.Length > 1 ? args[1] : null);
                return;
            }

            if (args.Length > 0 && args[0] == "--watch-friend-invites")
            {
                WatchFriendInvites(
                    args.Length > 1 ? args[1] : null,
                    args.Length > 2 && int.TryParse(args[2], out int watchIntervalMs) ? watchIntervalMs : 5000
                );
                return;
            }

            uint appId = 0;
            if (args.Length == 0 || !uint.TryParse(args[0], out appId) || !SteamAppIds.IsGame(appId))
            {
                Console.WriteLine(JsonSerializer.Serialize(new {
                    success = false,
                    error = appId == SteamAppIds.SpacewarAppId
                        ? "AppID 480 (Spacewar) is blocked and cannot be started by HollowRun."
                        : "Invalid or missing AppID argument."
                }));
                return;
            }
            activeIdleAppId = appId;
            ClearStopRequest();

            try
            {
                ConfigureSteamApp(appId);

                SteamClient.Init(appId);
            }
            catch (Exception ex)
            {
                Console.WriteLine(JsonSerializer.Serialize(new { 
                    success = false, 
                    error = $"Failed to initialize Steam API for AppID {appId}: {ex.Message}. Make sure Steam Client is running and logged in." 
                }));
                return;
            }

            if (!SteamClient.IsValid)
            {
                Console.WriteLine(JsonSerializer.Serialize(new { 
                    success = false, 
                    error = $"SteamClient.IsValid returned false for AppID {appId}. Please verify the Steam Desktop Client is currently running and logged into an account." 
                }));
                TryShutdownSteam();
                return;
            }

            try
            {
                if (!SteamApps.IsSubscribed)
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        error = $"The active Steam account does not own or have access to AppID {appId}."
                    }));
                    TryShutdownSteam();
                    return;
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine(JsonSerializer.Serialize(new {
                    success = false,
                    error = $"Could not verify ownership for AppID {appId}: {ex.Message}"
                }));
                TryShutdownSteam();
                return;
            }

            string personaName = SteamClient.Name ?? "Unknown";
            string steamId = SteamClient.SteamId.Value.ToString();

            Console.WriteLine(JsonSerializer.Serialize(new {
                success = true,
                status = "IDLING",
                appid = appId,
                personaName = personaName,
                steamId = steamId,
                startTime = DateTime.UtcNow.ToString("o")
            }));
            Console.Out.Flush();

            using ManualResetEventSlim stopSignal = new(false);
            Console.CancelKeyPress += (sender, eventArgs) => {
                eventArgs.Cancel = true;
                stopSignal.Set();
            };

            // This process is a Windows subsystem app, so Ctrl+C is not delivered.
            // The backend writes "stop" to stdin and drops a stop.request file.
            // A missing parent process is the fallback when the backend is killed.
            ConcurrentQueue<string> commands = new();
            Thread commandReader = new(() => ReadIdleCommands(commands, stopSignal)) {
                IsBackground = true
            };
            commandReader.Start();
            int parentProcessId = ReadParentProcessId();

            while (!stopSignal.IsSet)
            {
                if (IsStopRequested()) break;
                if (parentProcessId > 0 && !IsProcessAlive(parentProcessId)) break;

                try
                {
                    SteamClient.RunCallbacks();
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"Steam callback error: {ex.Message}");
                }

                while (commands.TryDequeue(out string? command))
                {
                    if (string.IsNullOrWhiteSpace(command)) continue;
                    if (IsStopCommand(command))
                    {
                        stopSignal.Set();
                        break;
                    }
                    TryHandleIdleCommand(command);
                }

                if (stopSignal.IsSet) break;
                stopSignal.Wait(250);
            }

            TryShutdownSteam();

            Console.WriteLine(JsonSerializer.Serialize(new {
                success = true,
                status = "STOPPED",
                appid = appId
            }));
        }

        private static bool TryInitSteam(uint appId, string expectedSteamId)
        {
            ConfigureSteamApp(appId);
            SteamClient.Init(appId);
            return SteamClient.IsValid && SteamClient.SteamId.Value.ToString() == expectedSteamId;
        }

        private static int ReadParentProcessId()
        {
            string? value = Environment.GetEnvironmentVariable("HOLLOWRUN_PARENT_PID");
            return int.TryParse(value, out int processId) && processId > 0 ? processId : 0;
        }

        private static bool IsProcessAlive(int processId)
        {
            try
            {
                using Process process = Process.GetProcessById(processId);
                return !process.HasExited;
            }
            catch (ArgumentException)
            {
                return false;
            }
            catch
            {
                return true;
            }
        }

        private static bool IsStopCommand(string command)
        {
            return command.Trim().Equals("stop", StringComparison.OrdinalIgnoreCase);
        }

        private static string StopRequestPath => Path.Combine(AppContext.BaseDirectory, "stop.request");

        private static void ClearStopRequest()
        {
            try
            {
                if (File.Exists(StopRequestPath)) File.Delete(StopRequestPath);
            }
            catch
            {
                // A stale stop file is checked again before the idle loop.
            }
        }

        private static bool IsStopRequested()
        {
            try
            {
                return File.Exists(StopRequestPath);
            }
            catch
            {
                return false;
            }
        }

        private static bool IsAchievementAction(string? action)
        {
            return action == "unlock" || action == "lock";
        }

        private static bool IsAchievementId(string? achievementId)
        {
            return !string.IsNullOrWhiteSpace(achievementId) && achievementId.Length <= 256;
        }

        private static string ReadJsonString(JsonElement root, string propertyName)
        {
            if (!root.TryGetProperty(propertyName, out JsonElement value) || value.ValueKind != JsonValueKind.String)
            {
                return "";
            }
            return value.GetString() ?? "";
        }

        private static Dictionary<string, object?> Failure(string reason)
        {
            return new Dictionary<string, object?>
            {
                ["success"] = false,
                ["reason"] = reason
            };
        }

        private static void WriteJson(object payload)
        {
            Console.WriteLine(JsonSerializer.Serialize(payload));
            Console.Out.Flush();
        }

        private static void WriteIdleHelper(string requestId, Dictionary<string, object?> payload)
        {
            payload["type"] = "helper";
            payload["requestId"] = requestId;
            WriteJson(payload);
        }

        private static void TryShutdownSteam()
        {
            try
            {
                SteamClient.Shutdown();
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Steam shutdown error: {ex.Message}");
            }
        }

        private static void ConfigureSteamApp(uint appId)
        {
            string value = appId.ToString();
            File.WriteAllText(Path.Combine(AppContext.BaseDirectory, "steam_appid.txt"), value);
            Environment.SetEnvironmentVariable("SteamAppId", value);
            Environment.SetEnvironmentVariable("SteamGameId", value);
        }

        private static bool IsValidSteamId(string? steamId)
        {
            return steamId is { Length: 17 }
                && steamId.StartsWith("7656", StringComparison.Ordinal)
                && steamId.All(char.IsDigit);
        }
    }
}
