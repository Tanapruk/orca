using System;
using System.Diagnostics;
using System.IO;

class AgentStub {
  static int Main(string[] args) {
    foreach (string a in args) {
      if (a == "--version" || a == "-v") {
        Console.WriteLine("0.0.0-standin");
        return 0;
      }
    }
    string root = Environment.GetEnvironmentVariable("FIXTURE_ROOT");
    if (!string.IsNullOrEmpty(root)) {
      try {
        string name = Path.GetFileName(Process.GetCurrentProcess().MainModule.FileName);
        File.AppendAllText(Path.Combine(root, "other-agents.log"), name + Environment.NewLine);
      } catch {}
    }
    return 0;
  }
}
