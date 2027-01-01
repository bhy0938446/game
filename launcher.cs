using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

internal static class Launcher
{
    private const string ProductFolder = "LayeredMazeDesktop";
    private const string ProductVersion = "0.9.1";

    [STAThread]
    private static void Main()
    {
        try
        {
            string launcherDirectory = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            string installRoot = Path.Combine(launcherDirectory, ".layered-maze-runtime", ProductVersion);
            string appExecutable = FindApplicationExecutable(installRoot);

            if (appExecutable == null)
            {
                Directory.CreateDirectory(installRoot);
                string archivePath = Path.Combine(installRoot, "app.7z");
                string extractorPath = Path.Combine(installRoot, "7za.exe");
                ExtractResource("app-v2.7z", archivePath);
                ExtractResource("7za.exe", extractorPath);

                var extract = new ProcessStartInfo
                {
                    FileName = extractorPath,
                    Arguments = "x " + Quote(archivePath) + " -y -o" + Quote(installRoot),
                    WorkingDirectory = installRoot,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden,
                };
                using (Process process = Process.Start(extract))
                {
                    process.WaitForExit();
                    if (process.ExitCode != 0)
                        throw new InvalidOperationException("游戏文件解压失败，代码 " + process.ExitCode);
                }

                appExecutable = FindApplicationExecutable(installRoot);
                if (appExecutable == null)
                    throw new FileNotFoundException("找不到游戏主程序");

                TryDelete(archivePath);
                TryDelete(extractorPath);
            }

            var start = new ProcessStartInfo
            {
                FileName = appExecutable,
                WorkingDirectory = Path.GetDirectoryName(appExecutable),
                UseShellExecute = false,
            };
            Process.Start(start);
        }
        catch (Exception error)
        {
            try { File.WriteAllText(Path.Combine(Path.GetTempPath(), "layered-maze-launcher-error.txt"), error.ToString()); } catch { }
            Console.Error.WriteLine(error);
            MessageBox.Show(
                "游戏启动失败。\n\n" + error.Message,
                "层渊回廊",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }

    private static string FindApplicationExecutable(string appDirectory)
    {
        if (!Directory.Exists(appDirectory)) return null;
        string[] matches = Directory.GetFiles(appDirectory, "*.exe", SearchOption.AllDirectories);
        foreach (string match in matches)
        {
            if (!Path.GetFileName(match).Equals("7za.exe", StringComparison.OrdinalIgnoreCase))
                return match;
        }
        return null;
    }

    private static void ExtractResource(string name, string destination)
    {
        using (Stream input = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        {
            if (input == null) throw new FileNotFoundException("找不到内置资源 " + name);
            using (FileStream output = File.Create(destination)) input.CopyTo(output);
        }
    }

    private static string Quote(string value)
    {
        return "\"" + value.Replace("\"", "\\\"") + "\"";
    }

    private static void TryDelete(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
    }
}
