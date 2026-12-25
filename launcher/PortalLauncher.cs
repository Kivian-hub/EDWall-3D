using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("EDWall-3D")]
[assembly: AssemblyDescription("EDWall-3D Desktop")]
[assembly: AssemblyProduct("EDWall-3D")]

namespace PortalLauncher
{
    internal static class Ui
    {
        private static readonly string FilePath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "launcher-language.txt");
        private static bool Load()
        {
            try
            {
                string languagePath = FilePath;
                string legacy = PortalController.PreviousInstallDirectory();
                if (!File.Exists(FilePath) && legacy != null && PortalController.IsInstalled(AppDomain.CurrentDomain.BaseDirectory))
                    languagePath = Path.Combine(legacy, "launcher-language.txt");
                if (File.Exists(languagePath))
                {
                    string saved = File.ReadAllText(languagePath).Trim();
                    if (saved == "ru") return false;
                    if (saved == "en") return true;
                }
            }
            catch { }
            return true;
        }
        internal static bool English = Load();
        internal static string Label(string ru, string en) { return English ? en : ru; }
        internal static void Toggle()
        {
            English = !English;
            try { File.WriteAllText(FilePath, English ? "en" : "ru"); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }

    internal static class NativeMethods
    {
        [DllImport("user32.dll")]
        internal static extern bool SetProcessDPIAware();
    }

    internal static class QrRenderer
    {
        private static readonly byte[] Exp = new byte[512];
        private static readonly byte[] Log = new byte[256];
        private static readonly int[][] Versions = new int[][]
        {
            null,
            new int[] { 21, 19, 7, 0 },
            new int[] { 25, 34, 10, 18 },
            new int[] { 29, 55, 15, 22 },
            new int[] { 33, 80, 20, 26 },
            new int[] { 37, 108, 26, 30 }
        };

        static QrRenderer()
        {
            int x = 1;
            for (int i = 0; i < 255; i++)
            {
                Exp[i] = (byte)x;
                Log[x] = (byte)i;
                x <<= 1;
                if ((x & 0x100) != 0) x ^= 0x11d;
            }
            for (int i = 255; i < 512; i++) Exp[i] = Exp[i - 255];
        }

        private static byte GfMul(byte a, byte b)
        {
            return (a == 0 || b == 0) ? (byte)0 : Exp[Log[a] + Log[b]];
        }

        private static byte[] RsEncode(byte[] data, int ecCount)
        {
            byte[] gen = new byte[] { 1 };
            for (int i = 0; i < ecCount; i++)
            {
                byte[] next = new byte[gen.Length + 1];
                byte factor = Exp[i];
                for (int j = 0; j < gen.Length; j++)
                {
                    next[j] ^= gen[j];
                    next[j + 1] ^= GfMul(gen[j], factor);
                }
                gen = next;
            }
            byte[] res = new byte[ecCount];
            for (int i = 0; i < data.Length; i++)
            {
                byte factor = (byte)(data[i] ^ res[0]);
                Array.Copy(res, 1, res, 0, ecCount - 1);
                res[ecCount - 1] = 0;
                for (int j = 0; j < ecCount; j++) res[j] ^= GfMul(gen[j + 1], factor);
            }
            return res;
        }

        public static Bitmap Render(string text, int pixelSize)
        {
            if (string.IsNullOrEmpty(text)) return null;
            byte[] bytes = Encoding.UTF8.GetBytes(text);
            int ver = 0;
            for (int v = 1; v < Versions.Length; v++)
            {
                if (bytes.Length + 2 <= Versions[v][1]) { ver = v; break; }
            }
            if (ver == 0) return null;

            int n = Versions[ver][0];
            int dataCap = Versions[ver][1];
            int ecCount = Versions[ver][2];
            int align = Versions[ver][3];

            List<int> bits = new List<int>(dataCap * 8);
            Action<int, int> push = delegate(int val, int len)
            {
                for (int i = len - 1; i >= 0; i--) bits.Add((val >> i) & 1);
            };
            push(0x4, 4);
            push(bytes.Length, 8);
            for (int i = 0; i < bytes.Length; i++) push(bytes[i], 8);
            int maxBits = dataCap * 8;
            for (int i = 0; i < 4 && bits.Count < maxBits; i++) bits.Add(0);
            while (bits.Count % 8 != 0) bits.Add(0);
            byte[] pad = new byte[] { 0xec, 0x11 };
            int pi = 0;
            while (bits.Count < maxBits) push(pad[pi++ & 1], 8);

            byte[] dataBytes = new byte[dataCap];
            for (int i = 0; i < dataCap; i++)
            {
                int v = 0;
                for (int b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b];
                dataBytes[i] = (byte)v;
            }
            byte[] ec = RsEncode(dataBytes, ecCount);
            byte[] codewords = new byte[dataCap + ecCount];
            Array.Copy(dataBytes, 0, codewords, 0, dataCap);
            Array.Copy(ec, 0, codewords, dataCap, ecCount);

            sbyte[,] grid = new sbyte[n, n];
            bool[,] fix = new bool[n, n];
            Action<int, int, bool> setFix = delegate(int r, int c, bool dark)
            {
                if (r < 0 || c < 0 || r >= n || c >= n) return;
                grid[r, c] = dark ? (sbyte)1 : (sbyte)-1;
                fix[r, c] = true;
            };
            Action<int, int> finder = delegate(int r0, int c0)
            {
                for (int dr = -1; dr <= 7; dr++)
                {
                    for (int dc = -1; dc <= 7; dc++)
                    {
                        bool inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
                        bool dark = inBox && (dr == 0 || dr == 6 || dc == 0 || dc == 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
                        setFix(r0 + dr, c0 + dc, dark);
                    }
                }
            };
            finder(0, 0);
            finder(0, n - 7);
            finder(n - 7, 0);
            for (int i = 8; i < n - 8; i++)
            {
                setFix(6, i, i % 2 == 0);
                setFix(i, 6, i % 2 == 0);
            }
            setFix(n - 8, 8, true);
            if (align > 0)
            {
                for (int dr = -2; dr <= 2; dr++)
                {
                    for (int dc = -2; dc <= 2; dc++)
                    {
                        setFix(align + dr, align + dc, Math.Max(Math.Abs(dr), Math.Abs(dc)) != 1);
                    }
                }
            }
            for (int i = 0; i < 9; i++) { if (i != 6) { fix[8, i] = true; fix[i, 8] = true; } }
            for (int i = 0; i < 8; i++) { fix[8, n - 1 - i] = true; fix[n - 1 - i, 8] = true; }

            int bitIdx = 0;
            int totalBits = codewords.Length * 8;
            bool up = true;
            for (int col = n - 1; col > 0; col -= 2)
            {
                if (col == 6) col--;
                for (int i = 0; i < n; i++)
                {
                    int r = up ? n - 1 - i : i;
                    for (int dx = 0; dx < 2; dx++)
                    {
                        int c = col - dx;
                        if (fix[r, c]) continue;
                        int bit = 0;
                        if (bitIdx < totalBits)
                        {
                            bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
                            bitIdx++;
                        }
                        if ((r + c) % 2 == 0) bit ^= 1;
                        grid[r, c] = bit != 0 ? (sbyte)1 : (sbyte)-1;
                    }
                }
                up = !up;
            }

            // Format bits for Level L (01), Mask 0 (000) -> 0x77c4
            int fmt = 0x77c4;
            int[,] f1 = new int[,] { {8,0},{8,1},{8,2},{8,3},{8,4},{8,5},{8,7},{8,8},{7,8},{5,8},{4,8},{3,8},{2,8},{1,8},{0,8} };
            int[,] f2 = new int[,] { {n-1,8},{n-2,8},{n-3,8},{n-4,8},{n-5,8},{n-6,8},{n-7,8},{8,n-8},{8,n-7},{8,n-6},{8,n-5},{8,n-4},{8,n-3},{8,n-2},{8,n-1} };
            for (int i = 0; i < 15; i++)
            {
                sbyte val = ((fmt >> (14 - i)) & 1) != 0 ? (sbyte)1 : (sbyte)-1;
                grid[f1[i, 0], f1[i, 1]] = val;
                grid[f2[i, 0], f2[i, 1]] = val;
            }

            int quiet = 2;
            int dim = n + quiet * 2;
            Bitmap bmp = new Bitmap(pixelSize, pixelSize);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.InterpolationMode = InterpolationMode.NearestNeighbor;
                g.Clear(Color.White);
                float cell = (float)pixelSize / dim;
                using (SolidBrush br = new SolidBrush(Color.FromArgb(16, 41, 55)))
                {
                    for (int r = 0; r < n; r++)
                    {
                        for (int c = 0; c < n; c++)
                        {
                            if (grid[r, c] == 1)
                            {
                                g.FillRectangle(br, (c + quiet) * cell, (r + quiet) * cell, cell + 0.35f, cell + 0.35f);
                            }
                        }
                    }
                }
            }
            return bmp;
        }
    }

    internal static class Program
    {
        private const string MutexName = @"Local\Tectum3DTrayLauncherMutex_8775";
        private const string StopEventName = @"Local\Tectum3DTrayLauncherStop_8775";

        [STAThread]
        private static int Main(string[] args)
        {
            try { NativeMethods.SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool noBrowser = HasArg(args, "--no-browser") || HasArg(args, "--headless-test");
            bool minimized = HasArg(args, "--minimized");
            bool stopOnly = HasArg(args, "--stop");
            bool showControl = HasArg(args, "--control");

            if (stopOnly)
            {
                try
                {
                    using (EventWaitHandle stopEvt = EventWaitHandle.OpenExisting(StopEventName))
                    {
                        stopEvt.Set();
                    }
                }
                catch (WaitHandleCannotBeOpenedException) { return 0; }
                catch { return 1; }
                return 0;
            }

            bool createdNew = false;
            Mutex instanceMutex = null;
            try { instanceMutex = new Mutex(true, MutexName, out createdNew); }
            catch { return 1; }

            if (!createdNew)
            {
                if (!noBrowser)
                {
                    if (PortalController.WaitForHealth(8000)) PortalController.OpenAppWindow(PortalController.LocalUrl);
                }
                if (instanceMutex != null) instanceMutex.Dispose();
                return 0;
            }

            try
            {
                string portalDir = PortalController.ResolvePortalDirectory();
                if (portalDir == null)
                {
                    MessageBox.Show(
                        Ui.Label("Не найден файл server\\server.mjs.\n\nПоместите EDWall-3D.exe рядом с папкой EDWall-3D или внутрь каталога приложения.","server\\server.mjs was not found.\nKeep EDWall-3D.exe beside the EDWall-3D directory or inside the app folder."),
                        "EDWall-3D",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                    return 1;
                }

                string nodePath = PortalController.ResolveNodeExecutable(portalDir);
                if (nodePath == null)
                {
                    MessageBox.Show(
                        Ui.Label("Не найден Node.js (node.exe).\n\nУстановите Node.js 24 (https://nodejs.org/) или положите портативный node.exe в папку runtime\\ рядом с EDWall-3D.exe.","Node.js was not found. Put Node.js 24 in runtime next to EDWall-3D.exe."),
                        "EDWall-3D",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error);
                    return 1;
                }

                try { PortalController.PrepareUpgrade(portalDir, nodePath); }
                catch (Exception ex)
                {
                    if (!noBrowser) MessageBox.Show(Ui.Label(
                        "Обновление остановлено до запуска сервера. См. UPGRADING.md.\n",
                        "Upgrade stopped before starting the server. See UPGRADING.md.\n") + ex.Message,
                        "EDWall-3D", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return 1;
                }

                using (EventWaitHandle stopEvt = new EventWaitHandle(false, EventResetMode.AutoReset, StopEventName))
                {
                    PortalAppContext ctx = new PortalAppContext(portalDir, nodePath, noBrowser, minimized, showControl, stopEvt);
                    Application.Run(ctx);
                }
            }
            finally
            {
                if (instanceMutex != null)
                {
                    try { instanceMutex.ReleaseMutex(); } catch { }
                    instanceMutex.Dispose();
                }
            }
            return 0;
        }

        private static bool HasArg(string[] args, string flag)
        {
            if (args == null) return false;
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals((args[i] ?? string.Empty).Trim(), flag, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }
    }

    internal static class PortalController
    {
        public const int Port = 8775;
        public const string LocalUrl = "http://127.0.0.1:8775/";
        public const string HealthUrl = "http://127.0.0.1:8775/api/health";
        public const string BackupUrl = "http://127.0.0.1:8775/api/backup.zip";
        private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunValueName = "EDWall-3D";
        private const string LegacyRunValueName = "3DPortal";

        public static string PreviousInstallDirectory()
        {
            const string uninstall = @"\Software\Microsoft\Windows\CurrentVersion\Uninstall\Kladis3D_is1";
            foreach (string hive in new string[] { "HKEY_CURRENT_USER", "HKEY_LOCAL_MACHINE" })
            {
                string location = Registry.GetValue(hive + uninstall, "InstallLocation", null) as string;
                if (!string.IsNullOrEmpty(location) && Regex.IsMatch(location, @"^[A-Za-z]:\\") &&
                    File.Exists(Path.Combine(location, "Kladis3D.exe"))) return location;
            }
            return null;
        }

        public static bool IsInstalled(string portalDir)
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string programs = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string dir = Path.GetFullPath(portalDir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            return !string.IsNullOrEmpty(local) && (
                dir.Equals(Path.Combine(local, "Programs", "Tectum 3D"), StringComparison.OrdinalIgnoreCase) ||
                dir.Equals(Path.Combine(programs, "Tectum 3D"), StringComparison.OrdinalIgnoreCase) ||
                dir.Equals(Path.Combine(local, "Programs", "EDWall-3D"), StringComparison.OrdinalIgnoreCase) ||
                dir.Equals(Path.Combine(programs, "EDWall-3D"), StringComparison.OrdinalIgnoreCase) ||
                File.Exists(Path.Combine(dir, "tectum-installed.ini")));
        }

        private static string ExplicitDataDirectory()
        {
            string configured = Environment.GetEnvironmentVariable("TECTUM_DATA_DIR");
            if (string.IsNullOrWhiteSpace(configured)) configured = Environment.GetEnvironmentVariable("KLADIS_DATA_DIR");
            return string.IsNullOrWhiteSpace(configured) ? null : Path.GetFullPath(configured.Trim());
        }

        public static string ResolveDataDirectory(string portalDir)
        {
            string configured = ExplicitDataDirectory();
            if (configured != null) return configured;
            if (IsInstalled(portalDir)) return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Tectum3D", "data");
            return Path.Combine(Path.GetFullPath(portalDir), "data");
        }

        public static void PrepareUpgrade(string portalDir, string nodePath)
        {
            if (!IsInstalled(portalDir)) return;
            // Keep the old launcher from starting while its files are being copied.
            bool created;
            using (Mutex legacy = new Mutex(false, @"Local\Kladis3DTrayLauncherMutex_8775", out created))
            {
                if (!created) throw new InvalidOperationException(Ui.Label(
                    "Закройте Kladis 3D через значок в области уведомлений и повторите запуск.",
                    "Exit Kladis 3D from the notification area and try again."));
                if (ExplicitDataDirectory() != null) return;
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = nodePath,
                    Arguments = @"scripts\migrate-data-dir.mjs --installed-upgrade",
                    WorkingDirectory = portalDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardError = true,
                    StandardErrorEncoding = Encoding.UTF8
                };
                string previous = PreviousInstallDirectory();
                psi.EnvironmentVariables["TECTUM_PREVIOUS_INSTALL"] = previous ?? "";
                psi.EnvironmentVariables["LOCALAPPDATA"] = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                using (Process copy = Process.Start(psi))
                {
                    string error = copy.StandardError.ReadToEnd();
                    copy.WaitForExit();
                    if (copy.ExitCode != 0) throw new InvalidOperationException(error);
                }
            }
        }

        public static string ResolvePortalDirectory()
        {
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string[] candidates = new string[]
            {
                Path.Combine(exeDir, "EDWall-3D"),
                exeDir,
                Path.GetFullPath(Path.Combine(exeDir, ".."))
            };
            for (int i = 0; i < candidates.Length; i++)
            {
                try
                {
                    if (File.Exists(Path.Combine(candidates[i], "server", "server.mjs")) ||
                        File.Exists(Path.Combine(candidates[i], "server.mjs"))) return candidates[i];
                }
                catch { }
            }
            return null;
        }

        public static string ResolveNodeExecutable(string portalDir)
        {
            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string[] portable = new string[]
            {
                Path.Combine(exeDir, @"runtime\node.exe"),
                Path.Combine(portalDir, @"runtime\node.exe")
            };
            for (int i = 0; i < portable.Length; i++)
            {
                try { if (File.Exists(portable[i])) return portable[i]; } catch { }
            }

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
            string[] parts = pathEnv.Split(new char[] { Path.PathSeparator }, StringSplitOptions.RemoveEmptyEntries);
            for (int i = 0; i < parts.Length; i++)
            {
                try
                {
                    string candidate = Path.Combine(parts[i].Trim().Trim('"'), "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }

            string[] fallbacks = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"nodejs\node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"nodejs\node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\nodejs\node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"nvm\current\node.exe")
            };
            for (int i = 0; i < fallbacks.Length; i++)
            {
                try { if (File.Exists(fallbacks[i])) return fallbacks[i]; } catch { }
            }
            return null;
        }

        public static bool IsSupportedNodeVersion(string nodePath, out string version)
        {
            version = string.Empty;
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = nodePath,
                    Arguments = "-v",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    StandardOutputEncoding = Encoding.UTF8
                };
                using (Process p = Process.Start(psi))
                {
                    if (p == null) return false;
                    string output = p.StandardOutput.ReadToEnd().Trim();
                    p.WaitForExit(2000);
                    version = output;
                    if (!output.StartsWith("v", StringComparison.OrdinalIgnoreCase)) return false;
                    int dot = output.IndexOf('.');
                    if (dot <= 1) return false;
                    int major;
                    return int.TryParse(output.Substring(1, dot - 1), out major) && major >= 24;
                }
            }
            catch { return false; }
        }

        public static bool IsAutostartEnabled()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKeyPath, false))
                {
                    return key != null && (key.GetValue(RunValueName) != null || key.GetValue(LegacyRunValueName) != null);
                }
            }
            catch { return false; }
        }

        public static void SetAutostart(bool enabled)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(RunKeyPath))
                {
                    if (key == null) return;
                    key.DeleteValue(LegacyRunValueName, false);
                    if (enabled) key.SetValue(RunValueName, "\"" + Application.ExecutablePath + "\" --minimized");
                    else key.DeleteValue(RunValueName, false);
                }
            }
            catch { }
        }

        public static void OpenFirewallPort()
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = "netsh.exe",
                    Arguments = "advfirewall firewall add rule name=\"EDWall-3D TCP 8775\" dir=in action=allow protocol=TCP localport=8775 profile=private,domain remoteip=LocalSubnet",
                    Verb = "runas",
                    UseShellExecute = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };
                int exitCode = -1;
                using (Process p = Process.Start(psi))
                {
                    if (p != null && p.WaitForExit(15000)) exitCode = p.ExitCode;
                }
                if (exitCode == 0)
                {
                    MessageBox.Show(Ui.Label("Правило Брандмауэра Windows для порта 8775 добавлено.","Windows Firewall rule added for port 8775."), "EDWall-3D", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
                else
                {
                    MessageBox.Show(Ui.Label("Не удалось добавить правило Брандмауэра (код " + exitCode + ").","Could not add the firewall rule (exit code " + exitCode + ")."), "EDWall-3D", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show(Ui.Label("Не удалось добавить правило Брандмауэра:\n","Could not add the firewall rule.\n") + ex.Message, "EDWall-3D", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        public static bool ProbeHealth()
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(HealthUrl);
                req.Method = "GET";
                req.Timeout = 1000;
                req.ReadWriteTimeout = 1000;
                req.Proxy = null;
                req.AllowAutoRedirect = false;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    if (resp.StatusCode != HttpStatusCode.OK) return false;
                    using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                    {
                        string body = sr.ReadToEnd();
                        return body.Contains("\"tectum\"");
                    }
                }
            }
            catch { return false; }
        }

        public static bool WaitForHealth(int maxWaitMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < maxWaitMs)
            {
                if (ProbeHealth()) return true;
                Thread.Sleep(250);
            }
            return false;
        }

        public static void OpenAppWindow(string url)
        {
            string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string profileDir = Path.Combine(localAppData, "Tectum3DAppProfile");
            string previous = Path.Combine(localAppData, "Kladis3DAppProfile");
            if (!Directory.Exists(profileDir) && Directory.Exists(previous)) profileDir = previous;
            string[] candidates = new string[]
            {
                Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(localAppData, @"Google\Chrome\Application\chrome.exe")
            };

            for (int i = 0; i < candidates.Length; i++)
            {
                string exe = candidates[i];
                if (File.Exists(exe))
                {
                    try
                    {
                        ProcessStartInfo psi = new ProcessStartInfo
                        {
                            FileName = exe,
                            // Chromium bypasses the proxy for loopback. Keep other web traffic on a closed local port.
                            Arguments = string.Format("--app={0} --user-data-dir=\"{1}\" --window-size=1440,900 " +
                                "--disable-background-networking --disable-sync --disable-extensions --disable-component-update " +
                                "--no-first-run --proxy-server=http://127.0.0.1:1", url, profileDir),
                            UseShellExecute = false
                        };
                        Process.Start(psi);
                        return;
                    }
                    catch { }
                }
            }
            OpenInDefaultBrowser(url);
        }

        public static void OpenInDefaultBrowser(string url)
        {
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
        }

        public static void KillProcessTree(int pid)
        {
            if (pid <= 0) return;
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = "taskkill.exe",
                    Arguments = string.Format("/PID {0} /T /F", pid),
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                using (Process p = Process.Start(psi))
                {
                    if (p != null) p.WaitForExit(5000);
                }
            }
            catch { }
        }

        public static string DetectPrivateIpv4()
        {
            try
            {
                List<string> candidates = new List<string>();
                foreach (NetworkInterface ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback || ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                    string desc = (ni.Description + " " + ni.Name).ToLowerInvariant();
                    if (desc.Contains("virtual") || desc.Contains("vethernet") || desc.Contains("wsl")
                        || desc.Contains("hyper-v") || desc.Contains("vmware")
                        || desc.Contains("amnezia") || desc.Contains("wireguard") || desc.Contains("openvpn")
                        || desc.Contains("zerotier") || desc.Contains("tailscale") || desc.Contains("wintun")) continue;

                    foreach (UnicastIPAddressInformation addr in ni.GetIPProperties().UnicastAddresses)
                    {
                        if (addr.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                        string ip = addr.Address.ToString();
                        if (ip.StartsWith("192.168.") || ip.StartsWith("10.") || Regex.IsMatch(ip, @"^172\.(1[6-9]|2\d|3[01])\."))
                        {
                            if (ni.NetworkInterfaceType == NetworkInterfaceType.Wireless80211) return ip;
                            candidates.Add(ip);
                        }
                    }
                }
                return candidates.Count > 0 ? candidates[0] : null;
            }
            catch { return null; }
        }

    }

    internal sealed class SplashForm : Form
    {
        private readonly Label _lblStatus;
        private readonly Panel _progressBarTrack;
        private readonly System.Windows.Forms.Timer _animTimer;
        private int _barOffset;

        public SplashForm()
        {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            Size = new Size(410, 158);
            BackColor = Color.FromArgb(16, 35, 44);
            ShowInTaskbar = false;
            TopMost = true;
            DoubleBuffered = true;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            Controls.Add(new PictureBox { Image = Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom, Location = new Point(25, 17), Size = new Size(32, 32) });
            Label title = new Label { Text = "EDWall-3D", Font = new Font("Segoe UI", 16f, FontStyle.Bold), ForeColor = Color.White, Location = new Point(63, 17), AutoSize = true };
            Label sub = new Label { Text = Ui.Label("3D-модели, теги и ведомости","3D models, tags and registers"), Font = new Font("Segoe UI", 9.3f), ForeColor = Color.FromArgb(169, 204, 217), Location = new Point(25, 54), AutoSize = true };
            _lblStatus = new Label { Text = Ui.Label("Инициализация…","Starting…"), Font = new Font("Segoe UI", 9.3f), ForeColor = Color.FromArgb(148, 240, 224), Location = new Point(25, 88), Size = new Size(360, 22) };
            _progressBarTrack = new Panel { Location = new Point(25, 124), Size = new Size(360, 6), BackColor = Color.FromArgb(29, 64, 84) };
            _progressBarTrack.Paint += delegate(object s, PaintEventArgs e)
            {
                using (SolidBrush br = new SolidBrush(Color.FromArgb(85, 227, 195)))
                {
                    e.Graphics.FillRectangle(br, new Rectangle(_barOffset - 115, 0, 115, _progressBarTrack.Height));
                }
            };
            Controls.AddRange(new Control[] { title, sub, _lblStatus, _progressBarTrack });
            Paint += delegate(object s, PaintEventArgs e)
            {
                using (Pen pen = new Pen(Color.FromArgb(46, 98, 118), 1.5f))
                {
                    e.Graphics.DrawRectangle(pen, 0, 0, Width - 1, Height - 1);
                }
            };
            _animTimer = new System.Windows.Forms.Timer { Interval = 30 };
            _animTimer.Tick += delegate { _barOffset = (_barOffset + 8) % 470; _progressBarTrack.Invalidate(); };
            _animTimer.Start();
        }

        public void SetStatus(string text)
        {
            if (IsDisposed) return;
            if (InvokeRequired) { try { BeginInvoke(new Action<string>(SetStatus), text); } catch { } return; }
            _lblStatus.Text = text ?? string.Empty;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && _animTimer != null) { _animTimer.Stop(); _animTimer.Dispose(); }
            base.Dispose(disposing);
        }
    }

    internal sealed class ControlForm : Form
    {
        private readonly PortalAppContext _ctx;
        private readonly TextBox _txtLan;
        private readonly PictureBox _picQrLan;
        private readonly TextBox _txtLog;
        private readonly Label _lblState;
        private readonly Button _btnToggleLan;
        private bool _lanEnabled;
        private string _lanQrUrl;

        public ControlForm(PortalAppContext ctx)
        {
            _ctx = ctx;
            Text = Ui.Label("EDWall-3D — Управление сервером, Wi-Fi","EDWall-3D — Server and Wi-Fi");
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(640, 560);
            MinimumSize = new Size(600, 520);
            BackColor = Color.FromArgb(241, 246, 246);
            ForeColor = Color.FromArgb(25, 53, 69);
            Font = new Font("Segoe UI", 9.2f);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }

            Panel header = new Panel { Dock = DockStyle.Top, Height = 54, BackColor = Color.FromArgb(16, 35, 44) };
            header.Controls.Add(new PictureBox { Image = Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom, Location = new Point(16, 11), Size = new Size(32, 32) });
            header.Controls.Add(new Label
            {
                Text = Ui.Label("EDWall-3D — Сервер, Wi-Fi (QR)","EDWall-3D — Server and Wi-Fi (QR)"),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 12f, FontStyle.Bold),
                AutoSize = true,
                Location = new Point(56, 15)
            });
            Controls.Add(header);

            Panel body = new Panel { Dock = DockStyle.Fill, Padding = new Padding(14) };
            Controls.Add(body);
            body.BringToFront();

            _lblState = new Label
            {
                Text = Ui.Label("Статус: работает (http://127.0.0.1:8775/)","Running (http://127.0.0.1:8775/)"),
                Font = new Font("Segoe UI", 9.6f, FontStyle.Bold),
                ForeColor = Color.FromArgb(0, 107, 96),
                AutoSize = true,
                Location = new Point(16, 12)
            };

            Button btnApp = MakeBtn(Ui.Label("Открыть 3D","Open 3D"), 16, 40, 136, 32, true);
            btnApp.Click += delegate { PortalController.OpenAppWindow(PortalController.LocalUrl); };

            Button btnBackup = MakeBtn(Ui.Label("Бэкап (.zip)","Backup (.zip)"), 158, 40, 128, 32, false);
            btnBackup.Click += delegate { _ctx.SaveBackupAsync(); };

            Button btnFw = MakeBtn(Ui.Label("Брандмауэр","Firewall"), 292, 40, 122, 32, false);
            btnFw.Click += delegate { PortalController.OpenFirewallPort(); };

            Button btnRestart = MakeBtn(Ui.Label("Перезапуск","Restart"), 420, 40, 112, 32, false);
            btnRestart.Click += delegate { _ctx.RestartServerAsync(); };

            Button btnExit = MakeBtn(Ui.Label("Выход","Exit"), 538, 40, 86, 32, false);
            btnExit.ForeColor = Color.FromArgb(160, 44, 38);
            btnExit.Click += delegate { _ctx.ShutdownAndExit(); };

            // Local network QR code
            Panel netRow = new Panel { Location = new Point(16, 82), Size = new Size(608, 224), Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right };
            Panel cardLan = MakeNetCard(Ui.Label("Локальная сеть","Local network"), 154, out _txtLan, out _picQrLan);
            netRow.Controls.AddRange(new Control[] { cardLan });

            _btnToggleLan = MakeBtn(Ui.Label("Включить доступ для телефона (Wi-Fi)","Enable phone access (Wi-Fi)"), 16, 314, 244, 28, false);
            _btnToggleLan.Click += delegate
            {
                _btnToggleLan.Enabled = false;
                bool target = !_lanEnabled;
                ThreadPool.QueueUserWorkItem(delegate
                {
                    string err = _ctx.SetLanEnabled(target);
                    if (!string.IsNullOrEmpty(err))
                    {
                        try { BeginInvoke(new Action(delegate { MessageBox.Show(err, "EDWall-3D", MessageBoxButtons.OK, MessageBoxIcon.Warning); })); } catch { }
                    }
                    RefreshInfo();
                });
            };

            CheckBox chkAuto = new CheckBox
            {
                Text = Ui.Label("Запускать вместе с Windows (в трее)","Start with Windows (in system tray)"),
                AutoSize = true,
                Location = new Point(272, 319),
                Checked = PortalController.IsAutostartEnabled()
            };
            chkAuto.CheckedChanged += delegate { PortalController.SetAutostart(chkAuto.Checked); };

            Label lblLog = new Label { Text = Ui.Label("Журнал сервера:","Server log"), AutoSize = true, Location = new Point(16, 350), Font = new Font("Segoe UI", 9f, FontStyle.Bold) };
            _txtLog = new TextBox
            {
                Multiline = true,
                ReadOnly = true,
                ScrollBars = ScrollBars.Vertical,
                BackColor = Color.FromArgb(16, 35, 44),
                ForeColor = Color.FromArgb(215, 232, 240),
                Font = new Font("Consolas", 8.6f),
                BorderStyle = BorderStyle.FixedSingle,
                Location = new Point(16, 372),
                Size = new Size(608, 120),
                Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right
            };

            body.Controls.AddRange(new Control[]
            {
                _lblState, btnApp, btnBackup, btnFw, btnRestart, btnExit,
                netRow, _btnToggleLan, chkAuto, lblLog, _txtLog
            });
            FormClosing += delegate(object s, FormClosingEventArgs e)
            {
                if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); }
            };
            RefreshInfo();
        }

        private Panel MakeNetCard(string title, int x, out TextBox txtUrl, out PictureBox picQr)
        {
            Panel p = new Panel
            {
                Location = new Point(x, 0),
                Size = new Size(300, 222),
                BackColor = Color.White,
                BorderStyle = BorderStyle.FixedSingle
            };
            Label lbl = new Label { Text = title, Font = new Font("Segoe UI", 9.2f, FontStyle.Bold), Location = new Point(10, 8), AutoSize = true };
            picQr = new PictureBox { Location = new Point(78, 32), Size = new Size(140, 140), SizeMode = PictureBoxSizeMode.Zoom, BackColor = Color.White };
            txtUrl = new TextBox { ReadOnly = true, Location = new Point(10, 178), Size = new Size(202, 23), BorderStyle = BorderStyle.FixedSingle, BackColor = Color.FromArgb(245, 250, 251) };
            TextBox capturedTxt = txtUrl;
            Button copy = MakeBtn(Ui.Label("Копир.","Copy"), 218, 176, 72, 26, false);
            copy.Click += delegate
            {
                string toCopy = !string.IsNullOrEmpty(_lanQrUrl) ? _lanQrUrl : capturedTxt.Text;
                if (!string.IsNullOrEmpty(toCopy) && toCopy.StartsWith("http")) { try { Clipboard.SetText(toCopy); } catch { } }
            };
            p.Controls.AddRange(new Control[] { lbl, picQr, txtUrl, copy });
            return p;
        }

        private Button MakeBtn(string text, int x, int y, int w, int h, bool primary)
        {
            Button btn = new Button
            {
                Text = text,
                Location = new Point(x, y),
                Size = new Size(w, h),
                FlatStyle = FlatStyle.Flat,
                BackColor = primary ? Color.FromArgb(0, 107, 96) : Color.White,
                ForeColor = primary ? Color.White : Color.FromArgb(25, 53, 69),
                Font = new Font("Segoe UI", 8.6f, primary ? FontStyle.Bold : FontStyle.Regular),
                Cursor = Cursors.Hand
            };
            btn.FlatAppearance.BorderColor = primary ? Color.FromArgb(0, 107, 96) : Color.FromArgb(196, 214, 222);
            return btn;
        }

        private void SetQr(PictureBox box, string url)
        {
            Image prev = box.Image;
            box.Image = !string.IsNullOrEmpty(url) && url.StartsWith("http") ? QrRenderer.Render(url, 140) : null;
            if (prev != null) prev.Dispose();
        }

        private int _refreshTicket;

        public void AppendLogText(string logText)
        {
            if (IsDisposed) return;
            if (InvokeRequired) { try { BeginInvoke(new Action<string>(AppendLogText), logText); } catch { } return; }
            _txtLog.Text = logText ?? string.Empty;
            _txtLog.SelectionStart = _txtLog.TextLength;
            _txtLog.ScrollToCaret();
        }

        public void RefreshInfo()
        {
            if (IsDisposed) return;
            int ticket = Interlocked.Increment(ref _refreshTicket);
            ThreadPool.QueueUserWorkItem(delegate
            {
                bool enabled;
                string displayUrl;
                string qrUrl;
                _ctx.FetchLanInfo(out enabled, out displayUrl, out qrUrl);
                string logText = _ctx.GetRecentLog();
                if (IsDisposed || ticket != Volatile.Read(ref _refreshTicket)) return;
                try
                {
                    BeginInvoke(new Action(delegate
                    {
                        if (IsDisposed || ticket != Volatile.Read(ref _refreshTicket)) return;
                        _lanEnabled = enabled;
                        _lanQrUrl = qrUrl;
                        _txtLan.Text = string.IsNullOrEmpty(displayUrl) ? Ui.Label("отключён (только 127.0.0.1)","disabled (127.0.0.1 only)") : displayUrl;
                        SetQr(_picQrLan, qrUrl);
                        _btnToggleLan.Enabled = true;
                        _btnToggleLan.Text = enabled
                            ? Ui.Label("Отключить доступ в сеть","Disable phone access")
                            : Ui.Label("Включить доступ для телефона (Wi-Fi)","Enable phone access (Wi-Fi)");
                        _txtLog.Text = logText;
                        _txtLog.SelectionStart = _txtLog.TextLength;
                        _txtLog.ScrollToCaret();
                    }));
                }
                catch { }
            });
        }

        public void SetStateText(string text)
        {
            if (IsDisposed) return;
            if (InvokeRequired) { try { BeginInvoke(new Action<string>(SetStateText), text); } catch { } return; }
            _lblState.Text = text;
        }
    }

    internal sealed class PortalAppContext : ApplicationContext
    {
        private readonly string _portalDir;
        private readonly string _nodePath;
        private readonly string _dataDir;
        private readonly string _logPath;
        private readonly string _lanConfigPath;
        private readonly bool _noBrowser;
        private readonly bool _minimized;
        private readonly bool _showControlOnStart;
        private readonly EventWaitHandle _stopEvent;
        private readonly object _logLock = new object();
        private readonly StringBuilder _logBuffer = new StringBuilder();

        private readonly Control _uiMarshal;
        private SplashForm _splash;
        private ControlForm _controlForm;
        private NotifyIcon _trayIcon;
        private Icon _appIcon;
        private Process _serverProc;
        private volatile bool _shuttingDown;

        public PortalAppContext(string portalDir, string nodePath, bool noBrowser, bool minimized, bool showControlOnStart, EventWaitHandle stopEvent)
        {
            _portalDir = portalDir;
            _nodePath = nodePath;
            _dataDir = PortalController.ResolveDataDirectory(portalDir);
            try { Directory.CreateDirectory(_dataDir); Directory.CreateDirectory(Path.Combine(_dataDir, "logs")); } catch { }
            _logPath = Path.Combine(_dataDir, "logs", "tectum.log");
            _lanConfigPath = Path.Combine(_dataDir, "home-network.json");
            _noBrowser = noBrowser;
            _minimized = minimized;
            _showControlOnStart = showControlOnStart;
            _stopEvent = stopEvent;

            _uiMarshal = new Control();
            IntPtr h = _uiMarshal.Handle;
            try { _appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); }
            catch { _appIcon = SystemIcons.Application; }

            if (!_noBrowser && !_minimized)
            {
                _splash = new SplashForm();
                _splash.Show();
            }

            StartStopSignalListener();
            ThreadPool.QueueUserWorkItem(delegate { StartupSequence(); });
        }

        private void StartStopSignalListener()
        {
            Thread t = new Thread(delegate()
            {
                while (!_shuttingDown)
                {
                    try
                    {
                        if (_stopEvent.WaitOne(400))
                        {
                            RunOnUiThread(new Action(ShutdownAndExit));
                            break;
                        }
                    }
                    catch { break; }
                }
            });
            t.IsBackground = true;
            t.Start();
        }

        private void RunOnUiThread(Action action)
        {
            if (_uiMarshal != null && !_uiMarshal.IsDisposed && _uiMarshal.IsHandleCreated)
            {
                try { _uiMarshal.BeginInvoke(action); return; } catch { }
            }
            if (_splash != null && !_splash.IsDisposed && _splash.IsHandleCreated)
            {
                try { _splash.BeginInvoke(action); return; } catch { }
            }
            action();
        }

        private void UpdateSplash(string text)
        {
            if (_splash != null && !_splash.IsDisposed) _splash.SetStatus(text);
        }

        private void AppendLog(string message)
        {
            string line = "[" + DateTime.Now.ToString("HH:mm:ss") + "] " + message;
            string recent;
            lock (_logLock)
            {
                _logBuffer.AppendLine(line);
                if (_logBuffer.Length > 20000) _logBuffer.Remove(0, _logBuffer.Length - 12000);
                recent = _logBuffer.ToString();
                try { File.AppendAllText(_logPath, line + Environment.NewLine, Encoding.UTF8); } catch { }
            }
            if (_controlForm != null && !_controlForm.IsDisposed && _controlForm.Visible) _controlForm.AppendLogText(recent);
        }

        public string GetRecentLog() { lock (_logLock) { return _logBuffer.ToString(); } }

        public void FetchLanInfo(out bool enabled, out string displayUrl, out string qrUrl)
        {
            enabled = false;
            displayUrl = null;
            qrUrl = null;
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + PortalController.Port + "/api/network-info");
                req.Method = "GET";
                req.Timeout = 1500;
                req.ReadWriteTimeout = 1500;
                req.Proxy = null;
                req.AllowAutoRedirect = false;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                using (StreamReader sr = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
                {
                    string body = sr.ReadToEnd();
                    enabled = Regex.IsMatch(body, "\"lanEnabled\"\\s*:\\s*true");
                    Match mUrl = Regex.Match(body, "\"lanUrl\"\\s*:\\s*\"([^\"]+)\"");
                    Match mTok = Regex.Match(body, "\"lanToken\"\\s*:\\s*\"([^\"]+)\"");
                    if (enabled && mUrl.Success)
                    {
                        displayUrl = mUrl.Groups[1].Value;
                        qrUrl = mTok.Success
                            ? displayUrl + (displayUrl.Contains("?") ? "&" : "?") + "lan_token=" + mTok.Groups[1].Value
                            : displayUrl;
                    }
                }
            }
            catch { }
        }

        public string SetLanEnabled(bool enable)
        {
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + PortalController.Port + "/api/network-config");
                req.Method = "POST";
                req.ContentType = "application/json";
                req.Headers.Add("Origin", "http://127.0.0.1:" + PortalController.Port);
                req.Timeout = 4000;
                req.ReadWriteTimeout = 4000;
                req.Proxy = null;
                req.AllowAutoRedirect = false;
                byte[] payload = Encoding.UTF8.GetBytes(enable ? "{\"enabled\":true}" : "{\"enabled\":false}");
                req.ContentLength = payload.Length;
                using (Stream s = req.GetRequestStream()) s.Write(payload, 0, payload.Length);
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse()) { }
                AppendLog(enable
                    ? Ui.Label("Локальный доступ для телефона включён.","Phone LAN access enabled.")
                    : Ui.Label("Локальный доступ для телефона отключён.","Phone LAN access disabled."));
                return null;
            }
            catch (Exception ex)
            {
                AppendLog("[ERR] LAN toggle: " + ex.Message);
                return Ui.Label("Не удалось переключить доступ в локальной сети.\n","Could not toggle LAN access.\n") + ex.Message;
            }
        }

        public string ReadConfigUrl(string key)
        {
            try
            {
                if (!File.Exists(_lanConfigPath)) return null;
                string content = File.ReadAllText(_lanConfigPath, Encoding.UTF8);
                if (!Regex.IsMatch(content, "\"autoDetectLan\"\\s*:\\s*true")) return null;
                Match m = Regex.Match(content, "\"" + key + "\"\\s*:\\s*\"([^\"]+)\"");
                IPAddress ip;
                if (!m.Success || !IPAddress.TryParse(m.Groups[1].Value, out ip) ||
                    !Regex.IsMatch(ip.ToString(), @"^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)")) return null;
                return "http://" + ip + ":8775/";
            }
            catch { return null; }
        }

        private void SyncNetworkConfigFile()
        {
            try
            {
                if (!File.Exists(_lanConfigPath))
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(_lanConfigPath));
                    File.WriteAllText(_lanConfigPath, "{\r\n  \"autoDetectLan\": false\r\n}\r\n", new UTF8Encoding(false));
                    AppendLog(Ui.Label("Локальный режим: только 127.0.0.1 (LAN отключён по умолчанию)","Local only (127.0.0.1). LAN is off by default."));
                    return;
                }
                string current = File.ReadAllText(_lanConfigPath, Encoding.UTF8);
                if (!Regex.IsMatch(current, "\"autoDetectLan\"\\s*:\\s*true")) return;
                string ip = PortalController.DetectPrivateIpv4();
                List<string> lines = new List<string>();
                if (!string.IsNullOrEmpty(ip)) lines.Add("  \"lanHost\": \"" + ip + "\"");
                lines.Add("  \"autoDetectLan\": true");
                File.WriteAllText(_lanConfigPath, "{\r\n" + string.Join(",\r\n", lines.ToArray()) + "\r\n}\r\n", new UTF8Encoding(false));
                AppendLog(Ui.Label("Сеть обновлена: Wi-Fi=","Network updated. Wi-Fi=") + (ip ?? "—"));
            }
            catch (Exception ex)
            {
                AppendLog(Ui.Label("[ERR] Ошибка автоопределения сети: ","[ERR] Network detection failed. ") + ex.Message);
            }
        }

        private void StartupSequence()
        {
            try
            {
                UpdateSplash(Ui.Label("Определение Wi-Fi…","Detecting Wi-Fi…"));
                SyncNetworkConfigFile();

                UpdateSplash(Ui.Label("Проверка локального сервера…","Checking local server…"));
                AppendLog(Ui.Label("Проверка сервера EDWall-3D (порт 8775)…","Checking EDWall-3D server (port 8775)…"));

                if (!EnsureServerRunning())
                {
                    RunOnUiThread(delegate
                    {
                        CloseSplash();
                        MessageBox.Show(Ui.Label("Сервер EDWall-3D не ответил вовремя.\nПодробности:\n","EDWall-3D server timed out.\nSee log at\n") + _logPath, "EDWall-3D", MessageBoxButtons.OK, MessageBoxIcon.Error);
                        ShutdownAndExit();
                    });
                    return;
                }
                if (_shuttingDown) return;

                UpdateSplash(Ui.Label("Готово! Открытие окна приложения…","Ready. Opening EDWall-3D…"));
                Thread.Sleep(150);
                RunOnUiThread(new Action(OnReadyOnUi));
            }
            catch (Exception ex)
            {
                AppendLog("[ERR] " + ex.Message);
                RunOnUiThread(delegate
                {
                    CloseSplash();
                    MessageBox.Show(Ui.Label("Ошибка запуска EDWall-3D:\n","EDWall-3D startup failed.\n") + ex.Message, "EDWall-3D", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    ShutdownAndExit();
                });
            }
        }

        private bool EnsureServerRunning()
        {
            if (PortalController.ProbeHealth())
            {
                AppendLog(Ui.Label("Обнаружен уже работающий сервер EDWall-3D.","EDWall-3D server already running."));
                return true;
            }
            string nodeVer;
            if (!PortalController.IsSupportedNodeVersion(_nodePath, out nodeVer))
            {
                AppendLog(Ui.Label("Требуется Node.js 24.x (обнаружена версия: ", "Node.js 24.x is required (found: ") + (string.IsNullOrEmpty(nodeVer) ? "unknown" : nodeVer) + ").");
                throw new InvalidOperationException(Ui.Label(
                    "Требуется Node.js 24.x (найдено: " + (string.IsNullOrEmpty(nodeVer) ? "неизвестно" : nodeVer) + "). Установите Node.js 24 или используйте runtime\\node.exe.",
                    "Node.js 24.x is required (found: " + (string.IsNullOrEmpty(nodeVer) ? "unknown" : nodeVer) + "). Install Node.js 24 or bundle runtime\\node.exe."));
            }
            string serverEntry = File.Exists(Path.Combine(_portalDir, "server", "server.mjs"))
                ? Path.Combine("server", "server.mjs")
                : "server.mjs";
            AppendLog(Ui.Label("Запуск Node.js: ","Starting Node.js ") + _nodePath + " " + serverEntry);
            ProcessStartInfo psi = new ProcessStartInfo
            {
                FileName = _nodePath,
                Arguments = serverEntry,
                WorkingDirectory = _portalDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };
            psi.EnvironmentVariables["TECTUM_DATA_DIR"] = _dataDir;
            Process proc = new Process { StartInfo = psi };
            proc.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { if (!string.IsNullOrEmpty(e.Data)) AppendLog(e.Data); };
            proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (!string.IsNullOrEmpty(e.Data)) AppendLog("[ERR] " + e.Data); };
            proc.Start();
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();
            _serverProc = proc;

            if (_shuttingDown) { PortalController.KillProcessTree(proc.Id); return false; }

            UpdateSplash(Ui.Label("Запуск локального сервера…","Starting local server…"));
            Stopwatch sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < 15000 && !_shuttingDown)
            {
                if (proc.HasExited) { AppendLog(Ui.Label("server.mjs завершился с кодом ","server.mjs exited with code ") + proc.ExitCode); return false; }
                if (PortalController.ProbeHealth()) return true;
                Thread.Sleep(220);
            }
            return false;
        }

        private void CloseSplash()
        {
            if (_splash != null && !_splash.IsDisposed) { _splash.Close(); _splash.Dispose(); _splash = null; }
        }

        private void OnReadyOnUi()
        {
            CloseSplash();
            EnsureTrayIcon();
            if (_showControlOnStart) ShowControlWindow();
            if (!_noBrowser && !_minimized)
            {
                PortalController.OpenAppWindow(PortalController.LocalUrl);
                string lan = ReadConfigUrl("lanHost");
                string tip = Ui.Label("ПК: 127.0.0.1:8775","PC 127.0.0.1:8775") + (lan != null ? " · Wi-Fi: " + lan : "");
                _trayIcon.ShowBalloonTip(3000, Ui.Label("EDWall-3D запущен","EDWall-3D is running"), tip, ToolTipIcon.Info);
            }
        }

        private void EnsureTrayIcon()
        {
            if (_trayIcon != null) return;
            ContextMenuStrip menu = new ContextMenuStrip();

            ToolStripMenuItem openApp = new ToolStripMenuItem(Ui.Label("Открыть EDWall-3D","Open EDWall-3D"));
            openApp.Font = new Font(openApp.Font, FontStyle.Bold);
            openApp.Click += delegate { PortalController.OpenAppWindow(PortalController.LocalUrl); };

            ToolStripMenuItem openBrowser = new ToolStripMenuItem(Ui.Label("Открыть во вкладке браузера","Open in a browser tab"));
            openBrowser.Click += delegate { PortalController.OpenInDefaultBrowser(PortalController.LocalUrl); };

            ToolStripMenuItem controlItem = new ToolStripMenuItem(Ui.Label("Окно управления, Wi-Fi (QR)","Server control and Wi-Fi (QR)"));
            controlItem.Click += delegate { ShowControlWindow(); };

            ToolStripMenuItem backupItem = new ToolStripMenuItem(Ui.Label("Создать бэкап данных (.zip)","Create backup (.zip)"));
            backupItem.Click += delegate { SaveBackupAsync(); };

            ToolStripMenuItem autoItem = new ToolStripMenuItem(Ui.Label("Запускать вместе с Windows","Start with Windows"));
            autoItem.CheckOnClick = true;
            autoItem.Checked = PortalController.IsAutostartEnabled();
            autoItem.Click += delegate { PortalController.SetAutostart(autoItem.Checked); };

            ToolStripMenuItem restartItem = new ToolStripMenuItem(Ui.Label("Перезапустить сервер","Restart server"));
            restartItem.Click += delegate { RestartServerAsync(); };

            ToolStripMenuItem logItem = new ToolStripMenuItem(Ui.Label("Открыть лог сервера","Open server log"));
            logItem.Click += delegate
            {
                try
                {
                    if (!File.Exists(_logPath)) AppendLog(Ui.Label("Лог создан.","Log created."));
                    Process.Start(new ProcessStartInfo("notepad.exe", "\"" + _logPath + "\"") { UseShellExecute = true });
                }
                catch { }
            };

            ToolStripMenuItem dataItem = new ToolStripMenuItem(Ui.Label("Открыть папку данных","Open data folder"));
            dataItem.Click += delegate { try { Process.Start("explorer.exe", "\"" + _dataDir + "\""); } catch { } };

            ToolStripMenuItem exitItem = new ToolStripMenuItem(Ui.Label("Выход (остановить сервер)","Exit and stop server"));
            exitItem.Click += delegate { ShutdownAndExit(); };

            ToolStripMenuItem languageItem = new ToolStripMenuItem(Ui.Label("English (EN)", "Русский (RU)"));
            languageItem.Click += delegate {
                Ui.Toggle();
                bool visible = _controlForm != null && !_controlForm.IsDisposed && _controlForm.Visible;
                if (_controlForm != null) { _controlForm.Dispose(); _controlForm = null; }
                _trayIcon.Visible = false;
                _trayIcon.Dispose();
                _trayIcon = null;
                EnsureTrayIcon();
                if (visible) ShowControlWindow();
            };
            menu.Items.AddRange(new ToolStripItem[]
            {
                openApp, openBrowser, languageItem, new ToolStripSeparator(),
                controlItem, backupItem, autoItem, restartItem, logItem, dataItem,
                new ToolStripSeparator(), exitItem
            });

            _trayIcon = new NotifyIcon
            {
                Text = Ui.Label("EDWall-3D — Локальный сервер + Wi-Fi","EDWall-3D — Local server and Wi-Fi"),
                Icon = _appIcon,
                ContextMenuStrip = menu,
                Visible = true
            };
            _trayIcon.DoubleClick += delegate { PortalController.OpenAppWindow(PortalController.LocalUrl); };
        }

        private void ShowControlWindow()
        {
            if (_controlForm == null || _controlForm.IsDisposed) _controlForm = new ControlForm(this);
            _controlForm.RefreshInfo();
            if (!_controlForm.Visible) _controlForm.Show();
            if (_controlForm.WindowState == FormWindowState.Minimized) _controlForm.WindowState = FormWindowState.Normal;
            _controlForm.Activate();
        }

        public void SaveBackupAsync()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    string backupsDir = Path.Combine(_dataDir, "backups");
                    Directory.CreateDirectory(backupsDir);
                    string target = Path.Combine(backupsDir, "edwall-backup-" + DateTime.Now.ToString("yyyy-MM-dd_HH-mm") + ".zip");
                    HttpWebRequest request = (HttpWebRequest)WebRequest.Create(PortalController.BackupUrl);
                    request.Proxy = null;
                    request.AllowAutoRedirect = false;
                    using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                    {
                        if (response.StatusCode != HttpStatusCode.OK) throw new IOException(Ui.Label("Не удалось получить резервную копию.","Could not retrieve backup."));
                        using (Stream input = response.GetResponseStream())
                        using (FileStream output = File.Create(target)) input.CopyTo(output);
                    }
                    AppendLog(Ui.Label("Бэкап сохранён: ","Backup saved to ") + target);
                    RunOnUiThread(delegate
                    {
                        if (_trayIcon != null) _trayIcon.ShowBalloonTip(2500, Ui.Label("Бэкап создан","Backup complete"), Path.GetFileName(target), ToolTipIcon.Info);
                        try { Process.Start("explorer.exe", "/select,\"" + target + "\""); } catch { }
                    });
                }
                catch (Exception ex)
                {
                    AppendLog(Ui.Label("[ERR] Ошибка бэкапа: ","[ERR] Backup failed. ") + ex.Message);
                    RunOnUiThread(delegate { MessageBox.Show(Ui.Label("Не удалось создать бэкап:\n","Could not create backup.\n") + ex.Message, "EDWall-3D", MessageBoxButtons.OK, MessageBoxIcon.Error); });
                }
            });
        }

        public void UpdateNetworkAndRestart()
        {
            SyncNetworkConfigFile();
            RestartServerAsync();
        }

        public void RestartServerAsync()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                AppendLog(Ui.Label("Перезапуск сервера EDWall-3D…","Restarting EDWall-3D…"));
                if (_controlForm != null) _controlForm.SetStateText(Ui.Label("Статус: перезапуск…","Restarting…"));
                StopServerProcess();
                Thread.Sleep(350);
                bool ok = EnsureServerRunning();
                if (_controlForm != null)
                {
                    _controlForm.SetStateText(ok ? Ui.Label("Статус: работает (http://127.0.0.1:8775/)","Running (http://127.0.0.1:8775/)") : Ui.Label("Статус: ошибка запуска","Startup failed"));
                    _controlForm.RefreshInfo();
                }
                if (ok && _trayIcon != null)
                {
                    RunOnUiThread(delegate { _trayIcon.ShowBalloonTip(2000, "EDWall-3D", Ui.Label("Сервер перезапущен.","Server restarted."), ToolTipIcon.Info); });
                }
            });
        }

        private void StopServerProcess()
        {
            Process proc = _serverProc;
            _serverProc = null;
            if (proc != null)
            {
                try { if (!proc.HasExited) { AppendLog(Ui.Label("Остановка сервера (PID ","Stopping server (PID ") + proc.Id + ")…"); PortalController.KillProcessTree(proc.Id); } }
                catch { }
                finally { try { proc.Dispose(); } catch { } }
            }
        }

        public void ShutdownAndExit()
        {
            if (_shuttingDown) return;
            _shuttingDown = true;
            CloseSplash();
            if (_controlForm != null && !_controlForm.IsDisposed) { try { _controlForm.Dispose(); } catch { } }
            if (_trayIcon != null) { try { _trayIcon.Visible = false; _trayIcon.Dispose(); } catch { } _trayIcon = null; }
            StopServerProcess();
            ExitThread();
        }
    }
}
