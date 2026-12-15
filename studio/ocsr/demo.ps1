# Local demo: photo recognition service (:8766) + studio with the chemistry engine (:8765).
# Run from anywhere:  powershell -ExecutionPolicy Bypass -File ocsr/demo.ps1
$studio = Split-Path -Parent $PSScriptRoot
# Quote the script path: the checkout lives under "Coding Projects", and Start-Process
# would split an unquoted path at the space.
$ocsr = Start-Process -PassThru -WindowStyle Minimized -WorkingDirectory $studio `
    -FilePath "$studio\ocsr\.venv\Scripts\python.exe" -ArgumentList "`"$studio\ocsr\service.py`""
Write-Host "Recognition service starting (pid $($ocsr.Id)); the model loads in ~10 s."
Write-Host "Studio: http://127.0.0.1:8765  -> Structure studio -> From photo   (Ctrl+C stops both)"
try {
    Push-Location "$studio\engine"
    & "$studio\engine\.venv\Scripts\python.exe" server.py
} finally {
    Pop-Location
    # The venv python.exe is a launcher that starts the real interpreter as a child.
    Get-CimInstance Win32_Process -Filter "ParentProcessId=$($ocsr.Id)" | ForEach-Object { Stop-Process -Id $_.ProcessId -ErrorAction SilentlyContinue }
    Stop-Process -Id $ocsr.Id -ErrorAction SilentlyContinue
}
