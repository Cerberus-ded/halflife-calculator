; Установщик «Калькулятора радиоактивного распада» для Windows 10/11 (64-бит).
; Ставит программу в Program Files, создаёт ярлыки в меню «Пуск» и (по желанию) на рабочем столе,
; связывает файлы .hlc с программой, регистрирует её в «Параметры → Приложения» (там же удаление),
; проверяет компонент Microsoft Edge WebView2 и при необходимости предлагает его установить.
;
; Сборка на Linux (NSIS 3): bash windows/installer/build.sh <папка с halflife-calc.exe> [папка вывода]
; Параметры: /DVERSION=1.6 /DSRC=<папка с файлами> /DOUTFILE=<путь к setup.exe> [/DWEBVIEW2=<MicrosoftEdgeWebview2Setup.exe>]
; Тихая установка: halflife-calc-X.Y-setup.exe /S [/D=папка]; удаление: uninstall.exe /S

Unicode true
ManifestDPIAware true
ManifestSupportedOS Win10
RequestExecutionLevel admin
SetCompressor /SOLID lzma
SetDatablockOptimize on
CRCCheck force
ShowInstDetails nevershow
ShowUninstDetails nevershow

!ifndef VERSION
  !error "Нужен /DVERSION=X.Y"
!endif
!ifndef SRC
  !error "Нужен /DSRC=папка с halflife-calc.exe"
!endif
!ifndef OUTFILE
  !define OUTFILE "halflife-calc-${VERSION}-setup.exe"
!endif

!define APP_NAME "Калькулятор радиоактивного распада"
!define APP_ID "HalflifeCalc"
!define APP_EXE "halflife-calc.exe"
!define PUBLISHER "Химическая программа"
!define PROGID "HalflifeCalc.hlc"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}"
!define APP_KEY "Software\${APP_ID}"
!define WV2_GUID "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

Name "${APP_NAME}"
Caption "${APP_NAME} ${VERSION} — установка"
UninstallCaption "${APP_NAME} — удаление"
OutFile "${OUTFILE}"
InstallDir "$PROGRAMFILES64\${APP_ID}"
InstallDirRegKey HKLM "${APP_KEY}" "InstallDir"
BrandingText "${APP_NAME} ${VERSION}"

VIProductVersion "${VERSION}.0.0"
VIFileVersion "${VERSION}.0.0"
VIAddVersionKey /LANG=1049 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=1049 "FileDescription" "Установка программы «${APP_NAME}»"
VIAddVersionKey /LANG=1049 "CompanyName" "${PUBLISHER}"
VIAddVersionKey /LANG=1049 "LegalCopyright" "© 2026 ${PUBLISHER}"
VIAddVersionKey /LANG=1049 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1049 "ProductVersion" "${VERSION}"

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "FileFunc.nsh"

!define MUI_ICON "${SRC}\icon.ico"
!define MUI_UNICON "${SRC}\icon.ico"
!define MUI_ABORTWARNING
!define MUI_ABORTWARNING_TEXT "Прервать установку программы?"
!define MUI_WELCOMEPAGE_TITLE "Установка программы «${APP_NAME}» ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "Программа считает распад радиоактивных изотопов и цепочек распада: активность и массу после выдержки, график, схему, формулы, протокол и экспорт в Excel.$\r$\n$\r$\nПрограмма работает без интернета. В сеть она обращается только по команде «Данные → Обновить данные IAEA» и только к сайту IAEA.$\r$\n$\r$\nНажмите «Далее», чтобы продолжить."
!define MUI_COMPONENTSPAGE_NODESC
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Запустить программу"
!define MUI_FINISHPAGE_RUN_FUNCTION RunApp

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Russian"

; ---------- проверки перед установкой ----------
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Программе нужна 64-разрядная Windows 10 или 11." /SD IDOK
    Abort
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "Программе нужна Windows 10 или 11. На старой Windows откройте веб-версию калькулятора в браузере." /SD IDOK
    Abort
  ${EndIf}
  SetRegView 64
  SetShellVarContext all
FunctionEnd

; Запуск после установки — с правами обычного пользователя (через Проводник), а не администратора
Function RunApp
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\${APP_EXE}"'
FunctionEnd

; Программа открыта — файл занят: просим закрыть её
!macro WaitClosed FILE
  ${Do}
    ClearErrors
    ${IfNot} ${FileExists} "${FILE}"
      ${Break}
    ${EndIf}
    FileOpen $9 "${FILE}" a
    ${IfNot} ${Errors}
      FileClose $9
      ${Break}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Программа «${APP_NAME}» сейчас открыта. Закройте её и нажмите «Повтор»." /SD IDCANCEL IDRETRY +2
    Abort
  ${Loop}
!macroend

; ---------- WebView2 (движок окна программы; входит в Windows 11 и обновлённую Windows 10) ----------
Function HasWebView2
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\${WV2_GUID}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "Software\Microsoft\EdgeUpdate\Clients\${WV2_GUID}" "pv"
  ${EndIf}
  ${If} $0 == "0.0.0.0"
    StrCpy $0 ""
  ${EndIf}
FunctionEnd

Section "Программа (обязательно)" SecMain
  SectionIn RO
  SetRegView 64
  SetShellVarContext all
  !insertmacro WaitClosed "$INSTDIR\${APP_EXE}"
  SetOutPath "$INSTDIR"
  File "${SRC}\${APP_EXE}"
  File "/oname=Прочтите.txt" "${SRC}\readme.txt"
  WriteUninstaller "$INSTDIR\uninstall.exe"

  CreateShortcut "$SMPROGRAMS\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0 SW_SHOWNORMAL "" "Расчёт распада радиоактивных изотопов"

  ; «Параметры → Приложения»: название, версия, значок, размер, удаление
  WriteRegStr HKLM "${APP_KEY}" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "${APP_KEY}" "Version" "${VERSION}"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINST_KEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKLM "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKLM "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKLM "${UNINST_KEY}" "QuietUninstallString" '"$INSTDIR\uninstall.exe" /S'
  WriteRegStr HKLM "${UNINST_KEY}" "URLInfoAbout" "https://github.com/Cerberus-ded/halflife-calculator"
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINST_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKLM "${UNINST_KEY}" "EstimatedSize" "$0"
  ; запуск по имени (Win+R → halflife-calc)
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\App Paths\${APP_EXE}" "" "$INSTDIR\${APP_EXE}"

  ; движок окна
  Call HasWebView2
  ${If} $0 == ""
!ifdef WEBVIEW2
    MessageBox MB_YESNO|MB_ICONQUESTION "Для окна программы нужен компонент Microsoft Edge WebView2 (бесплатный, от Microsoft). На этом компьютере его нет.$\r$\n$\r$\nУстановить его сейчас? Установщик Microsoft скачает около 150 МБ с сайта Microsoft." /SD IDYES IDNO wv2_skip
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "/oname=MicrosoftEdgeWebview2Setup.exe" "${WEBVIEW2}"
    DetailPrint "Установка Microsoft Edge WebView2…"
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $1
    SetOutPath "$INSTDIR"
    Call HasWebView2
    ${If} $0 == ""
      MessageBox MB_ICONEXCLAMATION "Компонент WebView2 установить не удалось (код $1). Программа предложит открыть калькулятор в браузере или скачать WebView2 при первом запуске." /SD IDOK
    ${EndIf}
    wv2_skip:
!else
    MessageBox MB_ICONEXCLAMATION "Для окна программы нужен компонент Microsoft Edge WebView2. При первом запуске программа предложит его скачать с сайта Microsoft или открыть калькулятор в браузере." /SD IDOK
!endif
  ${EndIf}
SectionEnd

Section "Ярлык на рабочем столе" SecDesktop
  SetShellVarContext all
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
SectionEnd

Section "Открывать файлы расчёта (.hlc) этой программой" SecAssoc
  SetRegView 64
  WriteRegStr HKLM "Software\Classes\.hlc" "" "${PROGID}"
  WriteRegStr HKLM "Software\Classes\.hlc" "Content Type" "application/json"
  WriteRegStr HKLM "Software\Classes\.hlc\OpenWithProgids" "${PROGID}" ""
  WriteRegStr HKLM "Software\Classes\${PROGID}" "" "Расчёт радиоактивного распада"
  WriteRegStr HKLM "Software\Classes\${PROGID}\DefaultIcon" "" "$INSTDIR\${APP_EXE},0"
  WriteRegStr HKLM "Software\Classes\${PROGID}\shell\open\command" "" '"$INSTDIR\${APP_EXE}" "%1"'
  WriteRegStr HKLM "Software\Classes\Applications\${APP_EXE}" "FriendlyAppName" "${APP_NAME}"
  WriteRegStr HKLM "Software\Classes\Applications\${APP_EXE}\SupportedTypes" ".hlc" ""
  WriteRegStr HKLM "Software\Classes\Applications\${APP_EXE}\shell\open\command" "" '"$INSTDIR\${APP_EXE}" "%1"'
  WriteRegStr HKLM "${APP_KEY}" "Association" "1"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd

; ---------- удаление ----------
Function un.onInit
  SetRegView 64
  SetShellVarContext all
FunctionEnd

Section "Uninstall"
  SetRegView 64
  SetShellVarContext all
  !insertmacro WaitClosed "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\Прочтите.txt"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\${APP_NAME}.lnk"
  Delete "$DESKTOP\${APP_NAME}.lnk"

  ; связь с .hlc — только если она наша
  ReadRegStr $0 HKLM "Software\Classes\.hlc" ""
  ${If} $0 == "${PROGID}"
    DeleteRegValue HKLM "Software\Classes\.hlc" ""
    DeleteRegValue HKLM "Software\Classes\.hlc" "Content Type"
  ${EndIf}
  DeleteRegValue HKLM "Software\Classes\.hlc\OpenWithProgids" "${PROGID}"
  DeleteRegKey /ifempty HKLM "Software\Classes\.hlc\OpenWithProgids"
  DeleteRegKey /ifempty HKLM "Software\Classes\.hlc"
  DeleteRegKey HKLM "Software\Classes\${PROGID}"
  DeleteRegKey HKLM "Software\Classes\Applications\${APP_EXE}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\App Paths\${APP_EXE}"
  DeleteRegKey HKLM "${UNINST_KEY}"
  DeleteRegKey HKLM "${APP_KEY}"

  ; черновики, недавние расчёты и настройки — в папке пользователя; по умолчанию остаются
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Удалить также черновики, недавние расчёты и настройки программы?$\r$\n(Ваши файлы .hlc не удаляются.)" /SD IDNO IDNO keep_data
    SetShellVarContext current
    RMDir /r "$LOCALAPPDATA\${APP_ID}"
  keep_data:
SectionEnd
