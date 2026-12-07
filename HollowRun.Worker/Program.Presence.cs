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
    }
}
