using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

class Setup {
    const string Version = "__VERSION__";
    const string ExtensionId = "__EXTENSION_ID__";
    const string Magic = "BLOGAUTONEXTZIP1";
    const int FooterSize = 56;
    const string HostKey = @"Software\Google\Chrome\NativeMessagingHosts\com.blogauto.next";

    [STAThread] static int Main(string[] args) {
        if (args.Length == 1 && args[0] == "--verify-payload") {
            try {
                string zip = CopyAndVerifyPayload();
                try {
                    using (ZipArchive archive = ZipFile.OpenRead(zip)) {
                        if (archive.GetEntry("extension/manifest.json") == null || archive.GetEntry("node.exe") == null) throw new Exception("필수 파일이 없습니다.");
                        foreach (ZipArchiveEntry entry in archive.Entries) using (Stream input = entry.Open()) input.CopyTo(Stream.Null);
                    }
                } finally { File.Delete(zip); }
                return 0;
            }
            catch (Exception error) { File.WriteAllText(Path.Combine(Path.GetTempPath(), "BlogAutoNext-payload-check.log"), error.ToString()); return 1; }
        }
        if (args.Length == 1 && args[0] == "--auto-update") {
            string autoDestination = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BlogAutoNext");
            try { Install(autoDestination, text => {}); return 0; }
            catch (Exception error) {
                try { string logRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "BlogAutoNext"); Directory.CreateDirectory(logRoot); File.AppendAllText(Path.Combine(logRoot, "auto-update.log"), DateTime.Now.ToString("s") + " " + error.Message + Environment.NewLine); } catch {}
                return 1;
            }
        }
        Application.EnableVisualStyles();
        string destination = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BlogAutoNext");
        Form progress = new Form { Text = "BlogAuto Next 설치", ClientSize = new Size(420, 125), StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false, ControlBox = false };
        Label status = new Label { Left = 20, Top = 22, Width = 380, Height = 48, Text = "설치 파일을 확인하는 중입니다...", Font = new Font("Malgun Gothic", 10) };
        ProgressBar bar = new ProgressBar { Left = 20, Top = 83, Width = 380, Height = 18, Style = ProgressBarStyle.Marquee };
        progress.Controls.Add(status); progress.Controls.Add(bar);
        try {
            progress.Show(); Application.DoEvents();
            Install(destination, text => { status.Text = text; Application.DoEvents(); });
            progress.Close();
            ShowInstructions(destination);
            return 0;
        } catch (Exception error) {
            progress.Close();
            MessageBox.Show("설치를 완료하지 못했습니다.\n\n" + error.Message, "BlogAuto Next", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static string Hex(byte[] value) { return BitConverter.ToString(value).Replace("-", "").ToLowerInvariant(); }
    static string Json(string value) { return value.Replace("\\", "\\\\").Replace("\"", "\\\""); }
    static string InstallerPath() { return Process.GetCurrentProcess().MainModule.FileName; }

    static void Footer(out long start, out long length, out byte[] digest) {
        using (FileStream stream = File.OpenRead(InstallerPath())) {
            if (stream.Length < FooterSize) throw new Exception("설치 파일이 완전하지 않습니다. EXE 파일을 다시 받아 주세요.");
            stream.Seek(-FooterSize, SeekOrigin.End);
            byte[] footer = new byte[FooterSize];
            if (stream.Read(footer, 0, footer.Length) != footer.Length || Encoding.ASCII.GetString(footer, 40, 16) != Magic) throw new Exception("설치 파일에 내부 파일이 없습니다. EXE 파일을 다시 받아 주세요.");
            length = BitConverter.ToInt64(footer, 0); start = stream.Length - FooterSize - length;
            if (length <= 0 || start <= 0) throw new Exception("설치 파일 길이가 올바르지 않습니다.");
            digest = new byte[32]; Buffer.BlockCopy(footer, 8, digest, 0, 32);
        }
    }

    static string CopyAndVerifyPayload() {
        long start, length; byte[] digest; Footer(out start, out length, out digest);
        string zip = Path.Combine(Path.GetTempPath(), "BlogAutoNext-" + Guid.NewGuid().ToString("N") + ".zip");
        try {
            using (FileStream source = File.OpenRead(InstallerPath()))
            using (FileStream target = File.Create(zip))
            using (SHA256 hash = SHA256.Create()) {
                source.Position = start; byte[] buffer = new byte[1024 * 1024]; long remaining = length;
                while (remaining > 0) {
                    int read = source.Read(buffer, 0, (int)Math.Min(buffer.Length, remaining));
                    if (read <= 0) throw new Exception("설치 파일이 중간에서 끊겼습니다.");
                    target.Write(buffer, 0, read); hash.TransformBlock(buffer, 0, read, null, 0); remaining -= read;
                }
                hash.TransformFinalBlock(new byte[0], 0, 0);
                if (Hex(hash.Hash) != Hex(digest)) throw new Exception("설치 파일 검사에 실패했습니다. EXE 파일을 다시 받아 주세요.");
            }
            return zip;
        } catch { if (File.Exists(zip)) File.Delete(zip); throw; }
    }

    static void Extract(string zip, string folder, Action<string> update) {
        string basePath = Path.GetFullPath(folder).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        using (ZipArchive archive = ZipFile.OpenRead(zip)) {
            int index = 0;
            foreach (ZipArchiveEntry entry in archive.Entries) {
                string name = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                if (Path.IsPathRooted(name)) throw new Exception("설치 파일 경로가 올바르지 않습니다.");
                string target = Path.GetFullPath(Path.Combine(folder, name));
                if (!target.StartsWith(basePath, StringComparison.OrdinalIgnoreCase)) throw new Exception("설치 파일 경로가 설치 위치 밖을 가리킵니다.");
                if (entry.FullName.EndsWith("/")) Directory.CreateDirectory(target);
                else {
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    using (Stream input = entry.Open()) using (FileStream output = File.Create(target)) input.CopyTo(output);
                }
                if (++index % 40 == 0) update("실행 도우미와 확장 파일을 준비하는 중입니다... " + index + "/" + archive.Entries.Count);
            }
        }
    }

    static void CopyFiles(string source, string destination, Action<string> update) {
        string[] files = Directory.GetFiles(source, "*", SearchOption.AllDirectories);
        for (int i = 0; i < files.Length; i++) {
            string relative = files[i].Substring(source.Length).TrimStart(Path.DirectorySeparatorChar);
            string target = Path.Combine(destination, relative);
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            // The native host is a stable stdio launcher. Chrome may hold the
            // existing executable open throughout an upgrade.
            if (relative.Equals("native-host.exe", StringComparison.OrdinalIgnoreCase) && File.Exists(target)) continue;
            if (!FilesEqual(files[i], target)) {
                try { File.Copy(files[i], target, true); }
                catch (IOException) { throw new Exception("설치 파일을 교체할 수 없습니다: " + relative + "\nChrome과 진행 중인 작업을 종료한 뒤 EXE를 다시 실행해 주세요."); }
            }
            if (i % 40 == 0) update("설치 폴더에 복사하는 중입니다... " + (i + 1) + "/" + files.Length);
        }
    }

    static bool FilesEqual(string first, string second) {
        if (!File.Exists(second) || new FileInfo(first).Length != new FileInfo(second).Length) return false;
        using (FileStream left = File.OpenRead(first)) using (FileStream right = File.OpenRead(second)) {
            byte[] a = new byte[128 * 1024], b = new byte[a.Length]; int count;
            while ((count = left.Read(a, 0, a.Length)) > 0) {
                if (right.Read(b, 0, count) != count) return false;
                for (int i = 0; i < count; i++) if (a[i] != b[i]) return false;
            }
            return true;
        }
    }

    static string LiveVersion() {
        try {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:46322/health");
            request.Proxy = null; request.Timeout = 1000; request.ReadWriteTimeout = 1000;
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
            using (StreamReader reader = new StreamReader(response.GetResponseStream())) {
                string body = reader.ReadToEnd();
                if (!body.Contains("\"app\":\"blogauto-next\"")) return "다른 프로그램";
                Match match = Regex.Match(body, "\"version\"\\s*:\\s*\"([^\"]+)\"");
                return match.Success ? match.Groups[1].Value : "알 수 없음";
            }
        } catch (WebException error) {
            if (error.Status == WebExceptionStatus.ConnectFailure || error.Status == WebExceptionStatus.Timeout) return null;
            return "알 수 없음";
        }
    }

    static bool Complete(string destination, string signature) {
        string[] required = { "node.exe", "native-host.exe", "engine/server.js", "extension/manifest.json", "vendor/blogauto/src/lib/generationPipeline.js", "licenses/Node-LICENSE.txt", "package.json" };
        if (!File.Exists(Path.Combine(destination, ".installed-payload")) || File.ReadAllText(Path.Combine(destination, ".installed-payload")).Trim() != signature) return false;
        foreach (string file in required) if (!File.Exists(Path.Combine(destination, file.Replace('/', Path.DirectorySeparatorChar)))) return false;
        return File.ReadAllText(Path.Combine(destination, "package.json")).Contains("\"version\": \"" + Version + "\"");
    }

    static void EnsureIdle() {
        try {
            var json = new JavaScriptSerializer { MaxJsonLength = Int32.MaxValue };
            string accessFile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "BlogAutoNext", "engine-access.json");
            var access = json.DeserializeObject(File.ReadAllText(accessFile)) as Dictionary<string, object>;
            if (access == null || !access.ContainsKey("token") || !(access["token"] is string)) throw new Exception();
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:46322/ui/rpc");
            request.Proxy = null; request.Timeout = 5000; request.ReadWriteTimeout = 5000;
            request.Method = "POST"; request.ContentType = "application/json";
            request.Headers[HttpRequestHeader.Authorization] = "Bearer " + (string)access["token"];
            byte[] body = Encoding.UTF8.GetBytes("{\"action\":\"snapshot\",\"args\":{}}");
            using (Stream output = request.GetRequestStream()) output.Write(body, 0, body.Length);
            Dictionary<string, object> result;
            using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
            using (StreamReader reader = new StreamReader(response.GetResponseStream())) {
                var envelope = json.DeserializeObject(reader.ReadToEnd()) as Dictionary<string, object>;
                result = envelope != null && envelope.ContainsKey("result") ? envelope["result"] as Dictionary<string, object> : null;
            }
            if (result == null || !result.ContainsKey("active") || !(result["active"] is bool)) throw new Exception();
            if ((bool)result["active"]) throw new InvalidOperationException("현재 글 작성 또는 목록 실행이 진행 중입니다. 작업을 마치거나 중지한 뒤 다시 설치해 주세요.");
        } catch (InvalidOperationException) { throw; }
        catch { throw new Exception("기존 도우미의 작업 상태를 확인할 수 없어 자동 종료하지 않았습니다. 확장프로그램 연결 상태를 확인한 뒤 다시 설치해 주세요."); }
    }

    static void StopIdleEngine(string destination, Action<string> update) {
        string live = LiveVersion();
        if (live == null) return;
        if (live == "다른 프로그램" || live == "알 수 없음") throw new Exception("포트 46322에서 실행 중인 프로그램을 확인할 수 없어 자동 종료하지 않았습니다.");
        update("진행 중인 글 작업을 확인하는 중입니다...");
        EnsureIdle();
        update("기존 실행 도우미를 종료하고 업데이트하는 중입니다...");
        StopInstalledProcess(Path.Combine(destination, "node.exe"));
        for (int i = 0; i < 20 && LiveVersion() != null; i++) Thread.Sleep(250);
        if (LiveVersion() != null) throw new Exception("기존 실행 도우미를 종료하지 못했습니다. 실행 위치와 연결 상태를 확인한 뒤 다시 설치해 주세요.");
    }

    static void RegisterHost(string destination) {
        string host = Path.Combine(destination, "native-host.exe");
        string manifest = Path.Combine(destination, "native-manifest.json");
        string body = "{\"name\":\"com.blogauto.next\",\"description\":\"BlogAuto Next local engine\",\"path\":\"" + Json(host) + "\",\"type\":\"stdio\",\"allowed_origins\":[\"chrome-extension://" + ExtensionId + "/\"]}";
        File.WriteAllText(manifest, body, new UTF8Encoding(false));
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(HostKey)) key.SetValue("", manifest, RegistryValueKind.String);
    }

    static void StartEngine(string destination, Action<string> update) {
        if (LiveVersion() == Version) return;
        update("PC 실행 도우미를 시작하는 중입니다...");
        string node = Path.Combine(destination, "node.exe");
        string server = Path.Combine(destination, "engine", "server.js");
        ProcessStartInfo info = new ProcessStartInfo(node, "\"" + server + "\"");
        info.WorkingDirectory = destination; info.UseShellExecute = false; info.CreateNoWindow = true; info.WindowStyle = ProcessWindowStyle.Hidden;
        Process.Start(info);
        for (int i = 0; i < 48; i++) { if (LiveVersion() == Version) return; Thread.Sleep(250); }
        throw new Exception("실행 도우미를 시작하지 못했습니다. 포트 46322가 다른 프로그램에 사용 중인지 확인해 주세요.");
    }

    static void Install(string destination, Action<string> update) {
        long start, length; byte[] digest; Footer(out start, out length, out digest);
        string signature = Version + ":" + Hex(digest);
        bool complete = Complete(destination, signature);
        string live = LiveVersion();
        if (!complete || (live != null && live != Version)) {
            update("내장 파일을 검사하는 중입니다...");
            string zip = CopyAndVerifyPayload();
            string stage = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ban-" + Guid.NewGuid().ToString("N").Substring(0, 8));
            try {
                Directory.CreateDirectory(stage); Extract(zip, stage, update);
                StopIdleEngine(destination, update);
                Directory.CreateDirectory(destination); CopyFiles(stage, destination, update);
                RegisterHost(destination);
                File.WriteAllText(Path.Combine(destination, ".installed-payload"), signature, new UTF8Encoding(false));
            } finally { if (File.Exists(zip)) File.Delete(zip); if (Directory.Exists(stage)) Directory.Delete(stage, true); }
        } else RegisterHost(destination);
        StartEngine(destination, update);
    }

    static string FindChrome() {
        string[] candidates = {
            Convert.ToString(Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe", "", "")),
            Convert.ToString(Registry.GetValue(@"HKEY_LOCAL_MACHINE\Software\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe", "", "")),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "Google", "Chrome", "Application", "chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Google", "Chrome", "Application", "chrome.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Google", "Chrome", "Application", "chrome.exe")
        };
        foreach (string chrome in candidates) {
            if (!String.IsNullOrWhiteSpace(chrome) && File.Exists(chrome)) return chrome;
        }
        return null;
    }

    static void OpenExtensionsPage() {
        string chrome = FindChrome();
        if (chrome == null) { MessageBox.Show("Chrome을 먼저 설치해 주세요. 설치 후 이 버튼을 다시 누르면 됩니다.", "Chrome 설치 필요", MessageBoxButtons.OK, MessageBoxIcon.Information); return; }
        try { Clipboard.SetText("chrome://extensions"); Process.Start(new ProcessStartInfo(chrome, "chrome://extensions/") { UseShellExecute = false }); }
        catch (Exception error) { MessageBox.Show(error.Message, "확장프로그램 관리 페이지 열기 실패"); }
    }

    static void StopInstalledProcess(string path) {
        string expected = Path.GetFullPath(path);
        foreach (Process process in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(path))) using (process) {
            string actual;
            try { actual = Path.GetFullPath(process.MainModule.FileName); } catch { continue; }
            if (!String.Equals(actual, expected, StringComparison.OrdinalIgnoreCase)) continue;
            try { process.Kill(); if (!process.WaitForExit(5000)) throw new Exception("실행 중인 도우미를 종료하지 못했습니다: " + path); }
            catch (InvalidOperationException) { /* The process already exited. */ }
        }
    }

    static void DeleteTree(string folder) {
        foreach (string file in Directory.GetFiles(folder)) File.Delete(file);
        foreach (string child in Directory.GetDirectories(folder)) {
            if ((File.GetAttributes(child) & FileAttributes.ReparsePoint) != 0) Directory.Delete(child);
            else DeleteTree(child);
        }
        Directory.Delete(folder);
    }

    static string Uninstall(string destination) {
        try {
            string expected = Path.GetFullPath(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BlogAutoNext"));
            if (!String.Equals(Path.GetFullPath(destination), expected, StringComparison.OrdinalIgnoreCase)) throw new Exception("설치 폴더 경로가 올바르지 않습니다.");
            if (Directory.Exists(destination) && (File.GetAttributes(destination) & FileAttributes.ReparsePoint) != 0) throw new Exception("설치 폴더가 다른 위치로 연결되어 있어 자동 삭제하지 않았습니다.");
            bool registered;
            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(HostKey)) registered = key != null;
            if (registered) Registry.CurrentUser.DeleteSubKeyTree(HostKey);
            StopInstalledProcess(Path.Combine(destination, "node.exe"));
            StopInstalledProcess(Path.Combine(destination, "native-host.exe"));
            if (Directory.Exists(destination)) DeleteTree(destination);
            return null;
        } catch (Exception error) { return error.Message; }
    }

    static void ShowRemovalInstructions(string destination, string issue) {
        Form dialog = new Form { Text = "BlogAuto Next · 제거 안내", ClientSize = new Size(620, 320), StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false };
        Label heading = new Label { Left = 22, Top = 20, Width = 570, Height = 34, Text = issue == null ? "PC 설치 파일과 실행 도우미를 제거했습니다" : "일부 설치 파일을 제거하지 못했습니다", Font = new Font("Malgun Gothic", 12, FontStyle.Bold) };
        string message = issue == null
            ? "Chrome에 등록된 확장은 직접 삭제해 주세요.\r\n1. 아래 버튼을 눌러 확장프로그램 관리 페이지를 엽니다.\r\n2. 'BlogAuto Next'를 찾아 '삭제'를 누릅니다.\r\n3. 블로그 전용 Chrome 프로필마다 1~2번을 반복합니다.\r\n\r\n빈 탭이 열리면 Ctrl+L → Ctrl+V → Enter를 누르세요.\r\n원고·이미지·설정은 %APPDATA%\\BlogAutoNext에 보존됩니다.\r\n배포받은 EXE 파일은 필요 없으면 직접 삭제하세요."
            : "제거 중 오류: " + issue + "\r\n\r\nChrome을 닫은 뒤 남은 설치 폴더를 직접 삭제해 주세요:\r\n" + destination + "\r\n\r\nChrome에 등록된 확장도 각 프로필의 관리 페이지에서 삭제해 주세요.\r\n원고·이미지·설정은 %APPDATA%\\BlogAutoNext에 보존됩니다.";
        TextBox guide = new TextBox { Left = 22, Top = 63, Width = 570, Height = 175, Multiline = true, ReadOnly = true, BorderStyle = BorderStyle.None, Font = new Font("Malgun Gothic", 10), Text = message };
        Button extensions = new Button { Left = 22, Top = 257, Width = 315, Height = 34, Text = "확장 관리 페이지 열기 · 주소 복사" };
        extensions.Click += (sender, eventArgs) => OpenExtensionsPage();
        Button done = new Button { Left = 446, Top = 257, Width = 146, Height = 34, Text = "안내 닫기" };
        done.Click += (sender, eventArgs) => dialog.Close();
        dialog.Controls.Add(heading); dialog.Controls.Add(guide); dialog.Controls.Add(extensions); dialog.Controls.Add(done);
        dialog.Shown += (sender, eventArgs) => done.Focus();
        dialog.AcceptButton = done; dialog.ShowDialog();
    }

    static void ShowInstructions(string destination) {
        string folder = Path.Combine(destination, "extension");
        Form dialog = new Form { Text = "BlogAuto Next " + Version + " · 확장 등록 안내", ClientSize = new Size(620, 490), StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false };
        Label heading = new Label { Left = 22, Top = 19, Width = 570, Height = 35, Text = "실행 도우미 준비 완료 · Chrome 확장을 등록해 주세요", Font = new Font("Malgun Gothic", 12, FontStyle.Bold) };
        LinkLabel chromeLink = new LinkLabel { Left = 22, Top = 59, Width = 570, Height = 24, Text = "1. Chrome이 없다면 설치하기 · Google 공식 사이트", Font = new Font("Malgun Gothic", 10) };
        chromeLink.LinkClicked += (sender, eventArgs) => { try { Process.Start(new ProcessStartInfo("https://www.google.com/chrome/") { UseShellExecute = true }); } catch (Exception error) { MessageBox.Show(error.Message, "Chrome 설치 페이지 열기 실패"); } };
        Button extensions = new Button { Left = 22, Top = 90, Width = 315, Height = 33, Text = "2. 확장 관리 페이지 열기 · 주소 복사" };
        extensions.Click += (sender, eventArgs) => OpenExtensionsPage();
        TextBox guide = new TextBox { Left = 22, Top = 137, Width = 570, Height = 198, Multiline = true, ReadOnly = true, BorderStyle = BorderStyle.None, Font = new Font("Malgun Gothic", 10), Text = "빈 탭이 열리면 Ctrl+L → Ctrl+V → Enter를 눌러 복사된 주소로 이동하세요.\r\n3. 관리 페이지 오른쪽 위 '개발자 모드'를 켭니다.\r\n4. '압축해제된 확장 프로그램을 로드합니다'를 누릅니다.\r\n5. 아래 extension 폴더 자체를 선택합니다.\r\n6. Chrome 툴바의 'BlogAuto Next' 아이콘을 누릅니다.\r\n7. 사이드패널에서 블로그를 등록·연결하고 로그인 확인을 누릅니다.\r\n\r\n등록과 연결을 마친 뒤 이 창을 닫아 주세요. 안내를 다시 보려면 EXE를 실행하세요." };
        TextBox location = new TextBox { Left = 22, Top = 351, Width = 570, Height = 26, ReadOnly = true, Text = folder };
        Button copy = new Button { Left = 22, Top = 394, Width = 115, Height = 33, Text = "경로 복사" };
        copy.Click += (sender, eventArgs) => { try { Clipboard.SetText(folder); } catch (Exception error) { MessageBox.Show(error.Message, "경로 복사 실패"); } };
        Button open = new Button { Left = 149, Top = 394, Width = 115, Height = 33, Text = "폴더 열기" };
        open.Click += (sender, eventArgs) => Process.Start(new ProcessStartInfo(folder) { UseShellExecute = true });
        Button done = new Button { Left = 354, Top = 394, Width = 238, Height = 33, Text = "등록·연결 완료 후 닫기" };
        done.Click += (sender, eventArgs) => dialog.Close();
        Label keepData = new Label { Left = 22, Top = 448, Width = 385, Height = 25, Text = "설치를 제거해도 원고·이미지·설정은 보존됩니다.", Font = new Font("Malgun Gothic", 9) };
        Button remove = new Button { Left = 477, Top = 439, Width = 115, Height = 34, Text = "설치 제거" };
        remove.Click += (sender, eventArgs) => { remove.Enabled = false; guide.Text = "설치 파일과 실행 도우미를 제거하는 중입니다..."; Application.DoEvents(); string issue = Uninstall(destination); dialog.Hide(); ShowRemovalInstructions(destination, issue); dialog.Close(); };
        dialog.Controls.Add(heading); dialog.Controls.Add(chromeLink); dialog.Controls.Add(extensions); dialog.Controls.Add(guide); dialog.Controls.Add(location); dialog.Controls.Add(copy); dialog.Controls.Add(open); dialog.Controls.Add(done); dialog.Controls.Add(keepData); dialog.Controls.Add(remove);
        dialog.Shown += (sender, eventArgs) => { guide.SelectionLength = 0; done.Focus(); };
        dialog.AcceptButton = done; dialog.ShowDialog();
    }
}
