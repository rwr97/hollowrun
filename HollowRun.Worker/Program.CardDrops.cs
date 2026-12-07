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
    }
}
