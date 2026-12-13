@echo off
setlocal
set "EXE=%~dp0src\PhasmaAtlas\bin\Release\net10.0-windows\PhasmaAtlas.exe"
if not exist "%EXE%" (
    dotnet build "%~dp0PhasmaAtlas.slnx" -c Release
)
start "" "%EXE%"
