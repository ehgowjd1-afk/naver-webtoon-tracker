' Runs run_adult_newcheck.bat with no console window (Task Scheduler daily 16:00, adult new-work check)
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run "cmd /c """ & dir & "\run_adult_newcheck.bat""", 0, True
