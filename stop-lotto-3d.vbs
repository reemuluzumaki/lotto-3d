' Stops the hidden Lotto 3D server started by launch-lotto-3d.vbs.
Option Explicit
Const PORT = 5174
Dim sh, fso, appDir, http, ok, pidFile, pid
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
ok = False

On Error Resume Next
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setTimeouts 1000, 1000, 1000, 2000
http.open "POST", "http://127.0.0.1:" & PORT & "/api/shutdown", False
http.setRequestHeader "X-Lotto-3D", "stop"
http.send
If Err.Number = 0 Then
  If http.status = 200 Then ok = True
End If
Err.Clear
On Error GoTo 0

If Not ok Then
  ' fall back to the PID the server wrote at start-up
  pidFile = appDir & "\data\server.pid"
  If fso.FileExists(pidFile) Then
    pid = Trim(fso.OpenTextFile(pidFile, 1).ReadAll())
    If Len(pid) > 0 Then
      sh.Run "taskkill /PID " & pid & " /T /F", 0, True
      ok = True
    End If
  End If
End If

If ok Then
  sh.Popup "Lotto 3D stopped.", 2, "Lotto 3D", 64
Else
  sh.Popup "Lotto 3D was not running.", 2, "Lotto 3D", 64
End If
