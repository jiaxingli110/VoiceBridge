@echo off
cd /d "%~dp0.."
echo Starting VoiceBridge local model server...
echo Logs: %cd%\local_server\uvicorn.log
"C:\Users\Administrator\miniconda3\envs\langchain_qwen_16g\python.exe" -m uvicorn local_server.server:app --host 127.0.0.1 --port 18765 --log-level info 1>>"%cd%\local_server\uvicorn.log" 2>>&1
echo.
echo Server stopped. Press any key to close.
pause >nul
