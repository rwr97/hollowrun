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
        private static void GetAchievementSummary(string? expectedSteamId, uint appId)
        {
            bool initialized = false;
            try
            {
                if (!IsValidSteamId(expectedSteamId) || !SteamAppIds.IsGame(appId))
                {
                    WriteJson(Failure("unavailable"));
                    return;
                }

                // Steam Community's HTML does not consistently contain the
                // achievement total (notably for Counter-Strike 2). Query the
                // local Steam client instead, just as the game itself does.
                initialized = true;
                if (!TryInitSteam(appId, expectedSteamId!))
                {
                    WriteJson(Failure("unavailable"));
                    return;
                }
                WriteJson(BuildAchievementSummary(expectedSteamId!, appId));
            }
            catch
            {
                WriteJson(Failure("unavailable"));
            }
            finally
            {
                if (initialized) TryShutdownSteam();
            }
        }

        private static void SetAchievementState(string? expectedSteamId, uint appId, string? achievementId, string? action)
        {
            bool initialized = false;
            try
            {
                if (!IsValidSteamId(expectedSteamId) || !SteamAppIds.IsGame(appId)
                    || !IsAchievementId(achievementId) || !IsAchievementAction(action))
                {
                    WriteJson(Failure("invalid-request"));
                    return;
                }

                initialized = true;
                if (!TryInitSteam(appId, expectedSteamId!))
                {
                    WriteJson(Failure("unavailable"));
                    return;
                }
                WriteJson(BuildAchievementState(expectedSteamId!, appId, achievementId!, action!));
            }
            catch
            {
                WriteJson(Failure("unavailable"));
            }
            finally
            {
                if (initialized) TryShutdownSteam();
            }
        }

        private static void SetAllAchievementStates(string? expectedSteamId, uint appId, string? action)
        {
            bool initialized = false;
            try
            {
                if (!IsValidSteamId(expectedSteamId) || !SteamAppIds.IsGame(appId) || !IsAchievementAction(action))
                {
                    WriteJson(Failure("invalid-request"));
                    return;
                }
                initialized = true;
                if (!TryInitSteam(appId, expectedSteamId!))
                {
                    WriteJson(Failure("unavailable"));
                    return;
                }
                WriteJson(BuildAllAchievementStates(expectedSteamId!, appId, action!));
            }
            catch
            {
                WriteJson(Failure("unavailable"));
            }
            finally
            {
                if (initialized) TryShutdownSteam();
            }
        }

        private static void GetAchievementIcon(string? expectedSteamId, uint appId, string? achievementId)
        {
            bool initialized = false;
            try
            {
                if (!IsValidSteamId(expectedSteamId) || !SteamAppIds.IsGame(appId) || !IsAchievementId(achievementId))
                {
                    WriteJson(Failure("invalid-request"));
                    return;
                }
                initialized = true;
                if (!TryInitSteam(appId, expectedSteamId!))
                {
                    WriteJson(Failure("unavailable"));
                    return;
                }
                WriteJson(BuildAchievementIcon(expectedSteamId!, appId, achievementId!));
            }
            catch
            {
                WriteJson(Failure("unavailable"));
            }
            finally
            {
                if (initialized) TryShutdownSteam();
            }
        }

        private static Dictionary<string, object?> BuildAchievementSummary(string steamId, uint appId)
        {
            WaitForCurrentStats();
            var achievements = SteamUserStats.Achievements.ToArray();
            return new Dictionary<string, object?>
            {
                ["success"] = true,
                ["steamId"] = steamId,
                ["appId"] = appId,
                ["unlocked"] = achievements.Count(achievement => achievement.State),
                ["total"] = achievements.Length,
                ["achievements"] = achievements.Select(achievement => new {
                    id = achievement.Identifier,
                    name = achievement.Name,
                    description = achievement.Description,
                    unlocked = achievement.State
                }).ToArray()
            };
        }

        private static Dictionary<string, object?> BuildAchievementState(string steamId, uint appId, string achievementId, string action)
        {
            WaitForCurrentStats();
            var achievement = SteamUserStats.Achievements
                .FirstOrDefault(item => string.Equals(item.Identifier, achievementId, StringComparison.Ordinal));
            if (string.IsNullOrEmpty(achievement.Identifier)) return Failure("not-found");

            bool changed = action == "unlock" ? achievement.Trigger(false) : achievement.Clear();
            bool stored = changed && StoreAchievementChanges();
            return new Dictionary<string, object?>
            {
                ["success"] = changed && stored,
                ["steamId"] = steamId,
                ["appId"] = appId,
                ["achievementId"] = achievementId,
                ["action"] = action
            };
        }

        private static Dictionary<string, object?> BuildAllAchievementStates(string steamId, uint appId, string action)
        {
            WaitForCurrentStats();
            var achievements = SteamUserStats.Achievements.ToArray();
            int changed = 0;
            foreach (var achievement in achievements)
            {
                bool needsChange = action == "unlock" ? !achievement.State : achievement.State;
                if (needsChange && (action == "unlock" ? achievement.Trigger(false) : achievement.Clear())) changed++;
            }
            bool stored = changed == 0 || StoreAchievementChanges();
            return new Dictionary<string, object?>
            {
                ["success"] = stored,
                ["steamId"] = steamId,
                ["appId"] = appId,
                ["action"] = action,
                ["changed"] = changed
            };
        }

        private static Dictionary<string, object?> BuildAchievementIcon(string steamId, uint appId, string achievementId)
        {
            WaitForCurrentStats();
            var achievement = SteamUserStats.Achievements
                .FirstOrDefault(item => string.Equals(item.Identifier, achievementId, StringComparison.Ordinal));
            if (string.IsNullOrEmpty(achievement.Identifier)) return Failure("not-found");

            // The first GetIcon call can start an asynchronous Steam image
            // download. Keep pumping callbacks so the first dashboard visit
            // receives the icon instead of requiring a second visit.
            var image = achievement.GetIcon();
            for (int attempt = 0; image is null && attempt < 50; attempt++)
            {
                SteamClient.RunCallbacks();
                Thread.Sleep(100);
                image = achievement.GetIcon();
            }
            if (image is null || image.Value.Width == 0 || image.Value.Height == 0
                || image.Value.Data is null || image.Value.Data.Length != image.Value.Width * image.Value.Height * 4)
            {
                return Failure("unavailable");
            }

            byte[] bitmap = ToBitmap(image.Value.Data, image.Value.Width, image.Value.Height);
            return new Dictionary<string, object?>
            {
                ["success"] = true,
                ["steamId"] = steamId,
                ["appId"] = appId,
                ["achievementId"] = achievementId,
                ["image"] = Convert.ToBase64String(bitmap)
            };
        }

        private static void WaitForCurrentStats()
        {
            SteamUserStats.RequestCurrentStats();
            // Stats arrive asynchronously through Steam callbacks. Give
            // the active client a bounded opportunity to populate them.
            for (int attempt = 0; attempt < 40 && !SteamUserStats.StatsRecieved; attempt++)
            {
                SteamClient.RunCallbacks();
                Thread.Sleep(100);
            }
        }

        private static bool StoreAchievementChanges()
        {
            bool storeCompleted = false;
            bool storeSucceeded = false;
            void OnStatsStored(Result result)
            {
                storeCompleted = true;
                storeSucceeded = string.Equals(result.ToString(), "OK", StringComparison.OrdinalIgnoreCase);
            }

            SteamUserStats.OnUserStatsStored += OnStatsStored;
            try
            {
                if (!SteamUserStats.StoreStats()) return false;
                for (int attempt = 0; attempt < 50 && !storeCompleted; attempt++)
                {
                    SteamClient.RunCallbacks();
                    Thread.Sleep(100);
                }
                return storeCompleted && storeSucceeded;
            }
            finally
            {
                SteamUserStats.OnUserStatsStored -= OnStatsStored;
            }
        }

        private static byte[] ToBitmap(byte[] rgba, uint width, uint height)
        {
            int pixelBytes = checked((int)(width * height * 4));
            byte[] bitmap = new byte[54 + pixelBytes];
            bitmap[0] = (byte)'B';
            bitmap[1] = (byte)'M';
            BitConverter.GetBytes(bitmap.Length).CopyTo(bitmap, 2);
            BitConverter.GetBytes(54).CopyTo(bitmap, 10);
            BitConverter.GetBytes(40).CopyTo(bitmap, 14);
            BitConverter.GetBytes((int)width).CopyTo(bitmap, 18);
            BitConverter.GetBytes(-(int)height).CopyTo(bitmap, 22);
            BitConverter.GetBytes((short)1).CopyTo(bitmap, 26);
            BitConverter.GetBytes((short)32).CopyTo(bitmap, 28);
            BitConverter.GetBytes(pixelBytes).CopyTo(bitmap, 34);
            for (int index = 0; index < pixelBytes; index += 4)
            {
                bitmap[54 + index] = rgba[index + 2];
                bitmap[54 + index + 1] = rgba[index + 1];
                bitmap[54 + index + 2] = rgba[index];
                bitmap[54 + index + 3] = rgba[index + 3];
            }
            return bitmap;
        }
    }
}
