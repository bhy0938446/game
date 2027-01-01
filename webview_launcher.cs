using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.WinForms;

internal sealed class GameForm : Form
{
    private readonly string runtimeDirectory;
    private readonly WebView2 browser = new WebView2();

    public GameForm(string runtimeDirectory)
    {
        this.runtimeDirectory = runtimeDirectory;
        Text = "层渊回廊";
        Width = 1440;
        Height = 900;
        MinimumSize = new System.Drawing.Size(960, 640);
        StartPosition = FormStartPosition.CenterScreen;
        browser.Dock = DockStyle.Fill;
        Controls.Add(browser);
        Shown += async (sender, args) => await StartBrowser();
    }

    private async Task StartBrowser()
    {
        await browser.EnsureCoreWebView2Async();
        browser.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
        browser.CoreWebView2.Settings.AreBrowserAcceleratorKeysEnabled = false;
        browser.CoreWebView2.ContextMenuRequested += (sender, args) => args.Handled = true;
        browser.CoreWebView2.Navigate(new Uri(Path.Combine(runtimeDirectory, "index.html")).AbsoluteUri);
    }
}

internal static class WebViewLauncher
{
    private const string RuntimeFolder = ".layered-maze-webview";

    [STAThread]
    private static void Main()
    {
        try
        {
            string baseDirectory = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            string runtimeDirectory = Path.Combine(baseDirectory, RuntimeFolder);
            PrepareRuntime(runtimeDirectory);
            AppDomain.CurrentDomain.AssemblyResolve += (sender, args) => ResolveRuntimeAssembly(args, runtimeDirectory);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new GameForm(runtimeDirectory));
        }
        catch (Exception error)
        {
            try { File.WriteAllText(Path.Combine(Path.GetTempPath(), "layered-maze-webview-error.txt"), error.ToString()); } catch { }
            MessageBox.Show("游戏启动失败。\n\n" + error.Message, "层渊回廊", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private static Assembly ResolveRuntimeAssembly(ResolveEventArgs args, string runtimeDirectory)
    {
        string name = new AssemblyName(args.Name).Name + ".dll";
        string path = Path.Combine(runtimeDirectory, name);
        return File.Exists(path) ? Assembly.LoadFrom(path) : null;
    }

    private static void PrepareRuntime(string runtimeDirectory)
    {
        Directory.CreateDirectory(runtimeDirectory);
        string marker = Path.Combine(runtimeDirectory, "game-ready.marker");
        string index = Path.Combine(runtimeDirectory, "index.html");
        if (!File.Exists(marker) || !File.Exists(index))
        {
            string archive = Path.Combine(runtimeDirectory, "game.zip");
            ExtractResource("game.zip", archive);
            ZipFile.ExtractToDirectory(archive, runtimeDirectory);
            TryDelete(archive);
            File.WriteAllText(marker, "0.9.0");
        }
        ExtractResourceIfMissing("Microsoft.Web.WebView2.Core.dll", runtimeDirectory);
        ExtractResourceIfMissing("Microsoft.Web.WebView2.WinForms.dll", runtimeDirectory);
        ExtractResourceIfMissing("WebView2Loader.dll", runtimeDirectory);
    }

    private static void ExtractResourceIfMissing(string name, string directory)
    {
        string path = Path.Combine(directory, name);
        if (File.Exists(path)) return;
        ExtractResource(name, path);
    }

    private static void ExtractResource(string name, string destination)
    {
        using (Stream input = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        {
            if (input == null) throw new FileNotFoundException("找不到内置资源 " + name);
            using (FileStream output = File.Create(destination)) input.CopyTo(output);
        }
    }

    private static void TryDelete(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
    }
}
