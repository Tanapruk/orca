using System;
using System.IO;
using System.Diagnostics;
using System.Linq;

class StandinAgy {
  static int Main(string[] args) {
    var me = Process.GetCurrentProcess();
    var exePath = me.MainModule.FileName;
    var dir = Path.GetDirectoryName(exePath);
    var nodePath = File.ReadAllText(Path.Combine(dir, "node-path.txt")).Trim();
    var scriptPath = File.ReadAllText(Path.Combine(dir, "script-path.txt")).Trim();
    var joined = "\"" + scriptPath + "\" " + String.Join(" ", args.Select(a => "\"" + a.Replace("\"", "\\\"") + "\""));
    var start = new ProcessStartInfo(nodePath, joined);
    start.UseShellExecute = false;
    start.EnvironmentVariables["QA_AGY_EXE"] = exePath;
    start.EnvironmentVariables["QA_AGY_PID"] = me.Id.ToString();
    using (var p = Process.Start(start)) {
      p.WaitForExit();
      return p.ExitCode;
    }
  }
}
