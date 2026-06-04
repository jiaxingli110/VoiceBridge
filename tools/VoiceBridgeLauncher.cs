using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;
using System.Windows.Forms;

namespace VoiceBridgeLauncher
{
    internal static class Program
    {
        private const string HealthUrl = "http://127.0.0.1:8765/health";
        private const string LauncherVersion = "2026.06.04.1";

        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string root = FindProjectRoot(AppDomain.CurrentDomain.BaseDirectory);
            string python = Environment.GetEnvironmentVariable("VOICEBRIDGE_PYTHON");
            if (string.IsNullOrWhiteSpace(python))
            {
                python = @"C:\Users\Administrator\miniconda3\envs\langchain_qwen_16g\python.exe";
            }

            string electron = Path.Combine(root, "node_modules", "electron", "dist", "electron.exe");
            if (!File.Exists(electron))
            {
                ShowError("找不到 Electron：\n" + electron);
                return;
            }

            if (!File.Exists(python))
            {
                ShowError("找不到 Python 环境：\n" + python);
                return;
            }

            Process serverProcess = null;
            bool serverStartedHere = false;

            try
            {
                if (!IsHealthy())
                {
                    serverProcess = StartServer(root, python);
                    serverStartedHere = true;
                    if (!WaitForServer())
                    {
                        ShowError("本地模型服务启动超时，请稍后重试。");
                        return;
                    }
                }

                using (Process appProcess = StartDesktopApp(root, electron))
                {
                    appProcess.WaitForExit();
                }
            }
            catch (Exception ex)
            {
                ShowError(ex.Message);
            }
            finally
            {
                if (serverStartedHere && serverProcess != null && !serverProcess.HasExited)
                {
                    try
                    {
                        serverProcess.Kill();
                    }
                    catch
                    {
                    }
                }
            }
        }

        private static Process StartServer(string root, string python)
        {
            var info = new ProcessStartInfo
            {
                FileName = python,
                Arguments = "-m uvicorn local_server.server:app --host 127.0.0.1 --port 8765 --log-level info",
                WorkingDirectory = root,
                CreateNoWindow = true,
                UseShellExecute = false,
                WindowStyle = ProcessWindowStyle.Hidden,
            };
            return Process.Start(info);
        }

        private static string FindProjectRoot(string startDirectory)
        {
            var directory = new DirectoryInfo(startDirectory);
            while (directory != null)
            {
                string packageJson = Path.Combine(directory.FullName, "package.json");
                string nodeModules = Path.Combine(directory.FullName, "node_modules");
                string localServer = Path.Combine(directory.FullName, "local_server");
                if (File.Exists(packageJson) && Directory.Exists(nodeModules) && Directory.Exists(localServer))
                {
                    return directory.FullName;
                }
                directory = directory.Parent;
            }
            return AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
        }

        private static Process StartDesktopApp(string root, string electron)
        {
            var info = new ProcessStartInfo
            {
                FileName = electron,
                Arguments = Quote(root),
                WorkingDirectory = root,
                UseShellExecute = false,
            };
            return Process.Start(info);
        }

        private static bool WaitForServer()
        {
            for (int i = 0; i < 90; i += 1)
            {
                if (IsHealthy())
                {
                    return true;
                }
                Thread.Sleep(1000);
            }
            return false;
        }

        private static bool IsHealthy()
        {
            try
            {
                var request = (HttpWebRequest)WebRequest.Create(HealthUrl);
                request.Timeout = 1500;
                request.Method = "GET";
                using (var response = (HttpWebResponse)request.GetResponse())
                {
                    return response.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

        private static string Quote(string value)
        {
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }

        private static void ShowError(string message)
        {
            MessageBox.Show(message, "VoiceBridge", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
