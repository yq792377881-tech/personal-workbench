Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 32
CRCCheck force
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!include "Sections.nsh"
!include "WinVer.nsh"

!define NAME "个人工作台"
!define HOME "$LOCALAPPDATA\Programs\PersonalWorkbench"
!define APP "$INSTDIR\app"
!define MENU "$SMPROGRAMS\个人工作台"
!define REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\PersonalWorkbench"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define RUNNAME "PersonalWorkbench.Desktop"
!define ARGS '-IB -X utf8 "$INSTDIR\app\launch.py"'
!define PY "$INSTDIR\app\runtime\pythonw.exe"
Name "${NAME}"
OutFile "${OUTPUT}"
InstallDir "${HOME}"
BrandingText "个人工作台   /   ${VERSION}   ·   Windows x64"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "${NAME}"
VIAddVersionKey /LANG=2052 "FileDescription" "个人工作台离线安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "个人工作台"
!define MUI_ICON "${PAYLOAD}/workbench.ico"
!define MUI_UNICON "${PAYLOAD}/workbench.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "安装个人工作台"
!define MUI_WELCOMEPAGE_TEXT "集中安排待办、规划日程、跟进交付和记录复盘。$\r$\n$\r$\n此安装包已包含运行环境。首次使用时，工作台将在当前 Windows 用户目录创建空白数据库。$\r$\n$\r$\n升级前请保存正在编辑的内容，并退出工作台。已有数据将保留。"
!insertmacro MUI_PAGE_WELCOME
!define MUI_COMPONENTSPAGE_SMALLDESC
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "打开个人工作台"
!define MUI_FINISHPAGE_RUN_FUNCTION OpenWorkbench
!define MUI_FINISHPAGE_TEXT "可从开始菜单打开工作台。首次启动时请稍候，系统将自动打开默认浏览器。$\r$\n$\r$\n关闭网页后服务仍在运行。可从系统托盘或开始菜单退出。"
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "请先保存正在编辑的内容。卸载将移除程序和快捷方式，保留当前用户的数据库、备份及个人设置。"
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "SimpChinese"

!macro stopWithError text
  SetErrorLevel 1
  MessageBox MB_ICONSTOP|MB_OK "${text}" /SD IDOK
  Abort
!macroend

!macro init
  SetShellVarContext current
  StrCpy $INSTDIR "${HOME}"
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\PersonalWorkbench.Setup") p.r0 ?e'
  Pop $1
  ${If} $0 == 0
  ${OrIf} $1 == 183
    !insertmacro stopWithError "已有一个安装或卸载程序正在运行。"
  ${EndIf}
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    !insertmacro stopWithError "需要 Windows 10 或更高版本的 x64 系统。"
  ${EndIf}
!macroend

!macro stopService
  ClearErrors
  ExecWait '"${PY}" ${ARGS} --stop' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    !insertmacro stopWithError "工作台尚未完全退出。请保存工作并退出工作台及关联的 MCP 客户端后重试。"
  ${EndIf}
  Sleep 400
!macroend

!macro clearDesktop
  ReadRegDWORD $1 HKCU "${REG}" "DesktopShortcut"
  ${If} $1 == 1
    Delete "$DESKTOP\个人工作台.lnk"
    DeleteRegValue HKCU "${REG}" "DesktopShortcut"
  ${EndIf}
!macroend

Section "个人工作台（必选）" Core
  SectionIn RO
  SetOutPath "$INSTDIR"
  ${If} ${FileExists} "${APP}\*.*"
  ${AndIfNot} ${FileExists} "${APP}\workbench.install"
    !insertmacro stopWithError "程序位置已有其他文件，已保留原文件。请核对 $INSTDIR。"
  ${EndIf}
  ${IfNot} ${FileExists} "${APP}\workbench.install"
  ${AndIf} ${FileExists} "${MENU}\*.*"
    !insertmacro stopWithError "开始菜单已有同名文件夹，请先核对原快捷方式。"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\previous\*.*"
  ${OrIf} ${FileExists} "$INSTDIR\installing\*.*"
    !insertmacro stopWithError "检测到未完成的升级，请先核对 $INSTDIR 中的 previous 和 installing 文件夹。"
  ${EndIf}
  ${If} ${FileExists} "${APP}\workbench.install"
    !insertmacro stopService
  ${EndIf}
  SetOutPath "$INSTDIR\installing"
  SetDetailsPrint textonly
  DetailPrint "正在安装离线运行环境和工作台…"
  File /r "${PAYLOAD}/*"
  SetOutPath "$INSTDIR"
  DetailPrint "正在临时目录验证运行环境和数据库…"
  ClearErrors
  ExecWait '"$INSTDIR\installing\runtime\pythonw.exe" -IB -X utf8 "$INSTDIR\installing\launch.py" --check' $0
  ${If} ${Errors}
  ${OrIf} $0 != 0
    RMDir /r "$INSTDIR\installing"
    !insertmacro stopWithError "运行检查失败。请检查系统版本、磁盘空间及临时目录权限。原程序和数据均已保留。"
  ${EndIf}
  ${If} ${FileExists} "${APP}\workbench.install"
    ClearErrors
    Rename "${APP}" "$INSTDIR\previous"
    ${If} ${Errors}
      RMDir /r "$INSTDIR\installing"
      !insertmacro stopWithError "旧版文件正在使用，请先退出工作台和 MCP 客户端。"
    ${EndIf}
  ${EndIf}
  ClearErrors
  Rename "$INSTDIR\installing" "${APP}"
  ${If} ${Errors}
    Rename "$INSTDIR\previous" "${APP}"
    RMDir /r "$INSTDIR\installing"
    !insertmacro stopWithError "未能切换到新版本，请核对程序目录权限。"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\previous\workbench.install"
    RMDir /r "$INSTDIR\previous"
  ${EndIf}
  SetDetailsPrint both
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${REG}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${REG}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REG}" "DisplayIcon" '"${APP}\workbench.ico"'
  WriteRegStr HKCU "${REG}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REG}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${REG}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${REG}" "NoModify" 1
  WriteRegDWORD HKCU "${REG}" "NoRepair" 1
  WriteRegDWORD HKCU "${REG}" "EstimatedSize" ${SIZE_KB}
  SetOutPath "${APP}"
  CreateDirectory "${MENU}"
  CreateShortcut "${MENU}\个人工作台.lnk" "${PY}" '${ARGS}' "${APP}\workbench.ico"
  CreateShortcut "${MENU}\退出个人工作台.lnk" "${PY}" '${ARGS} --stop' "${APP}\workbench.ico"
  CreateShortcut "${MENU}\使用说明.lnk" "${APP}\使用说明.txt"
  CreateShortcut "${MENU}\卸载个人工作台.lnk" "$INSTDIR\Uninstall.exe"
  DeleteRegValue HKCU "${RUNKEY}" "${RUNNAME}"
  !insertmacro clearDesktop
SectionEnd

Section "创建桌面快捷方式" Desktop
  ${IfNot} ${FileExists} "$DESKTOP\个人工作台.lnk"
    ClearErrors
    CreateShortcut "$DESKTOP\个人工作台.lnk" "${PY}" '${ARGS}' "${APP}\workbench.ico"
    ${IfNot} ${Errors}
      WriteRegDWORD HKCU "${REG}" "DesktopShortcut" 1
    ${EndIf}
  ${EndIf}
SectionEnd

Section /o "登录 Windows 后在后台运行" Startup
  WriteRegStr HKCU "${RUNKEY}" "${RUNNAME}" '"${PY}" ${ARGS} --background'
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${Core} "安装当前用户专用的程序与离线运行环境。个人数据与程序分开存放。"
  !insertmacro MUI_DESCRIPTION_TEXT ${Desktop} "桌面双击即可打开工作台。"
  !insertmacro MUI_DESCRIPTION_TEXT ${Startup} "登录后安静启动本机服务。浏览器只在你打开工作台时启动。"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Function .onInit
  !insertmacro init
  ReadRegStr $0 HKCU "${RUNKEY}" "${RUNNAME}"
  ${If} $0 != ""
    !insertmacro SelectSection ${Startup}
  ${EndIf}
  ${If} ${FileExists} "${APP}\workbench.install"
  ${AndIfNot} ${FileExists} "$DESKTOP\个人工作台.lnk"
    !insertmacro UnselectSection ${Desktop}
  ${EndIf}
FunctionEnd

Function OpenWorkbench
  SetOutPath "${APP}"
  Exec '"${PY}" ${ARGS}'
FunctionEnd

Function un.onInit
  !insertmacro init
FunctionEnd

Section "Uninstall"
  ${IfNot} ${FileExists} "${APP}\workbench.install"
    !insertmacro stopWithError "未找到本程序的安装标记。没有移除文件。"
  ${EndIf}
  !insertmacro stopService
  SetOutPath "$LOCALAPPDATA"
  ClearErrors
  Rename "${APP}" "$INSTDIR\removing"
  ${If} ${Errors}
    !insertmacro stopWithError "请先关闭正在使用工作台的程序，再重新卸载。"
  ${EndIf}
  RMDir /r "$INSTDIR\removing"
  !insertmacro clearDesktop
  DeleteRegValue HKCU "${RUNKEY}" "${RUNNAME}"
  DeleteRegKey HKCU "${REG}"
  Delete "${MENU}\个人工作台.lnk"
  Delete "${MENU}\退出个人工作台.lnk"
  Delete "${MENU}\使用说明.lnk"
  Delete "${MENU}\卸载个人工作台.lnk"
  RMDir "${MENU}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
