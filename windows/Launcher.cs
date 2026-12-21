using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Salience")]
[assembly: AssemblyProduct("Salience")]
[assembly: AssemblyVersion("0.6.0.0")]

internal static class Launcher
{
    private const string Url = "http://127.0.0.1:" + Settings.Port + "/";
    private static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;

    // Never follow a redirect, use a proxy, or open an unrelated local site.
    private static bool Ready()
    {
        var request = (HttpWebRequest)WebRequest.Create(Url + "health");
        request.Proxy = null;
        request.AllowAutoRedirect = false;
        request.KeepAlive = false;
        request.Timeout = request.ReadWriteTimeout = 1500;
        try
        {
            using (var response = (HttpWebResponse)request.GetResponse())
            using (var body = response.GetResponseStream())
            {
                if (response.StatusCode == HttpStatusCode.OK)
                {
                    foreach (byte b in Encoding.ASCII.GetBytes("Salience/2"))
                        if (body.ReadByte() != b) throw WrongService();
                    if (body.ReadByte() == -1) return true;
                }
                throw WrongService();
            }
        }
        catch (WebException error)
        {
            if (error.Response != null) error.Response.Dispose();
            if (error.Status == WebExceptionStatus.ConnectFailure ||
                error.Status == WebExceptionStatus.Timeout) return false;
            throw WrongService();
        }
    }

    private static Exception WrongService()
    {
        return new InvalidOperationException("Another service answered on port " + Settings.Port +
            ". Close the conflicting service and open Salience again.");
    }

    private static string Node()
    {
        string standard = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
        if (File.Exists(standard)) return standard;
        foreach (string item in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            string dir = item.Trim().Trim('"');
            if (dir.IndexOf("onedrive", StringComparison.OrdinalIgnoreCase) >= 0 || dir.Length < 3 || dir[1] != ':' || dir[2] != '\\') continue;
            string file = Path.Combine(dir, "node.exe");
            if (File.Exists(file)) return file;
        }
        throw new FileNotFoundException("Install Node.js and ensure node.exe is available on PATH.");
    }

    private static void StartServer()
    {
        using (var gate = new Mutex(false, @"Local\Salience.Start." + Settings.Port))
        {
            try
            {
                if (!gate.WaitOne(20000)) throw new TimeoutException("Salience is still starting. Try again shortly.");
            }
            catch (AbandonedMutexException) { /* This process now owns the lock. */ }
            try
            {
                if (Ready()) return;
                string script = Path.Combine(Root, Settings.Script);
                if (!File.Exists(script)) throw new FileNotFoundException("Keep Salience.exe beside " + Settings.Script + ".");
                var info = new ProcessStartInfo(Node(), Settings.Flags + " " + Settings.Script) {
                    UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Root
                };
                using (var child = Process.Start(info))
                {
                    var clock = Stopwatch.StartNew();
                    do
                    {
                        Thread.Sleep(150);
                        if (Ready()) return;
                        if (child.HasExited) throw new InvalidOperationException(
                            "Salience stopped during startup. Check your Node.js version and port " + Settings.Port +
                            ". For details, run node " + Settings.Script + " in the application folder.");
                    } while (clock.ElapsedMilliseconds < 15000);
                }
                throw new TimeoutException("Salience did not respond at " + Url + " within 15 seconds.");
            }
            finally { gate.ReleaseMutex(); }
        }
    }

    private static void Install(bool argus)
    {
        string folder = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        if (String.IsNullOrEmpty(folder)) throw new DirectoryNotFoundException("Windows could not locate the Start menu.");
        string link = Path.Combine(folder, "Salience.lnk");
        string exe = Assembly.GetExecutingAssembly().Location;
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        dynamic shortcut = shell.CreateShortcut(link);
        if (File.Exists(link) && !String.Equals((string)shortcut.TargetPath, exe, StringComparison.OrdinalIgnoreCase))
            throw new IOException("An existing Salience shortcut points elsewhere. Rename it before installing.");
        shortcut.TargetPath = exe;
        shortcut.Arguments = argus ? "--argus" : "";
        shortcut.WorkingDirectory = Root;
        shortcut.Description = argus ? "Open Argus in Salience" : "Open Salience Inbox";
        shortcut.IconLocation = exe + ",0";
        shortcut.Save();
        if (!File.Exists(link)) throw new IOException("Windows did not save the shortcut.");
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            if (args.Length > 1) return 2;
            string option = args.Length == 0 ? "" : args[0];
            if (option == "--install" || option == "--install-argus")
            {
                Install(option == "--install-argus");
                return 0;
            }
            if (option == "--check") return Ready() ? 0 : 1;
            if (option != "" && option != "--argus" && option != "--start-only") return 2;
            StartServer();
            if (option != "--start-only")
            {
                string page = option == "--argus" ? Url + "#argus" : Url;
                Process.Start(new ProcessStartInfo(page) { UseShellExecute = true });
            }
            return 0;
        }
        catch (Exception error)
        {
            if (args.Length == 0 || args[0] == "--argus") MessageBox.Show(error.Message, "Salience", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
