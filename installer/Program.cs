using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;

const string DEFAULT_JOIN_URL = "https://ramibarr-prog.github.io/schoolDashboard/";

try
{
    if (args.Length > 1 || (args.Length == 1 && !args[0].StartsWith("--url=", StringComparison.Ordinal)))
        throw new ArgumentException("יש לציין כתובת באמצעות --url=\"כתובת\" בלבד.");

    string url = args.Length == 0 ? DEFAULT_JOIN_URL : args[0]["--url=".Length..];
    if (url.Any(char.IsControl) || !Uri.TryCreate(url, UriKind.Absolute, out Uri? uri) ||
        (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        throw new ArgumentException("כתובת ההצטרפות חייבת להיות כתובת HTTP או HTTPS תקינה.");

    string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
    if (string.IsNullOrEmpty(desktop) || string.IsNullOrEmpty(localAppData))
        throw new InvalidOperationException("לא ניתן לאתר את שולחן העבודה או את תיקיית הנתונים המקומית.");

    string iconDirectory = Path.Combine(localAppData, "AtgareiHaatid");
    Directory.CreateDirectory(iconDirectory);
    string iconPath = Path.Combine(iconDirectory, "dashboard.ico");
    using (Stream icon = Assembly.GetExecutingAssembly().GetManifestResourceStream("dashboard.ico")
        ?? throw new InvalidOperationException("משאב האייקון לא נמצא במתקין."))
    using (FileStream destination = File.Create(iconPath))
        icon.CopyTo(destination);

    string shortcutPath = Path.Combine(desktop, "לוח בקרה פדגוגי.url");
    string contents = $"[InternetShortcut]\r\nURL={url}\r\nIconIndex=0\r\nIconFile={iconPath}\r\n";
    File.WriteAllText(shortcutPath, contents, Encoding.Unicode);
    Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
}
catch (Exception error)
{
    NativeMethods.MessageBox(IntPtr.Zero, $"ההתקנה נכשלה: {error.Message}", "לוח בקרה פדגוגי", 0x10);
    return 1;
}

return 0;

static class NativeMethods
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    internal static extern int MessageBox(IntPtr window, string text, string caption, uint type);
}
