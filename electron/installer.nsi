; Universal AI Laboratory — Windows installer (NSIS 3, compiled with Linux makensis)
; Per-user install (no admin rights needed).
!include "MUI2.nsh"

Name "Universal AI Laboratory"
OutFile "..\release\Universal AI Laboratory Setup 1.0.1.exe"
InstallDir "$LOCALAPPDATA\Programs\Universal AI Laboratory"
InstallDirRegKey HKCU "Software\UniversalAILaboratory" "InstallDir"
RequestExecutionLevel user
SetCompressor lzma
SetCompressorDictSize 16

VIAddVersionKey "ProductName" "Universal AI Laboratory"
VIAddVersionKey "CompanyName" "PrinceDevs"
VIAddVersionKey "FileDescription" "Universal AI Laboratory - hand-tracked 3D titration practical simulator"
VIAddVersionKey "LegalCopyright" "PrinceDevs"
VIProductVersion "1.0.1.0"
VIAddVersionKey "FileVersion" "1.0.1.0"

!define MUI_FINISHPAGE_RUN "$INSTDIR\Universal AI Laboratory.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Universal AI Laboratory now"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "Universal AI Laboratory (required)" SecMain
  SectionIn RO
  SetOutPath "$INSTDIR"
  File /r "..\release\win-unpacked\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\Universal AI Laboratory.lnk" "$INSTDIR\Universal AI Laboratory.exe"
  CreateDirectory "$SMPROGRAMS\Universal AI Laboratory"
  CreateShortcut "$SMPROGRAMS\Universal AI Laboratory\Universal AI Laboratory.lnk" "$INSTDIR\Universal AI Laboratory.exe"
  WriteRegStr HKCU "Software\UniversalAILaboratory" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniversalAILaboratory" "DisplayName" "Universal AI Laboratory"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniversalAILaboratory" "UninstallString" "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniversalAILaboratory" "Publisher" "PrinceDevs"
SectionEnd

Section "Uninstall"
  RMDir /r "$INSTDIR"
  Delete "$DESKTOP\Universal AI Laboratory.lnk"
  RMDir /r "$SMPROGRAMS\Universal AI Laboratory"
  DeleteRegKey HKCU "Software\UniversalAILaboratory"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniversalAILaboratory"
SectionEnd
