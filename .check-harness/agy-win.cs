using System;
using System.Diagnostics;
using System.IO;
using System.Text;

class AgyLauncher {
  static string QuoteArg(string arg) {
    if (arg == null) return "\"\"";
    if (arg.Length > 0 && arg.IndexOfAny(new[] { ' ', '\t', '"', '\n', '\r' }) == -1) {
      return arg;
    }
    var sb = new StringBuilder();
    sb.Append('"');
    int backslashes = 0;
    foreach (char c in arg) {
      if (c == '\\') {
        backslashes++;
      } else if (c == '"') {
        sb.Append('\\', backslashes * 2 + 1);
        sb.Append('"');
        backslashes = 0;
      } else {
        if (backslashes > 0) {
          sb.Append('\\', backslashes);
          backslashes = 0;
        }
        sb.Append(c);
      }
    }
    if (backslashes > 0) sb.Append('\\', backslashes * 2);
    sb.Append('"');
    return sb.ToString();
  }

  static int Main(string[] args) {
    var me = Process.GetCurrentProcess();
    var exePath = me.MainModule.FileName;
    var dir = Path.GetDirectoryName(exePath);
    var nodePath = File.ReadAllText(Path.Combine(dir, "node-path.txt")).Trim();
    var scriptPath = Path.Combine(dir, "agy-impl.mjs");

    var argBuilder = new StringBuilder();
    argBuilder.Append(QuoteArg(scriptPath));
    foreach (var a in args) {
      argBuilder.Append(' ');
      argBuilder.Append(QuoteArg(a));
    }

    var psi = new ProcessStartInfo(nodePath, argBuilder.ToString());
    psi.UseShellExecute = false;
    psi.EnvironmentVariables["CHECK_AGY_EXE"] = exePath;
    psi.EnvironmentVariables["CHECK_AGY_PID"] = me.Id.ToString();

    using (var proc = Process.Start(psi)) {
      proc.WaitForExit();
      return proc.ExitCode;
    }
  }
}
