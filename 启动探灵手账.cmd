@echo off
setlocal
set "EXE=%~dp0dist\PhasmaAtlas.exe"
if not exist "%EXE%" (
    dotnet publish "%~dp0src\PhasmaAtlas\PhasmaAtlas.csproj" -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -o "%~dp0dist"
)
start "" "%EXE%"
