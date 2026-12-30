using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;

class CredWin {
  const uint CRED_TYPE_GENERIC = 1;
  const uint CRED_PERSIST_LOCAL_MACHINE = 2;

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CREDENTIAL {
    public uint Flags;
    public uint Type;
    public string TargetName;
    public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
  }

  [DllImport("Advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool CredReadW(string target, uint type, uint flags, out IntPtr credPtr);

  [DllImport("Advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool CredWriteW(ref CREDENTIAL userCredential, uint flags);

  [DllImport("Advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool CredDeleteW(string target, uint type, uint flags);

  [DllImport("Advapi32.dll", SetLastError = true)]
  static extern void CredFree(IntPtr buffer);

  static byte[] ReadBytes(string target, out int err) {
    IntPtr ptr;
    if (!CredReadW(target, CRED_TYPE_GENERIC, 0, out ptr)) {
      err = Marshal.GetLastWin32Error();
      return null;
    }
    err = 0;
    try {
      var cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
      var data = new byte[cred.CredentialBlobSize];
      if (cred.CredentialBlobSize > 0) {
        Marshal.Copy(cred.CredentialBlob, data, 0, (int)cred.CredentialBlobSize);
      }
      return data;
    } finally {
      CredFree(ptr);
    }
  }

  static int Main(string[] args) {
    if (args.Length < 2) return 2;
    var cmd = args[0];
    var target = args[1];

    if (cmd == "read") {
      int err;
      var data = ReadBytes(target, out err);
      if (data == null) return err == 1168 ? 44 : 1;
      using (var stdout = Console.OpenStandardOutput()) {
        stdout.Write(data, 0, data.Length);
      }
      return 0;
    }

    if (cmd == "hash") {
      int err;
      var data = ReadBytes(target, out err);
      if (data == null) {
        if (err == 1168) {
          Console.WriteLine("ABSENT");
          return 0;
        }
        return 1;
      }
      using (var sha = SHA256.Create()) {
        var digest = sha.ComputeHash(data);
        Console.WriteLine(BitConverter.ToString(digest).Replace("-", "").ToLowerInvariant());
      }
      return 0;
    }

    if (cmd == "write") {
      var user = args.Length >= 3 ? args[2] : target;
      byte[] data;
      using (var ms = new MemoryStream()) {
        Console.OpenStandardInput().CopyTo(ms);
        data = ms.ToArray();
      }
      var blob = Marshal.AllocHGlobal(data.Length);
      try {
        Marshal.Copy(data, 0, blob, data.Length);
        var cred = new CREDENTIAL {
          Type = CRED_TYPE_GENERIC,
          TargetName = target,
          UserName = user,
          CredentialBlobSize = (uint)data.Length,
          CredentialBlob = blob,
          Persist = CRED_PERSIST_LOCAL_MACHINE
        };
        if (!CredWriteW(ref cred, 0)) {
          Console.Error.WriteLine("CredWriteW failed: " + Marshal.GetLastWin32Error());
          return 1;
        }
        return 0;
      } finally {
        Marshal.FreeHGlobal(blob);
      }
    }

    if (cmd == "delete") {
      if (!CredDeleteW(target, CRED_TYPE_GENERIC, 0)) {
        int err = Marshal.GetLastWin32Error();
        if (err == 1168) return 0;
        Console.Error.WriteLine("CredDeleteW failed: " + err);
        return 1;
      }
      return 0;
    }

    return 2;
  }
}
