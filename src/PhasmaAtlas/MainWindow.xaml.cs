using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Interop;
using Microsoft.Web.WebView2.Core;

namespace PhasmaAtlas;

public partial class MainWindow : Window
{
    private const int HotkeyIdPrimary = 9001;
    private const int HotkeyIdSecondary = 9002;

    private HwndSource? _hwndSource;
    private IntPtr _hwnd = IntPtr.Zero;
    private bool _isHiddenByHotkey;
    private bool _isCompactMode;
    private Rect _savedNormalRect = Rect.Empty;
    private string _currentHotkeyMode = "both"; // "both" | "f2" | "insert" | "altg" | "off"
    private double _currentOpacity = 0.96;
    private readonly Dictionary<string, string> _embeddedMap = new(StringComparer.OrdinalIgnoreCase);

    public MainWindow()
    {
        InitializeComponent();
        BuildEmbeddedAssetIndex();
        SourceInitialized += OnSourceInitialized;
        Loaded += OnLoaded;
        Closed += OnClosed;
    }

    private void BuildEmbeddedAssetIndex()
    {
        var asm = Assembly.GetExecutingAssembly();
        foreach (var rawName in asm.GetManifestResourceNames())
        {
            var normalized = rawName.Replace('\\', '/');
            if (normalized.StartsWith("wwwroot/", StringComparison.OrdinalIgnoreCase))
            {
                var rel = normalized["wwwroot/".Length..];
                _embeddedMap[rel] = rawName;
            }
        }
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        _hwnd = new WindowInteropHelper(this).Handle;
        _hwndSource = HwndSource.FromHwnd(_hwnd);
        _hwndSource?.AddHook(WndProc);

        // Enable Windows 11 rounded corners when supported
        try
        {
            int pref = NativeMethods.DWMWCP_ROUND;
            NativeMethods.DwmSetWindowAttribute(_hwnd, NativeMethods.DWMWA_WINDOW_CORNER_PREFERENCE, ref pref, Marshal.SizeOf<int>());
        }
        catch
        {
            // Ignore on older Windows versions
        }

        // Enable WS_EX_LAYERED so WebView2 supports smooth window translucency
        int exStyle = NativeMethods.GetWindowLong(_hwnd, NativeMethods.GWL_EXSTYLE);
        NativeMethods.SetWindowLong(_hwnd, NativeMethods.GWL_EXSTYLE, exStyle | NativeMethods.WS_EX_LAYERED);
        ApplyWindowOpacity(_currentOpacity);

        ApplyHotkeyMode(_currentHotkeyMode);
    }

    private void ApplyWindowOpacity(double value)
    {
        _currentOpacity = Math.Clamp(value, 0.35, 1.0);
        if (_hwnd == IntPtr.Zero) return;
        byte alpha = (byte)Math.Round(_currentOpacity * 255.0);
        NativeMethods.SetLayeredWindowAttributes(_hwnd, 0, alpha, NativeMethods.LWA_ALPHA);
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            var userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "PhasmaAtlas",
                "WebView2");
            Directory.CreateDirectory(userDataDir);

            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
            await WebView.EnsureCoreWebView2Async(env);

            var core = WebView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
#if DEBUG
            core.Settings.AreDevToolsEnabled = true;
#else
            core.Settings.AreDevToolsEnabled = false;
#endif

            // 注册内嵌资源拦截器：直接从 EXE 内存流返回 HTML/CSS/JS，实现零外部文件的纯单文件运行
            core.AddWebResourceRequestedFilter("https://phasma.atlas/*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnWebResourceRequested;

            core.WebMessageReceived += OnWebMessageReceived;
            core.NavigationCompleted += (_, _) => PushHostState();
            core.Navigate("https://phasma.atlas/index.html");
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                $"初始化界面引擎失败，请确认系统已安装 Microsoft Edge WebView2 Runtime。\n\n详细信息：{ex.Message}",
                "探灵手账 · 启动错误",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }

    private void OnWebResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        try
        {
            var uri = new Uri(e.Request.Uri);
            var relPath = uri.AbsolutePath.TrimStart('/');
            if (string.IsNullOrEmpty(relPath)) relPath = "index.html";
            relPath = relPath.Replace('\\', '/');

            var asm = Assembly.GetExecutingAssembly();
            if (!_embeddedMap.TryGetValue(relPath, out var rawResName))
            {
                e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                    Stream.Null, 404, "Not Found", "Content-Type: text/plain; charset=utf-8");
                return;
            }

            using var resStream = asm.GetManifestResourceStream(rawResName);
            if (resStream == null)
            {
                e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                    Stream.Null, 404, "Not Found", "Content-Type: text/plain; charset=utf-8");
                return;
            }

            var ms = new MemoryStream();
            resStream.CopyTo(ms);
            ms.Position = 0;
            e.Response = WebView.CoreWebView2.Environment.CreateWebResourceResponse(
                ms, 200, "OK", $"Content-Type: {GetMimeType(relPath)}\r\nCache-Control: no-cache");
        }
        catch
        {
            // Fallback to default handling
        }
    }

    private static string GetMimeType(string path)
    {
        return Path.GetExtension(path).ToLowerInvariant() switch
        {
            ".html" => "text/html; charset=utf-8",
            ".css" => "text/css; charset=utf-8",
            ".js" => "application/javascript; charset=utf-8",
            ".json" => "application/json; charset=utf-8",
            ".svg" => "image/svg+xml",
            ".png" => "image/png",
            ".ico" => "image/x-icon",
            ".woff2" => "font/woff2",
            _ => "application/octet-stream"
        };
    }

    private void OnClosed(object? sender, EventArgs e)
    {
        UnregisterAllHotkeys();
        _hwndSource?.RemoveHook(WndProc);
    }

    private void UnregisterAllHotkeys()
    {
        if (_hwnd == IntPtr.Zero) return;
        NativeMethods.UnregisterHotKey(_hwnd, HotkeyIdPrimary);
        NativeMethods.UnregisterHotKey(_hwnd, HotkeyIdSecondary);
    }

    private void ApplyHotkeyMode(string mode)
    {
        _currentHotkeyMode = mode;
        if (_hwnd == IntPtr.Zero) return;
        UnregisterAllHotkeys();

        switch (mode)
        {
            case "f2":
                NativeMethods.RegisterHotKey(_hwnd, HotkeyIdPrimary, NativeMethods.MOD_NOREPEAT, NativeMethods.VK_F2);
                break;
            case "insert":
                NativeMethods.RegisterHotKey(_hwnd, HotkeyIdPrimary, NativeMethods.MOD_NOREPEAT, NativeMethods.VK_INSERT);
                break;
            case "altg":
                NativeMethods.RegisterHotKey(_hwnd, HotkeyIdPrimary, NativeMethods.MOD_ALT | NativeMethods.MOD_NOREPEAT, NativeMethods.VK_G);
                break;
            case "off":
                break;
            default: // "both"
                NativeMethods.RegisterHotKey(_hwnd, HotkeyIdPrimary, NativeMethods.MOD_NOREPEAT, NativeMethods.VK_F2);
                NativeMethods.RegisterHotKey(_hwnd, HotkeyIdSecondary, NativeMethods.MOD_NOREPEAT, NativeMethods.VK_INSERT);
                break;
        }
    }

    private IntPtr WndProc(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg == NativeMethods.WM_HOTKEY)
        {
            int id = wParam.ToInt32();
            if (id == HotkeyIdPrimary || id == HotkeyIdSecondary)
            {
                ToggleVisibility();
                handled = true;
            }
        }
        return IntPtr.Zero;
    }

    private void ToggleVisibility()
    {
        if (_isHiddenByHotkey || Visibility != Visibility.Visible || WindowState == WindowState.Minimized)
        {
            Show();
            if (WindowState == WindowState.Minimized)
            {
                WindowState = WindowState.Normal;
            }
            Activate();
            _isHiddenByHotkey = false;
        }
        else
        {
            Hide();
            _isHiddenByHotkey = true;
        }
    }

    private void ToggleCompactMode()
    {
        if (!_isCompactMode)
        {
            if (WindowState == WindowState.Maximized)
            {
                WindowState = WindowState.Normal;
            }
            _savedNormalRect = new Rect(Left, Top, Width, Height);
            Width = 580;
            Height = 680;
            Left = SystemParameters.WorkArea.Left + 18;
            Top = SystemParameters.WorkArea.Top + 18;
            Topmost = true;
            _isCompactMode = true;
        }
        else
        {
            if (!_savedNormalRect.IsEmpty)
            {
                Left = _savedNormalRect.Left;
                Top = _savedNormalRect.Top;
                Width = _savedNormalRect.Width;
                Height = _savedNormalRect.Height;
            }
            else
            {
                Width = 1320;
                Height = 840;
            }
            _isCompactMode = false;
        }
        PushHostState();
    }

    private void PushHostState()
    {
        if (WebView.CoreWebView2 == null) return;
        var payload = JsonSerializer.Serialize(new
        {
            type = "hostState",
            isNative = true,
            topmost = Topmost,
            opacity = _currentOpacity,
            maximized = WindowState == WindowState.Maximized,
            compact = _isCompactMode,
            hotkey = _currentHotkeyMode
        });
        WebView.CoreWebView2.PostWebMessageAsJson(payload);
    }

    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (!root.TryGetProperty("action", out var actionProp)) return;
            var action = actionProp.GetString();

            switch (action)
            {
                case "drag":
                    if (WindowState == WindowState.Maximized)
                    {
                        WindowState = WindowState.Normal;
                    }
                    NativeMethods.ReleaseCapture();
                    NativeMethods.SendMessage(_hwnd, NativeMethods.WM_NCLBUTTONDOWN, (IntPtr)NativeMethods.HT_CAPTION, IntPtr.Zero);
                    break;

                case "minimize":
                    WindowState = WindowState.Minimized;
                    break;

                case "maximize":
                    WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
                    PushHostState();
                    break;

                case "close":
                    Close();
                    break;

                case "toggleTopmost":
                    Topmost = !Topmost;
                    PushHostState();
                    break;

                case "toggleCompact":
                    ToggleCompactMode();
                    break;

                case "setOpacity":
                    if (root.TryGetProperty("value", out var valProp))
                    {
                        ApplyWindowOpacity(valProp.GetDouble());
                    }
                    break;

                case "setHotkey":
                    if (root.TryGetProperty("mode", out var modeProp))
                    {
                        ApplyHotkeyMode(modeProp.GetString() ?? "both");
                        PushHostState();
                    }
                    break;

                case "setThemeBg":
                    if (root.TryGetProperty("color", out var colorProp))
                    {
                        var hex = colorProp.GetString() ?? "#141210";
                        try
                        {
                            var brush = (System.Windows.Media.SolidColorBrush)new System.Windows.Media.BrushConverter().ConvertFromString(hex)!;
                            Background = brush;
                            var c = brush.Color;
                            WebView.DefaultBackgroundColor = System.Drawing.Color.FromArgb(c.A, c.R, c.G, c.B);
                        }
                        catch { }
                    }
                    break;

                case "requestHostState":
                    PushHostState();
                    break;
            }
        }
        catch
        {
            // Ignore malformed messages
        }
    }
}
