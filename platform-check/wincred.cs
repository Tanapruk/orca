using System;
using System.IO;
using System.Runtime.InteropServices;

class WinCred {
  const uint CRED_TYPE_GENERIC = 1;
  const uint CRED_PERSIST_LOCAL_MACHINE = 2;
  const int ERROR_NOT_FOUND = 1168;

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct CREDENTIAL {
    public uint Flags;
    public uint Type;
    public string TargetName;
    public string Comment;
    public long LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
  }

  [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredRead(string target, uint type, uint flags, out IntPtr credentialPtr);

  [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredWrite(ref CREDENTIAL credential, uint flags);

  [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredDelete(string target, uint type, uint flags);

  [DllImport("advapi32.dll", SetLastError = false)]
  static extern void CredFree(IntPtr buffer);

  static int Main(string[] args) {
    if (args.Length < 2) return 64;
    string cmd = args[0];
    string target = args[1];

    if (cmd == "check") {
      IntPtr ptr;
      if (CredRead(target, CRED_TYPE_GENERIC, 0, out ptr)) {
        CredFree(ptr);
        return 0;
      }
      return Marshal.GetLastWin32Error() == ERROR_NOT_FOUND ? 2 : 1;
    }

    if (cmd == "read") {
      IntPtr ptr;
      if (!CredRead(target, CRED_TYPE_GENERIC, 0, out ptr)) {
        return Marshal.GetLastWin32Error() == ERROR_NOT_FOUND ? 2 : 1;
      }
      try {
        CREDENTIAL cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
        byte[] bytes = new byte[cred.CredentialBlobSize];
        if (cred.CredentialBlobSize > 0 && cred.CredentialBlob != IntPtr.Zero) {
          Marshal.Copy(cred.CredentialBlob, bytes, 0, (int)cred.CredentialBlobSize);
        }
        using (Stream stdout = Console.OpenStandardOutput()) {
          stdout.Write(bytes, 0, bytes.Length);
        }
        return 0;
      } finally {
        CredFree(ptr);
      }
    }

    if (cmd == "write") {
      if (args.Length < 3) return 64;
      string user = args[2];
      byte[] bytes;
      using (MemoryStream ms = new MemoryStream()) {
        Console.OpenStandardInput().CopyTo(ms);
        bytes = ms.ToArray();
      }
      if (bytes.Length > 2560) return 65;
      IntPtr blob = bytes.Length > 0 ? Marshal.AllocHGlobal(bytes.Length) : IntPtr.Zero;
      try {
        if (bytes.Length > 0) Marshal.Copy(bytes, 0, blob, bytes.Length);
        CREDENTIAL cred = new CREDENTIAL();
        cred.Type = CRED_TYPE_GENERIC;
        cred.TargetName = target;
        cred.UserName = user;
        cred.Persist = CRED_PERSIST_LOCAL_MACHINE;
        cred.CredentialBlobSize = (uint)bytes.Length;
        cred.CredentialBlob = blob;
        if (!CredWrite(ref cred, 0)) return 1;
        return 0;
      } finally {
        if (blob != IntPtr.Zero) Marshal.FreeHGlobal(blob);
      }
    }

    if (cmd == "delete") {
      if (CredDelete(target, CRED_TYPE_GENERIC, 0)) return 0;
      return Marshal.GetLastWin32Error() == ERROR_NOT_FOUND ? 0 : 1;
    }

    return 64;
  }
}
