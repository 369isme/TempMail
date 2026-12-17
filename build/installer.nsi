; Temp Mail installer (custom NSIS script).
; A custom script lets electron-builder skip the Wine-based uninstaller
; generation step, so the Windows installer can be built on Linux too.
; Per-user install; app data in %APPDATA%\TempMail is never touched,
; so saved addresses/folders/emails survive updates and uninstalls.
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "StrFunc.nsh"
${StrStr}

Name "Temp Mail"
InstallDir "$LOCALAPPDATA\Programs\TempMail"
InstallDirRegKey HKCU "Software\TempMail" "InstallDir"
RequestExecutionLevel user
SetCompressor lzma
ShowInstDetails show
ShowUninstDetails show

!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\TempMail.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Jalankan Temp Mail sekarang"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Indonesian"
!insertmacro MUI_LANGUAGE "English"

!ifndef APP_BUILD_DIR
  !define APP_BUILD_DIR "${PROJECT_DIR}/dist/win-unpacked"
!endif

Var ForceRun

Function .onInit
  StrCpy $ForceRun "0"
  ${StrStr} $0 $CMDLINE "--force-run"
  ${If} $0 != ""
    StrCpy $ForceRun "1"
  ${EndIf}
FunctionEnd

Section "Temp Mail" SecMain
  SetOutPath "$INSTDIR"
  ; Tutup aplikasi yang sedang berjalan supaya file bisa ditimpa saat update.
  nsExec::Exec 'taskkill /IM TempMail.exe /F'
  Sleep 600
  File /r "${APP_BUILD_DIR}/*.*"

  CreateShortcut "$DESKTOP\Temp Mail.lnk" "$INSTDIR\TempMail.exe" "" "$INSTDIR\TempMail.exe" 0
  CreateDirectory "$SMPROGRAMS\Temp Mail"
  CreateShortcut "$SMPROGRAMS\Temp Mail\Temp Mail.lnk" "$INSTDIR\TempMail.exe" "" "$INSTDIR\TempMail.exe" 0
  CreateShortcut "$SMPROGRAMS\Temp Mail\Uninstall Temp Mail.lnk" "$INSTDIR\Uninstall TempMail.exe"

  WriteUninstaller "$INSTDIR\Uninstall TempMail.exe"
  WriteRegStr HKCU "Software\TempMail" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "DisplayName" "Temp Mail"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "UninstallString" '"$INSTDIR\Uninstall TempMail.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall TempMail.exe" /S'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "Publisher" "369isme"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "DisplayIcon" "$INSTDIR\TempMail.exe"
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "NoRepair" 1
  !ifdef ESTIMATED_SIZE
    WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "EstimatedSize" ${ESTIMATED_SIZE}
  !endif
SectionEnd

Function .onInstSuccess
  ${If} $ForceRun == "1"
    Exec '"$INSTDIR\TempMail.exe"'
  ${EndIf}
FunctionEnd

Section "Uninstall"
  nsExec::Exec 'taskkill /IM TempMail.exe /F'
  Sleep 600
  Delete "$DESKTOP\Temp Mail.lnk"
  RMDir /r "$SMPROGRAMS\Temp Mail"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}"
  DeleteRegKey HKCU "Software\TempMail"
  ; Data aplikasi (%APPDATA%\TempMail: alamat, folder, arsip email)
  ; sengaja TIDAK dihapus supaya tidak hilang tanpa perintah user.
SectionEnd
