# Launch only disposable jobs created by preview.cjs on a non-input desktop.
param([Parameter(Mandatory)][string]$Directory,
      [Parameter(Mandatory)][string]$Profile,
      [Parameter(Mandatory)][ValidateSet('inspect','mix','vocal','backing',
        'trial','lift-mix','lift-vocal','lift-backing','trial-mix','trial-vocal','trial-backing','direct','trial-direct','delta','predicted','without-room','without-echo')][string]$Part)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath $Directory).Path
$cfg=(Resolve-Path -LiteralPath $Profile).Path
if ($cfg -notmatch '\\(aa-)?reaper-test\\reaper\.ini$') {throw 'Use a dedicated test profile.'}
$exe=(Resolve-Path -LiteralPath "$env:ProgramFiles\REAPER (x64)\reaper.exe").Path
if ($Part -eq 'delta' -and (Get-Content -LiteralPath "$root\trial-host.txt" -Raw) -cne '7.76/x64 OK') {
    throw 'Missing trial verification.'
}
if ($Part -in 'inspect','trial','delta') {
    $mode='-new'
    $file=Get-Item -LiteralPath "$root\$Part.lua"
} else {
    $receipt=if ($Part -eq 'predicted') {'delta-host.txt'} elseif ($Part -like 'trial-*' -or $Part -like 'lift-*') {'trial-host.txt'} else {'host.txt'}
    if ((Get-Content -LiteralPath "$root\$receipt" -Raw) -cne '7.76/x64 OK') {throw 'Missing host verification.'}
    $mode='-renderproject'
    $file=Get-Item -LiteralPath "$root\$Part.rpp"
}
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class AAOffscreen {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
 struct Startup {
  public int cb;
  public string reserved, desktop, title;
  public int x,y,width,height,cols,rows,fill,flags;
  public short show, size;
  public IntPtr extra,input,output,error;
 }
 [StructLayout(LayoutKind.Sequential)]
 struct Info { public IntPtr process,thread; public uint pid,tid; }
 [DllImport("user32.dll", CharSet=CharSet.Unicode,SetLastError=true)]
 static extern IntPtr CreateDesktop(string name,IntPtr device,IntPtr settings,uint flags,uint access,IntPtr security);
 [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr handle);
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
 static extern bool CreateProcess(string app,StringBuilder cmd,IntPtr proc,IntPtr thread,bool inherit,uint flags,IntPtr env,string dir,ref Startup startup,out Info info);
 [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle,uint ms);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
 [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle,out uint code);
 [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr handle,uint code);
 [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr desktop,EnumProc callback,IntPtr value);
 delegate bool EnumProc(IntPtr hwnd,IntPtr value);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 public static void Run(string app,string cmd,string dir) {
  Startup s=new Startup();
  s.cb=Marshal.SizeOf(s);
  s.desktop="AA_"+Guid.NewGuid().ToString("N");
  IntPtr d=CreateDesktop(s.desktop,IntPtr.Zero,IntPtr.Zero,0,0x00C3,IntPtr.Zero);
  if(d==IntPtr.Zero) throw new Win32Exception();
  try {
   Info p;
   if(!CreateProcess(app,new StringBuilder(cmd),IntPtr.Zero,IntPtr.Zero,false,0,IntPtr.Zero,dir,ref s,out p)) throw new Win32Exception();
   try {
    bool observed=false;
    DateTime end=DateTime.UtcNow.AddSeconds(110);
    while(WaitForSingleObject(p.process,100)!=0) {
     if(DateTime.UtcNow>end) {
      TerminateProcess(p.process,124);
      WaitForSingleObject(p.process,3000);
      throw new TimeoutException("AA test instance timed out. Check the local profile for prompts.");
     }
     if(!observed) EnumDesktopWindows(d,delegate(IntPtr h,IntPtr v) {
      uint id; GetWindowThreadProcessId(h,out id);
      if(id==p.pid) observed=true;
      return !observed;
     },IntPtr.Zero);
    }
    uint result;
    if(!GetExitCodeProcess(p.process,out result)||result!=0) throw new Exception("REAPER job failed");
    Console.WriteLine(observed?"Private desktop verified":"Exited without an observed window");
   } finally { CloseHandle(p.thread); CloseHandle(p.process); }
  } finally { CloseDesktop(d); }
 }
}
'@
$guard=[Threading.Mutex]::new($false,'Local\AA_Scratch_REAPER')
try {
    if(!$guard.WaitOne(0)){throw 'Another AA REAPER job is running.'}
    try {
        $line='"{0}" -newinst -cfgfile "{1}" {2} "{3}"' -f $exe,$cfg,$mode,$file.FullName
        [AAOffscreen]::Run($exe,$line,$root)
    } finally { $guard.ReleaseMutex() }
} finally { $guard.Dispose() }
