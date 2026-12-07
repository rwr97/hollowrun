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
    class Program
    {
        private const int GhostHeartbeatTimeoutSeconds = 20;
        private static uint activeIdleAppId;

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

        private static void RunPresenceGhost(string? heartbeatPath)
        {
            try
            {
                IntPtr consoleWindow = GetConsoleWindow();
                if (consoleWindow != IntPtr.Zero) ShowWindow(consoleWindow, 0);
            }
            catch
            {
                // The helper can still remain alive if Windows refuses to hide its console.
            }

            if (string.IsNullOrWhiteSpace(heartbeatPath) || !Path.IsPathFullyQualified(heartbeatPath)) return;

            while (true)
            {
                try
                {
                    if (!File.Exists(heartbeatPath)) return;
                    DateTime lastHeartbeat = File.GetLastWriteTimeUtc(heartbeatPath);
                    if (DateTime.UtcNow - lastHeartbeat > TimeSpan.FromSeconds(GhostHeartbeatTimeoutSeconds)) return;
                }
                catch
                {
                    return;
                }

                Thread.Sleep(2000);
            }
        }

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

        private static void CheckCardDrops(string? expectedSteamId, uint appId)
        {
            try
            {
                if (!IsValidSteamId(expectedSteamId) || !SteamAppIds.IsGame(appId))
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        reason = "unavailable"
                    }));
                    return;
                }
                string steamId = expectedSteamId!;

                HttpClient? authenticatedClient = CreateAuthenticatedCommunityClient(steamId, out string failureReason);
                if (authenticatedClient is null)
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        reason = failureReason
                    }));
                    return;
                }
                using HttpClient client = authenticatedClient;

                string gameCardUrl = $"https://steamcommunity.com/my/gamecards/{appId}/?l=english";
                string html = GetBadgePage(client, gameCardUrl, out Uri? pageUri);
                if (!IsExpectedGameCardPage(pageUri, steamId, appId))
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        reason = "client-auth-failed"
                    }));
                    return;
                }

                int? dropsRemaining = SteamCommunityCardDrops.ParseGameCardPage(html);
                if (dropsRemaining is null)
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        reason = "unavailable"
                    }));
                    return;
                }

                Console.WriteLine(JsonSerializer.Serialize(new {
                    success = true,
                    steamId,
                    appId,
                    dropsRemaining
                }));
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Card-drop check failed ({ex.GetType().Name}): {ex.Message}");
                Console.WriteLine(JsonSerializer.Serialize(new {
                    success = false,
                    reason = "unavailable"
                }));
            }
        }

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

        private static void ScanCardDrops(string? expectedSteamId)
        {
            try
            {
                if (!IsValidSteamId(expectedSteamId))
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        reason = "steam-client-unavailable"
                    }));
                    return;
                }
                string steamId = expectedSteamId!;

                HttpClient? authenticatedClient = CreateAuthenticatedCommunityClient(steamId, out string failureReason);
                if (authenticatedClient is null)
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        reason = failureReason
                    }));
                    return;
                }
                using HttpClient client = authenticatedClient;
                // The /my route fails closed by redirecting logged-out requests to Steam's login page.
                string badgeUrl = "https://steamcommunity.com/my/badges/?l=english&p=1";
                string firstPageHtml = GetBadgePage(client, badgeUrl, out Uri? firstPageUri);
                if (!IsExpectedBadgePage(firstPageUri, steamId))
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        reason = "client-auth-failed"
                    }));
                    return;
                }

                SteamCardDropPage firstPage = SteamCommunityCardDrops.ParsePage(firstPageHtml, 1);
                const int maximumPages = 200;
                int totalPages = Math.Min(firstPage.MaximumPage, maximumPages);
                int failedPages = 0;
                Dictionary<uint, SteamCardDropGame> games = [];
                AddCardDropGames(games, firstPage.Games);
                WriteCardDropProgress(steamId, games, 1, totalPages, failedPages);

                for (int page = 2; page <= totalPages; page++)
                {
                    bool loaded = false;
                    for (int attempt = 0; attempt < 2 && !loaded; attempt++)
                    {
                        try
                        {
                            string pageUrl = $"https://steamcommunity.com/profiles/{steamId}/badges/?l=english&p={page}";
                            string html = GetBadgePage(client, pageUrl, out Uri? pageUri);
                            if (!IsExpectedBadgePage(pageUri, steamId)) throw new InvalidDataException();
                            SteamCardDropPage parsedPage = SteamCommunityCardDrops.ParsePage(html, page);
                            AddCardDropGames(games, parsedPage.Games);
                            loaded = true;
                        }
                        catch when (attempt == 0)
                        {
                            Thread.Sleep(500);
                        }
                    }

                    if (!loaded) failedPages++;
                    WriteCardDropProgress(steamId, games, page, totalPages, failedPages);
                    if (page < totalPages) Thread.Sleep(100);
                }

                Console.WriteLine(JsonSerializer.Serialize(new {
                    success = true,
                    steamId,
                    games = games.Values
                        .OrderBy(game => game.AppId)
                        .Select(game => new { appId = game.AppId, dropsRemaining = game.DropsRemaining }),
                    incomplete = failedPages > 0 || firstPage.MaximumPage > maximumPages,
                    failedPages,
                    scannedPages = totalPages,
                    totalPages = firstPage.MaximumPage
                }));
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Card-drop scan failed ({ex.GetType().Name}): {ex.Message}");
                Console.WriteLine(JsonSerializer.Serialize(new {
                    success = false,
                    reason = "unavailable"
                }));
            }
        }

        private static HttpClient? CreateAuthenticatedCommunityClient(string steamId, out string failureReason)
        {
            failureReason = "steam-client-unavailable";
            if (!SteamClientWebAuth.TryOpen(out SteamClientWebAuth.Session? openedSession, out _)) return null;

            using SteamClientWebAuth.Session clientSession = openedSession!;
            if (!clientSession.TryRequestToken(out ulong apiCall, out _) || apiCall == 0)
            {
                failureReason = "client-auth-failed";
                return null;
            }

            string? communityToken = null;
            DateTime deadline = DateTime.UtcNow.AddSeconds(15);
            while (string.IsNullOrWhiteSpace(communityToken) && DateTime.UtcNow < deadline)
            {
                clientSession.TryGetCurrentSecureToken(out communityToken, out _);
                if (string.IsNullOrWhiteSpace(communityToken)) Thread.Sleep(50);
            }

            if (string.IsNullOrWhiteSpace(communityToken)
                || !communityToken.StartsWith($"{steamId}||", StringComparison.Ordinal))
            {
                failureReason = "client-auth-failed";
                return null;
            }

            HttpClientHandler handler = new() {
                AllowAutoRedirect = true,
                AutomaticDecompression = System.Net.DecompressionMethods.All,
                CookieContainer = new System.Net.CookieContainer()
            };
            handler.CookieContainer.Add(
                new Uri("https://steamcommunity.com"),
                new System.Net.Cookie("steamLoginSecure", communityToken, "/", ".steamcommunity.com") {
                    HttpOnly = true,
                    Secure = true
                }
            );
            HttpClient client = new(handler) {
                MaxResponseContentBufferSize = 4 * 1024 * 1024,
                Timeout = TimeSpan.FromSeconds(20)
            };
            client.DefaultRequestHeaders.UserAgent.ParseAdd("HollowRun Desktop");
            failureReason = string.Empty;
            return client;
        }

        private static string GetBadgePage(HttpClient client, string url, out Uri? finalUri)
        {
            using HttpResponseMessage response = client.GetAsync(url).GetAwaiter().GetResult();
            response.EnsureSuccessStatusCode();
            finalUri = response.RequestMessage?.RequestUri;
            string? contentType = response.Content.Headers.ContentType?.MediaType;
            if (!string.Equals(contentType, "text/html", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException("Steam Community returned an unexpected response.");
            }
            return response.Content.ReadAsStringAsync().GetAwaiter().GetResult();
        }

        private static bool IsExpectedBadgePage(Uri? uri, string steamId)
        {
            if (uri is null
                || uri.Scheme != Uri.UriSchemeHttps
                || !string.Equals(uri.Host, "steamcommunity.com", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string normalizedPath = uri.AbsolutePath.TrimEnd('/');
            return string.Equals(normalizedPath, "/my/badges", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalizedPath, $"/profiles/{steamId}/badges", StringComparison.OrdinalIgnoreCase)
                || (uri.AbsolutePath.StartsWith("/id/", StringComparison.OrdinalIgnoreCase)
                    && normalizedPath.EndsWith("/badges", StringComparison.OrdinalIgnoreCase));
        }

        private static bool IsExpectedGameCardPage(Uri? uri, string steamId, uint appId)
        {
            if (uri is null
                || uri.Scheme != Uri.UriSchemeHttps
                || !string.Equals(uri.Host, "steamcommunity.com", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string expectedSuffix = $"/gamecards/{appId}";
            string normalizedPath = uri.AbsolutePath.TrimEnd('/');
            return string.Equals(normalizedPath, $"/my{expectedSuffix}", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalizedPath, $"/profiles/{steamId}{expectedSuffix}", StringComparison.OrdinalIgnoreCase)
                || (uri.AbsolutePath.StartsWith("/id/", StringComparison.OrdinalIgnoreCase)
                    && normalizedPath.EndsWith(expectedSuffix, StringComparison.OrdinalIgnoreCase));
        }

        private static void AddCardDropGames(
            Dictionary<uint, SteamCardDropGame> games,
            IReadOnlyList<SteamCardDropGame> pageGames)
        {
            foreach (SteamCardDropGame game in pageGames)
            {
                if (!games.TryGetValue(game.AppId, out SteamCardDropGame? existing))
                {
                    games[game.AppId] = game;
                    continue;
                }

                int? dropsRemaining = existing.DropsRemaining is null
                    ? game.DropsRemaining
                    : game.DropsRemaining is null
                        ? existing.DropsRemaining
                        : Math.Max(existing.DropsRemaining.Value, game.DropsRemaining.Value);
                games[game.AppId] = new(game.AppId, dropsRemaining);
            }
        }

        private static void WriteCardDropProgress(
            string steamId,
            Dictionary<uint, SteamCardDropGame> games,
            int scannedPages,
            int totalPages,
            int failedPages)
        {
            Console.WriteLine(JsonSerializer.Serialize(new {
                success = true,
                status = "SCANNING_CARD_DROPS",
                steamId,
                games = games.Values
                    .OrderBy(game => game.AppId)
                    .Select(game => new { appId = game.AppId, dropsRemaining = game.DropsRemaining }),
                incomplete = true,
                failedPages,
                scannedPages,
                totalPages
            }));
            Console.Out.Flush();
        }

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
