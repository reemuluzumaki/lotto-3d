' Lotto 3D one-click launcher (Windows).
' - If Lotto 3D is already running, it just opens the browser (never starts a second server).
' - Otherwise: finds node.exe (portable %LOCALAPPDATA%\Programs\nodejs first, even if PATH is not refreshed),
'   installs dependencies on first run, builds dist\ if missing, starts the production server hidden,
'   waits for the port, then opens http://localhost:5174/.
' Logs: data\server.log, data\build.log, data\install.log
Option Explicit
Const PORT = 5174
Dim sh, fso, env, appDir, url, node, nodeDir, q, rc, i, npmCli
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
Set env = sh.Environment("PROCESS")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
url = "http://localhost:" & PORT & "/"
q = Chr(34)

If IsRunning() Then
  sh.Run url
  WScript.Quit 0
End If

node = FindNode()
If node = "" Then
  MsgBox "Node.js was not found." & vbCrLf & vbCrLf & _
    "Looked in %LOCALAPPDATA%\Programs\nodejs, Program Files\nodejs and your PATH." & vbCrLf & _
    "Install Node.js 20.19+ from https://nodejs.org and try again.", vbExclamation, "Lotto 3D"
  WScript.Quit 1
End If
nodeDir = fso.GetParentFolderName(node)
env("PATH") = nodeDir & ";" & env("PATH")   ' so npm / vite child processes find node too
sh.CurrentDirectory = appDir
If Not fso.FolderExists(appDir & "\data") Then fso.CreateFolder appDir & "\data"

If Not fso.FileExists(appDir & "\node_modules\vite\bin\vite.js") Or Not fso.FolderExists(appDir & "\node_modules\three") Or Not fso.FolderExists(appDir & "\node_modules\@dimforge\rapier3d-compat") Then
  npmCli = nodeDir & "\node_modules\npm\bin\npm-cli.js"
  If Not fso.FileExists(npmCli) Then
    MsgBox "npm was not found next to " & node & vbCrLf & "Open a terminal in this folder and run: npm install", vbExclamation, "Lotto 3D"
    WScript.Quit 1
  End If
  sh.Popup "First run: installing dependencies, this takes about a minute...", 4, "Lotto 3D", 64
  rc = sh.Run("cmd /c " & q & q & node & q & " " & q & npmCli & q & " install > " & q & appDir & "\data\install.log" & q & " 2>&1" & q, 0, True)
  If rc <> 0 Then
    MsgBox "npm install failed. See data\install.log", vbCritical, "Lotto 3D"
    WScript.Quit 1
  End If
End If

If Not fso.FileExists(appDir & "\dist\index.html") Then
  rc = sh.Run("cmd /c " & q & q & node & q & " " & q & appDir & "\node_modules\vite\bin\vite.js" & q & " build > " & q & appDir & "\data\build.log" & q & " 2>&1" & q, 0, True)
  If rc <> 0 Or Not fso.FileExists(appDir & "\dist\index.html") Then
    MsgBox "Building Lotto 3D failed. See data\build.log", vbCritical, "Lotto 3D"
    WScript.Quit 1
  End If
End If

' start the production server hidden (window style 0), do not wait
sh.Run "cmd /c " & q & q & node & q & " " & q & appDir & "\server\serve.mjs" & q & " > " & q & appDir & "\data\server.log" & q & " 2>&1" & q, 0, False

For i = 1 To 80
  WScript.Sleep 250
  If IsRunning() Then
    sh.Run url
    WScript.Quit 0
  End If
Next
MsgBox "Lotto 3D did not start within 20 seconds." & vbCrLf & "See data\server.log (port " & PORT & " may be used by another program).", vbExclamation, "Lotto 3D"
WScript.Quit 1

Function IsRunning()
  Dim http
  IsRunning = False
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 1000, 1000, 1000, 1500
  http.open "GET", "http://127.0.0.1:" & PORT & "/api/health", False
  http.send
  If Err.Number = 0 Then
    If http.status = 200 And InStr(http.responseText, "lotto-3d") > 0 Then IsRunning = True
  End If
  Err.Clear
  On Error GoTo 0
End Function

Function RegRead(key)
  RegRead = ""
  On Error Resume Next
  RegRead = sh.RegRead(key)
  Err.Clear
  On Error GoTo 0
End Function

Function FindNode()
  Dim base, cands, c, sf, paths, p
  FindNode = ""
  base = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\nodejs"
  cands = Array(base & "\node.exe", _
    sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe", _
    sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\nodejs\node.exe")
  For Each c In cands
    If fso.FileExists(c) Then
      FindNode = c
      Exit Function
    End If
  Next
  ' portable zip extracted into a versioned sub-folder, e.g. ...\nodejs\node-v22.x-win-x64\node.exe
  If fso.FolderExists(base) Then
    For Each sf In fso.GetFolder(base).SubFolders
      If fso.FileExists(sf.Path & "\node.exe") Then
        FindNode = sf.Path & "\node.exe"
        Exit Function
      End If
    Next
  End If
  ' user + machine PATH straight from the registry (works even if this session's PATH is stale)
  paths = RegRead("HKCU\Environment\Path") & ";" & _
    RegRead("HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment\Path") & ";" & env("PATH")
  For Each p In Split(paths, ";")
    p = Trim(sh.ExpandEnvironmentStrings(p))
    If Len(p) > 0 Then
      If Right(p, 1) = "\" Then p = Left(p, Len(p) - 1)
      If fso.FileExists(p & "\node.exe") Then
        FindNode = p & "\node.exe"
        Exit Function
      End If
    End If
  Next
End Function
