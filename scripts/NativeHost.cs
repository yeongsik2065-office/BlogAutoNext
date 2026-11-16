using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
class NativeHost {
    static Task Pump(Stream source, Stream destination) {
        return Task.Run(() => { byte[] buffer = new byte[8192]; int n; while ((n = source.Read(buffer, 0, buffer.Length)) > 0) { destination.Write(buffer, 0, n); destination.Flush(); } });
    }
    static string Quote(string value) { return "\"" + value.Replace("\"", "\\\"") + "\""; }
    static int Main(string[] args) {
        try {
            string root = AppDomain.CurrentDomain.BaseDirectory;
            var info = new ProcessStartInfo(Path.Combine(root, "node.exe"));
            info.Arguments = Quote(Path.Combine(root, "engine", "native-host.js"));
            foreach (string arg in args) info.Arguments += " " + Quote(arg);
            info.WorkingDirectory = root; info.UseShellExecute = false; info.CreateNoWindow = true;
            info.RedirectStandardInput = true; info.RedirectStandardOutput = true; info.RedirectStandardError = true;
            using (var child = Process.Start(info)) {
                Task input = Pump(Console.OpenStandardInput(), child.StandardInput.BaseStream);
                input.ContinueWith(t => { try { child.StandardInput.Close(); } catch {} });
                Task output = Pump(child.StandardOutput.BaseStream, Console.OpenStandardOutput());
                Task errors = Pump(child.StandardError.BaseStream, Console.OpenStandardError());
                child.WaitForExit(); Task.WaitAll(output, errors); return child.ExitCode;
            }
        } catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
    }
}
