Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

appDir = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
command = "cmd.exe /d /s /c ""cd /d """ & appDir & """ && "".\\node_modules\\.bin\\electron.cmd"" . --log-level=3"""

shell.Run command, 0, False
