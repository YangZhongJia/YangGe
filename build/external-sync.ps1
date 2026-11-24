param(
  [Parameter(Mandatory=$true)][ValidateSet('wechat','dingtalk')][string]$Platform,
  [Parameter(Mandatory=$true)][string]$NicknameB64,
  [Parameter(Mandatory=$true)][string]$MessageB64,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SyncWin {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public int type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  public static IntPtr FindLargestWindow(int pid) {
    IntPtr best = IntPtr.Zero;
    long bestArea = 0;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != (uint)pid || !IsWindowVisible(h)) return true;
      RECT r; if (!GetWindowRect(h, out r)) return true;
      long area = (long)(r.Right - r.Left) * (long)(r.Bottom - r.Top);
      if (area > bestArea) { bestArea = area; best = h; }
      return true;
    }, IntPtr.Zero);
    return best;
  }
  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero);
    mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero);
  }
  public static void SendUnicode(string text) {
    foreach (char c in text) {
      INPUT down = new INPUT(); down.type = 1; down.U.ki.wScan = (ushort)c; down.U.ki.dwFlags = 4;
      INPUT up = new INPUT(); up.type = 1; up.U.ki.wScan = (ushort)c; up.U.ki.dwFlags = 6;
      SendInput(2, new INPUT[] { down, up }, Marshal.SizeOf(typeof(INPUT)));
      System.Threading.Thread.Sleep(35);
    }
  }
}
"@
[SyncWin]::SetProcessDPIAware() | Out-Null
$nickname = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($NicknameB64))
$message = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($MessageB64))
$nameParts = @($nickname -split '[\s·•|/\\]+' | Where-Object { $_.Trim().Length -gt 0 })
$searchName = if ($nameParts.Count -gt 1 -and $nameParts[0].Length -ge 2) { $nameParts[0].Trim() } else { $nickname }
$verifyName = if ($searchName.Length -ge 2) { $searchName } else { $nickname }
$processName = if ($Platform -eq 'wechat') { 'Weixin' } else { 'DingTalk' }
$process = Get-Process $processName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $process) { throw "未找到 $Platform 桌面窗口" }
$hwnd = [SyncWin]::FindLargestWindow($process.Id)
if ($hwnd -eq [IntPtr]::Zero) { $hwnd = $process.MainWindowHandle }
[SyncWin]::ShowWindow($hwnd, 9) | Out-Null
Start-Sleep -Milliseconds 300
$wsh = New-Object -ComObject WScript.Shell
$wsh.AppActivate($process.Id) | Out-Null
Start-Sleep -Milliseconds 450
$rect = New-Object SyncWin+RECT
[SyncWin]::GetWindowRect($hwnd, [ref]$rect) | Out-Null
$w = $rect.Right - $rect.Left
$h = $rect.Bottom - $rect.Top
if ([SyncWin]::GetForegroundWindow() -ne $hwnd) { [SyncWin]::SetForegroundWindow($hwnd) | Out-Null; Start-Sleep -Milliseconds 500 }
if ([SyncWin]::GetForegroundWindow() -ne $hwnd) { [SyncWin]::SetForegroundWindow($hwnd) | Out-Null; Start-Sleep -Milliseconds 500 }
if ([SyncWin]::GetForegroundWindow() -ne $hwnd) {
  # 有些 Windows 会话会拒绝 SetForegroundWindow；点一下标题栏强制激活。
  [SyncWin]::Click($rect.Left + [int]($w / 2), $rect.Top + 18)
  Start-Sleep -Milliseconds 600
}
if ([SyncWin]::GetForegroundWindow() -ne $hwnd) { throw '外部聊天窗口未能切到前台' }
$tempRoot = Join-Path $env:LOCALAPPDATA 'Temp'
New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null

function Await-Op($op, $type) {
  $m = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1
  } | Select-Object -First 1
  $task = $m.MakeGenericMethod($type).Invoke($null, @($op))
  try { $task.Wait(8000) | Out-Null } catch { throw $_.Exception.InnerException }
  $task.Result
}

function Get-OcrResult($path) {
  $StorageFile = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
  $BitmapDecoder = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
  $SoftwareBitmap = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
  $OcrResult = [Windows.Media.Ocr.OcrResult,Windows.Media.Ocr,ContentType=WindowsRuntime]
  $Language = [Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
  $OcrEngine = [Windows.Media.Ocr.OcrEngine,Windows.Media.Ocr,ContentType=WindowsRuntime]
  $IRandomAccessStream = [Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
  $file = Await-Op ($StorageFile::GetFileFromPathAsync($path)) $StorageFile
  $stream = Await-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) $IRandomAccessStream
  $decoder = Await-Op ($BitmapDecoder::CreateAsync($stream)) $BitmapDecoder
  $software = Await-Op ($decoder.GetSoftwareBitmapAsync()) $SoftwareBitmap
  $engine = $OcrEngine::TryCreateFromLanguage($Language::new('zh-CN'))
  if (-not $engine) { return $null }
  return Await-Op ($engine.RecognizeAsync($software)) $OcrResult
}

function Capture-HeaderText {
  $bitmap = New-Object System.Drawing.Bitmap $w, $h
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $dc = $graphics.GetHdc()
  [SyncWin]::PrintWindow($hwnd, $dc, 2) | Out-Null
  $graphics.ReleaseHdc($dc); $graphics.Dispose()
  $tmp = Join-Path $tempRoot ("yangge-sync-" + [Guid]::NewGuid().ToString('N') + '.png')
  $bitmap.Save($tmp, [System.Drawing.Imaging.ImageFormat]::Png); $bitmap.Dispose()
  try {
    $ocr = Get-OcrResult $tmp
    if (-not $ocr) { return '' }
    $xThreshold = if ($Platform -eq 'wechat') { $w * 0.28 } else { $w * 0.14 }
    $yThreshold = $h * 0.12
    $parts = New-Object System.Collections.Generic.List[string]
    foreach ($line in $ocr.Lines) {
      foreach ($word in $line.Words) {
        $r = $word.BoundingRect
        if ($r.X -gt $xThreshold -and $r.Y -lt $yThreshold) {
          $parts.Add([string]$word.Text)
        }
      }
    }
    return ($parts -join '')
  } finally {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
  }
}

function Open-TargetChat {
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $editCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
  if ($Platform -eq 'wechat') {
    $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)
    $search = $null
    foreach ($e in $edits) {
      if ($e.Current.ClassName -eq 'mmui::XValidatorTextEdit') { $search = $e; break }
    }
    if (-not $search) { throw '找不到微信搜索框' }
    $search.SetFocus()
    Start-Sleep -Milliseconds 150
    $vp = $null
    if (-not $search.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
      throw '微信搜索框不支持文本写入'
    }
    $vp.SetValue($searchName)
    Start-Sleep -Milliseconds 350
    if ([string]$vp.Current.Value -ne $searchName) {
      $r = $search.Current.BoundingRectangle
      [SyncWin]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
      Start-Sleep -Milliseconds 300
      $search.SetFocus()
      $vp.SetValue($searchName)
      Start-Sleep -Milliseconds 300
    }
    if ([string]$vp.Current.Value -ne $searchName) { throw '微信搜索词没有写入搜索框' }
    Start-Sleep -Milliseconds 900
    $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $target = $null
    $fullNeedle = (($nickname -replace '\s', '') -replace '[^\p{L}\p{N}]', '').ToLowerInvariant()
    $searchNeedle = (($searchName -replace '\s', '') -replace '[^\p{L}\p{N}]', '').ToLowerInvariant()
    foreach ($pass in @('full', 'short')) {
      foreach ($e in $all) {
        if ($e.Current.ControlType -ne [System.Windows.Automation.ControlType]::ListItem) { continue }
        if ($e.Current.ClassName -ne 'mmui::SearchContentCellView') { continue }
        $itemNeedle = (($e.Current.Name -replace '\s', '') -replace '[^\p{L}\p{N}]', '').ToLowerInvariant()
        if ($pass -eq 'full' -and $fullNeedle.Length -gt 0 -and $itemNeedle.Contains($fullNeedle)) { $target = $e; break }
        if ($pass -eq 'short' -and $searchNeedle.Length -gt 0 -and $itemNeedle.Contains($searchNeedle)) { $target = $e; break }
      }
      if ($target) { break }
    }
    if (-not $target) { throw "微信搜索未找到「$searchName」，已取消发送" }
    $r = $target.Current.BoundingRectangle
    [SyncWin]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
    Start-Sleep -Milliseconds 1200
    return
  }

  $search = $null
  $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)
  $searchBar = $null
  foreach ($e in $edits) {
    if ($e.Current.AutomationId -like '*search_bar.search_edit*') {
      $searchBar = $e
      if ($e.Current.IsEnabled) { $search = $e; break }
    }
  }
  # 顶栏搜索框在部分版本里只在点击后启用；先点搜索框，再退回快捷键。
  if (-not $search -and $searchBar) {
    $r = $searchBar.Current.BoundingRectangle
    [SyncWin]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
    Start-Sleep -Milliseconds 500
    $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)
    foreach ($e in $edits) {
      if ($e.Current.IsEnabled -and $e.Current.AutomationId -like '*search_bar.search_edit*') { $search = $e; break }
    }
  }
  if (-not $search) {
    [System.Windows.Forms.SendKeys]::SendWait('^+f')
    Start-Sleep -Milliseconds 800
    $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)
    foreach ($e in $edits) {
      if ($e.Current.IsEnabled -and $e.Current.AutomationId -like '*search_bar.search_edit*') { $search = $e; break }
    }
  }
  if (-not $search) { throw '找不到钉钉搜索框' }
  $search.SetFocus()
  Start-Sleep -Milliseconds 150
  $vp = $null
  if (-not $search.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) {
    throw '钉钉搜索框不支持文本写入'
  }
  $vp.SetValue($searchName)
  Start-Sleep -Milliseconds 350
  if ([string]$vp.Current.Value -ne $searchName) {
    $r = $search.Current.BoundingRectangle
    [SyncWin]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
    Start-Sleep -Milliseconds 300
    $search.SetFocus()
    $vp.SetValue($searchName)
    Start-Sleep -Milliseconds 300
  }
  if ([string]$vp.Current.Value -ne $searchName) { throw '钉钉搜索词没有写入搜索框' }
  Start-Sleep -Milliseconds 1000
  [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
  Start-Sleep -Milliseconds 1200
}

function Send-Message {
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
  $items = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
  $input = $null
  foreach ($e in $items) {
    if (-not $e.Current.IsEnabled) { continue }
    if ($Platform -eq 'wechat' -and $e.Current.AutomationId -like '*chat_input_field*') { $input = $e; break }
    if ($Platform -eq 'dingtalk' -and $e.Current.AutomationId -like '*textEditWidget.textEdit*') { $input = $e; break }
  }
  if (-not $input) { throw '找不到外部聊天消息输入框' }

  $valuePattern = $null
  $wroteDirectly = $false
  if ($input.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$valuePattern)) {
    try {
      $valuePattern.SetValue($message)
      Start-Sleep -Milliseconds 350
      $current = [string]$valuePattern.Current.Value
      if ($current -eq $message) { $wroteDirectly = $true }
    } catch {
      $wroteDirectly = $false
    }
  }

  if (-not $wroteDirectly) {
    # 老版本没有 ValuePattern 时保留剪贴板兜底；但主路径不再依赖键盘聚焦。
    try {
      $input.SetFocus()
      Start-Sleep -Milliseconds 250
      Set-Clipboard -Value $message
      [System.Windows.Forms.SendKeys]::SendWait('^v')
      Start-Sleep -Milliseconds 350
    } catch {
      throw '无法把消息写入外部聊天输入框'
    }
  }

  # 优先调用同一个输入框旁的「发送」按钮，避免回车键设置差异。
  $buttonCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
  $buttons = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttonCond)
  $send = $null
  foreach ($e in $buttons) {
    # 微信叫「发送」，钉钉叫「发送(S)」；避开「发送表情/发送文件」等工具按钮。
    $sendName = [string]$e.Current.Name
    if ($e.Current.IsEnabled -and ($sendName -eq '发送' -or $sendName -like '发送(*' -or $e.Current.AutomationId -like '*sendButton')) {
      $send = $e
      break
    }
  }
  $sent = $false
  if ($send) {
    # 微信的自绘按钮不响应 UIA Invoke，但响应真实鼠标点击；点击按钮中心最稳。
    try {
      $r = $send.Current.BoundingRectangle
      [SyncWin]::Click([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
      $sent = $true
      Start-Sleep -Milliseconds 450
    } catch {
      $sent = $false
    }
    if (-not $sent) {
      $invoke = $null
      if ($send.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
        try {
          $invoke.Invoke()
          $sent = true
        } catch {
          $sent = $false
        }
      }
    }
  }
  if (-not $sent) {
    $input.SetFocus()
    Start-Sleep -Milliseconds 150
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
  }
  Start-Sleep -Milliseconds 500

  # 发送后输入框应清空；仍保留原文说明发送没有落地，不能假报成功。
  $after = ''
  if ($valuePattern) {
    try { $after = [string]$valuePattern.Current.Value } catch { $after = '' }
  }
  if ($after -eq $message) {
    $input.SetFocus()
    Start-Sleep -Milliseconds 150
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
    Start-Sleep -Milliseconds 500
    if ($valuePattern) {
      try { $after = [string]$valuePattern.Current.Value } catch { $after = '' }
    }
  }
  if ($after -eq $message) { throw '消息已写入输入框，但发送按钮/回车没有清空输入框，请检查外部聊天窗口' }
}


Open-TargetChat
Start-Sleep -Milliseconds 700

# 微信的聊天标题不在 UIA 树里；用“当前选中的会话项”校验，避免把消息发到上一个聊天。
# 钉钉直接读 title_label，老版本才退回 OCR。
$verified = $false
$needle = ($verifyName -replace '\s', '').ToLowerInvariant()
if ($Platform -eq 'wechat') {
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($e in $all) {
    if ($e.Current.ClassName -ne 'mmui::ChatSessionCell') { continue }
    $selection = $null
    if (-not $e.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selection)) { continue }
    if (-not $selection.Current.IsSelected) { continue }
    $selectedNeedle = (($e.Current.Name -replace '\s', '') -replace '[^\p{L}\p{N}]', '').ToLowerInvariant()
    if ($needle.Length -gt 0 -and $selectedNeedle.Contains($needle)) { $verified = $true }
    break
  }
} else {
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $textCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Text)
  foreach ($e in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $textCond)) {
    if ($e.Current.AutomationId -eq 'title_label') {
      $titleNeedle = (($e.Current.Name -replace '\s', '') -replace '[^\p{L}\p{N}]', '').ToLowerInvariant()
      if ($needle.Length -gt 0 -and $titleNeedle.Contains($needle)) { $verified = $true }
    } elseif ($e.Current.AutomationId -eq 'subtitle_label' -and $needle.Length -gt 0) {
      $subNeedle = (($e.Current.Name -replace '\s', '') -replace '[^\p{L}\p{N}]', '').ToLowerInvariant()
      if ($subNeedle.Contains($needle)) { $verified = $true }
    }
  }
  if (-not $verified) {
    $rect = New-Object SyncWin+RECT
    [SyncWin]::GetWindowRect($hwnd, [ref]$rect) | Out-Null
    $w = $rect.Right - $rect.Left
    $h = $rect.Bottom - $rect.Top
    $header = Capture-HeaderText
    $normalized = (($header -replace '\s', '') -replace '[^\p{L}\p{N}]', '').ToLowerInvariant()
    $verified = $needle.Length -gt 0 -and $normalized.Contains($needle)
  }
}
if (-not $verified) { throw "未能确认聊天标题包含「$verifyName」，已取消发送" }

if ($DryRun) {
  [pscustomobject]@{ ok = $true; verified = $nickname; dryRun = $true } | ConvertTo-Json -Compress
  exit 0
}
Send-Message
[pscustomobject]@{ ok = $true; verified = $nickname; dryRun = $false } | ConvertTo-Json -Compress
