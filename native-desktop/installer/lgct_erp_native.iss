#define MyAppName "LGCT ERP Native"
#define MyAppVersion "1.0.1"
#define MyAppPublisher "LGCT ERP"
#define MyAppExeName "lgct_erp_native.exe"
#define MyAppId "{{B57E5CF2-6E55-4B7B-9B7A-2C71546742D1}"

[Setup]
AppId={#MyAppId}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\LGCT ERP Native
DefaultGroupName=LGCT ERP
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=LGCT-ERP-Native-Setup-{#MyAppVersion}
SetupIconFile=..\windows\runner\resources\app_icon.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
RestartApplications=no
AppMutex=Local\LGCT-ERP-Native-SingleInstance
UninstallDisplayName={#MyAppName}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加任务:"; Flags: unchecked

[Files]
Source: "..\build\windows\x64\runner\Release\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\LGCT ERP Native"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\LGCT ERP Native"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "启动 LGCT ERP Native"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
; Keep %APPDATA%\LGCT ERP Native so login preferences survive a reinstall.
