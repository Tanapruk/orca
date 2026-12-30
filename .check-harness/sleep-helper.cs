using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

class SleepHelper {
  static int Main(string[] args) {
    int seconds = args.Length >= 1 ? int.Parse(args[0]) : 120;
    string pidLog = args.Length >= 2 ? args[1] : null;
    int pid = Process.GetCurrentProcess().Id;
    long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    if (!string.IsNullOrEmpty(pidLog)) {
      var line = "{\"pid\":" + pid + ",\"startedAtMs\":" + nowMs + "}\n";
      File.AppendAllText(pidLog, line);
    }
    Thread.Sleep(seconds * 1000);
    return 0;
  }
}
