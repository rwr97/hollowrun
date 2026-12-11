using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;

namespace HollowRun.Worker
{
    partial class Program
    {
        internal sealed record PendingFriendInvite(string SteamId, string PersonaName);

        private static readonly Regex FriendInviteRowBlockPattern = new(
            @"<div\b[^>]*\bclass\s*=\s*[""'][^""']*\binvite_row\b[^""']*[""'][^>]*>",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled
        );
        private static readonly Regex FriendInviteSteamIdPattern = new(
            @"\bdata-steamid\s*=\s*[""'](?<steamid>7656\d{13})[""']",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled
        );
        private static readonly Regex FriendInvitePersonaPattern = new(
            @"\bdata-persona\s*=\s*[""'](?<persona>[^""']+)[""']",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled
        );
        private static readonly Regex FriendInviteNameBlockPattern = new(
            @"class\s*=\s*[""'][^""']*\binvite_block_name\b[^""']*[""'][^>]*>\s*(?<name>[^<]{1,128})\s*<",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled
        );
        private static readonly Regex SessionIdPattern = new(
            @"g_sessionID\s*=\s*[""'](?<session>[0-9a-fA-F]+)[""']",
            RegexOptions.CultureInvariant | RegexOptions.Compiled
        );

        private static void AcceptFriendInvites(string? expectedSteamId)
        {
            WriteJson(RunFriendInviteAcceptPass(expectedSteamId));
        }

        private static void WatchFriendInvites(string? expectedSteamId, int intervalMs)
        {
            int delayMs = Math.Clamp(intervalMs, 250, 60_000);
            if (!IsValidSteamId(expectedSteamId))
            {
                WriteJson(new {
                    success = false,
                    reason = "steam-client-unavailable"
                });
                return;
            }

            ClearStopRequest();
            WriteJson(new {
                success = true,
                status = "WATCHING_FRIEND_INVITES",
                steamId = expectedSteamId,
                intervalMs = delayMs
            });

            using ManualResetEventSlim stopSignal = new(false);
            Console.CancelKeyPress += (_, eventArgs) => {
                eventArgs.Cancel = true;
                stopSignal.Set();
            };

            // Prefer stop.request + parent PID. Stdin "stop" is optional; EOF on stdin must not
            // end the watch loop (idle's reader treats later EOF as stop, which killed background checks).
            ConcurrentQueue<string> commands = new();
            Thread commandReader = new(() => ReadFriendInviteCommands(commands, stopSignal)) {
                IsBackground = true
            };
            commandReader.Start();
            int parentProcessId = ReadParentProcessId();

            while (!stopSignal.IsSet)
            {
                if (ShouldStopFriendInviteWatch(stopSignal, commands, parentProcessId)) break;

                WriteJson(RunFriendInviteAcceptPass(expectedSteamId));

                int remaining = delayMs;
                while (remaining > 0 && !stopSignal.IsSet)
                {
                    if (ShouldStopFriendInviteWatch(stopSignal, commands, parentProcessId)) break;
                    int slice = Math.Min(250, remaining);
                    stopSignal.Wait(slice);
                    remaining -= slice;
                }
            }

            WriteJson(new {
                success = true,
                status = "STOPPED",
                steamId = expectedSteamId
            });
        }

        private static void ReadFriendInviteCommands(
            ConcurrentQueue<string> commands,
            ManualResetEventSlim stopSignal
        )
        {
            try
            {
                while (!stopSignal.IsSet)
                {
                    string? line = Console.In.ReadLine();
                    if (line == null) return;
                    commands.Enqueue(line);
                }
            }
            catch
            {
                // Stdin unavailable — stop.request and parent PID still apply.
            }
        }

        private static bool ShouldStopFriendInviteWatch(
            ManualResetEventSlim stopSignal,
            ConcurrentQueue<string> commands,
            int parentProcessId
        )
        {
            if (stopSignal.IsSet || IsStopRequested())
            {
                stopSignal.Set();
                return true;
            }
            if (parentProcessId > 0 && !IsProcessAlive(parentProcessId))
            {
                stopSignal.Set();
                return true;
            }

            while (commands.TryDequeue(out string? command))
            {
                if (string.IsNullOrWhiteSpace(command)) continue;
                if (IsStopCommand(command))
                {
                    stopSignal.Set();
                    return true;
                }
            }

            return stopSignal.IsSet;
        }

        private static object RunFriendInviteAcceptPass(string? expectedSteamId)
        {
            try
            {
                if (!IsValidSteamId(expectedSteamId))
                {
                    return new {
                        success = false,
                        reason = "steam-client-unavailable"
                    };
                }
                string steamId = expectedSteamId!;

                HttpClient? authenticatedClient = CreateAuthenticatedCommunityClient(steamId, out string failureReason);
                if (authenticatedClient is null)
                {
                    return new {
                        success = false,
                        reason = failureReason
                    };
                }
                using HttpClient client = authenticatedClient;

                string pendingUrl = $"https://steamcommunity.com/profiles/{steamId}/friends/pending?l=english";
                string html = GetBadgePage(client, pendingUrl, out Uri? pageUri);
                if (!IsExpectedPendingFriendsPage(pageUri, steamId))
                {
                    return new {
                        success = false,
                        reason = "client-auth-failed"
                    };
                }

                string? sessionId = ReadSessionIdFromHtml(html);
                if (string.IsNullOrWhiteSpace(sessionId))
                {
                    return new {
                        success = false,
                        reason = "client-auth-failed"
                    };
                }

                IReadOnlyList<PendingFriendInvite> pendingInvites = ParseReceivedFriendInvites(html);
                List<object> acceptedFriends = [];
                int accepted = 0;
                int failed = 0;

                foreach (PendingFriendInvite invite in pendingInvites)
                {
                    if (AcceptFriendInvite(client, sessionId, invite.SteamId))
                    {
                        accepted += 1;
                        acceptedFriends.Add(new {
                            steamId = invite.SteamId,
                            personaName = invite.PersonaName
                        });
                    }
                    else
                    {
                        failed += 1;
                    }
                }

                return new {
                    success = true,
                    steamId,
                    accepted,
                    pending = pendingInvites.Count,
                    failed,
                    acceptedFriends
                };
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Friend-invite accept failed ({ex.GetType().Name}): {ex.Message}");
                return new {
                    success = false,
                    reason = "unavailable"
                };
            }
        }

        internal static IReadOnlyList<PendingFriendInvite> ParseReceivedFriendInvites(string html)
        {
            if (string.IsNullOrWhiteSpace(html)) return [];

            string receivedSection = ExtractReceivedInviteSection(html);
            List<PendingFriendInvite> invites = [];
            HashSet<string> seen = new(StringComparer.Ordinal);
            MatchCollection rowMatches = FriendInviteRowBlockPattern.Matches(receivedSection);

            for (int index = 0; index < rowMatches.Count; index++)
            {
                Match rowMatch = rowMatches[index];
                int blockStart = rowMatch.Index;
                int blockEnd = index + 1 < rowMatches.Count
                    ? rowMatches[index + 1].Index
                    : Math.Min(receivedSection.Length, blockStart + 4000);
                string block = receivedSection[blockStart..blockEnd];

                Match steamIdMatch = FriendInviteSteamIdPattern.Match(rowMatch.Value);
                if (!steamIdMatch.Success) steamIdMatch = FriendInviteSteamIdPattern.Match(block);
                string inviteSteamId = steamIdMatch.Success ? steamIdMatch.Groups["steamid"].Value : "";
                if (!IsValidSteamId(inviteSteamId) || !seen.Add(inviteSteamId)) continue;

                string personaName = ReadInvitePersonaName(rowMatch.Value, block, inviteSteamId);
                invites.Add(new PendingFriendInvite(inviteSteamId, personaName));
            }

            return invites;
        }

        internal static IReadOnlyList<string> ParseReceivedFriendInviteSteamIds(string html)
        {
            return ParseReceivedFriendInvites(html).Select(invite => invite.SteamId).ToArray();
        }

        private static string ReadInvitePersonaName(string openingTag, string block, string inviteSteamId)
        {
            Match personaMatch = FriendInvitePersonaPattern.Match(openingTag);
            if (!personaMatch.Success) personaMatch = FriendInvitePersonaPattern.Match(block);
            if (personaMatch.Success)
            {
                string decoded = DecodeHtmlText(personaMatch.Groups["persona"].Value);
                if (!string.IsNullOrWhiteSpace(decoded)) return TruncatePersonaName(decoded);
            }

            Match nameMatch = FriendInviteNameBlockPattern.Match(block);
            if (nameMatch.Success)
            {
                string decoded = DecodeHtmlText(nameMatch.Groups["name"].Value);
                if (!string.IsNullOrWhiteSpace(decoded)) return TruncatePersonaName(decoded);
            }

            return inviteSteamId;
        }

        private static string DecodeHtmlText(string value)
        {
            try
            {
                return WebUtility.HtmlDecode(value).Trim();
            }
            catch
            {
                return value.Trim();
            }
        }

        private static string TruncatePersonaName(string value)
        {
            string trimmed = value.Trim();
            return trimmed.Length <= 64 ? trimmed : trimmed[..64];
        }

        private static string ExtractReceivedInviteSection(string html)
        {
            int sentIndex = html.IndexOf("id=\"search_results_sentinvites\"", StringComparison.OrdinalIgnoreCase);
            if (sentIndex < 0)
            {
                sentIndex = html.IndexOf("id='search_results_sentinvites'", StringComparison.OrdinalIgnoreCase);
            }

            int receivedIndex = html.IndexOf("id=\"search_results\"", StringComparison.OrdinalIgnoreCase);
            if (receivedIndex < 0)
            {
                receivedIndex = html.IndexOf("id='search_results'", StringComparison.OrdinalIgnoreCase);
            }

            if (receivedIndex >= 0)
            {
                int endIndex = sentIndex > receivedIndex ? sentIndex : html.Length;
                return html[receivedIndex..endIndex];
            }

            // Fall back to everything before sent invites so outgoing invites are never accepted.
            if (sentIndex >= 0) return html[..sentIndex];
            return html;
        }

        internal static string? ReadSessionIdFromHtml(string html)
        {
            if (string.IsNullOrWhiteSpace(html)) return null;
            Match sessionMatch = SessionIdPattern.Match(html);
            return sessionMatch.Success ? sessionMatch.Groups["session"].Value : null;
        }

        private static bool AcceptFriendInvite(HttpClient client, string sessionId, string inviteSteamId)
        {
            using FormUrlEncodedContent content = new([
                new KeyValuePair<string, string>("sessionID", sessionId),
                new KeyValuePair<string, string>("steamid", inviteSteamId),
                new KeyValuePair<string, string>("accept_invite", "1")
            ]);
            using HttpResponseMessage response = client
                .PostAsync("https://steamcommunity.com/actions/AddFriendAjax", content)
                .GetAwaiter()
                .GetResult();
            if (!response.IsSuccessStatusCode) return false;

            string body = response.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            if (string.IsNullOrWhiteSpace(body)) return false;
            try
            {
                using JsonDocument document = JsonDocument.Parse(body);
                if (document.RootElement.ValueKind == JsonValueKind.True) return true;
                if (document.RootElement.ValueKind == JsonValueKind.Object
                    && document.RootElement.TryGetProperty("success", out JsonElement success)
                    && success.ValueKind is JsonValueKind.True or JsonValueKind.Number
                    && (success.ValueKind == JsonValueKind.True
                        || (success.TryGetInt32(out int code) && code == 1)))
                {
                    return true;
                }
            }
            catch
            {
                // Steam sometimes returns a bare true/false without JSON object wrapping.
            }
            return body.Trim().Equals("true", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsExpectedPendingFriendsPage(Uri? uri, string steamId)
        {
            if (uri is null
                || uri.Scheme != Uri.UriSchemeHttps
                || !string.Equals(uri.Host, "steamcommunity.com", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }

            string normalizedPath = uri.AbsolutePath.TrimEnd('/');
            return string.Equals(normalizedPath, "/my/friends/pending", StringComparison.OrdinalIgnoreCase)
                || string.Equals(normalizedPath, $"/profiles/{steamId}/friends/pending", StringComparison.OrdinalIgnoreCase)
                || (uri.AbsolutePath.StartsWith("/id/", StringComparison.OrdinalIgnoreCase)
                    && normalizedPath.EndsWith("/friends/pending", StringComparison.OrdinalIgnoreCase));
        }
    }
}
