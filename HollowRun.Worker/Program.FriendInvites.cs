using System;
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

                string pendingUrl = $"https://steamcommunity.com/profiles/{steamId}/friends/pending?l=english";
                string html = GetBadgePage(client, pendingUrl, out Uri? pageUri);
                if (!IsExpectedPendingFriendsPage(pageUri, steamId))
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        reason = "client-auth-failed"
                    }));
                    return;
                }

                string? sessionId = ReadSessionIdFromHtml(html);
                if (string.IsNullOrWhiteSpace(sessionId))
                {
                    Console.WriteLine(JsonSerializer.Serialize(new {
                        success = false,
                        reason = "client-auth-failed"
                    }));
                    return;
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
                    Thread.Sleep(250);
                }

                Console.WriteLine(JsonSerializer.Serialize(new {
                    success = true,
                    steamId,
                    accepted,
                    pending = pendingInvites.Count,
                    failed,
                    acceptedFriends
                }));
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine($"Friend-invite accept failed ({ex.GetType().Name}): {ex.Message}");
                Console.WriteLine(JsonSerializer.Serialize(new {
                    success = false,
                    reason = "unavailable"
                }));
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
