; 安装器完成页「运行 Sunshinex」启动方式覆写:模板 StartApp 走 StdUtils::ExecShellAsUser,在安装器
; UI 线程等目标进程进入输入空闲——Electron 首启冷机扫描/装配的几秒里安装器整窗「未响应」。改经
; Explorer 代启动:Exec 立即返回不等待,应用仍以登录用户态拉起,提权不传递。演进史(2026-11-19 回归
; 根因复盘)归提交历史;该宏被 electron-builder 的 assistedInstaller.nsh 识别并替换默认完成页(含「运行」勾选)。
!macro customFinishPage
  Function StartApp
    Exec '"$WINDIR\explorer.exe" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend

; 运行中进程检查覆写：按镜像名 `${APP_EXECUTABLE_FILENAME}`（Sunshinex.exe）用系统自带
; tasklist/findstr 探测、taskkill /F /T 关闭（路径匹配型检查在受限 PowerShell 机器上会静默漏检，
; 安装器卡 appCannotBeClosed 重试循环——选镜像名方案的边界）：
;   - 不依赖 PowerShell/WMI/脚本执行策略；
;   - CSV 首列锚定精确匹配镜像名：不会命中安装器自身（setup/old-uninstaller/Uninstall 名字不同），天然无自匹配；
;   - 不受安装目录影响（旧 per-user/per-machine/自定义路径/残留目录同名进程都能命中）；
;   - Electron 主进程与各子进程同名，一网打尽；单进程无计数陷阱（绕开 PowerShell 5.1 单对象 .Count 为 null）。
; 交互文案沿用 electron-builder 语言串；诊断日志落 %TEMP%\sunshinex-install-check.log。覆写演进史归提交历史。
!macro SX_CHECK_APP_FIND
  nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
  Pop $R0
!macroend

!macro SX_CHECK_APP_KILL
  nsExec::Exec `"$SYSDIR\taskkill.exe" /F /T /IM "${APP_EXECUTABLE_FILENAME}"`
  Pop $R1
!macroend

!macro SX_CHECK_APP_RUNNING_BODY
  !define SX_CHECK_UID ${__LINE__}
  Push $R0
  Push $R1
  Push $R2
  Push $R3

  ClearErrors
  FileOpen $R3 "$TEMP\sunshinex-install-check.log" a
  ${IfNot} ${Errors}
    FileWrite $R3 "check-rev4 instdir=[$INSTDIR]$\r$\n"
    FileClose $R3
  ${EndIf}

  !insertmacro SX_CHECK_APP_FIND
  ClearErrors
  FileOpen $R3 "$TEMP\sunshinex-install-check.log" a
  ${IfNot} ${Errors}
    FileWrite $R3 " find exit=$R0$\r$\n"
    FileClose $R3
  ${EndIf}
  StrCmp $R0 "0" sxCheck_found_${SX_CHECK_UID}
  Goto sxCheck_done_${SX_CHECK_UID}

  sxCheck_found_${SX_CHECK_UID}:
    ${If} ${isUpdated}
      Sleep 300
      Goto sxCheck_close_${SX_CHECK_UID}
    ${EndIf}
    ${IfNot} ${Silent}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK sxCheck_close_${SX_CHECK_UID}
      Quit
    ${EndIf}

  sxCheck_close_${SX_CHECK_UID}:
    DetailPrint "$(appClosing)"
    StrCpy $R2 "0"
  sxCheck_kill_loop_${SX_CHECK_UID}:
    IntOp $R2 $R2 + 1
    !insertmacro SX_CHECK_APP_KILL
    Sleep 1000
    !insertmacro SX_CHECK_APP_FIND
    ClearErrors
    FileOpen $R3 "$TEMP\sunshinex-install-check.log" a
    ${IfNot} ${Errors}
      FileWrite $R3 " kill exit=$R1 find-after=$R0$\r$\n"
      FileClose $R3
    ${EndIf}
    StrCmp $R0 "0" 0 sxCheck_done_${SX_CHECK_UID}
    IntCmp $R2 2 sxCheck_still_${SX_CHECK_UID} sxCheck_kill_loop_${SX_CHECK_UID} sxCheck_still_${SX_CHECK_UID}

  sxCheck_still_${SX_CHECK_UID}:
    ClearErrors
    FileOpen $R3 "$TEMP\sunshinex-install-check.log" a
    ${IfNot} ${Errors}
      FileWrite $R3 " still-running after retries$\r$\n"
      FileClose $R3
    ${EndIf}
    ${If} ${Silent}
      SetErrorLevel 2
      Quit
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY sxCheck_kill_loop_${SX_CHECK_UID}
    SetErrorLevel 2
    Quit

  sxCheck_done_${SX_CHECK_UID}:
    Pop $R3
  Pop $R2
    Pop $R1
    Pop $R0
  !undef SX_CHECK_UID
!macroend

!macro customCheckAppRunning
  !insertmacro SX_CHECK_APP_RUNNING_BODY
!macroend

; UAC 提权内实例（all-users 安装、静默升级提权）在 installSection.nsh 中跳过 CHECK_APP_RUNNING；
; 在 inner 启动后（.onInit → customInit，initMultiUser 之后）补做一次运行中进程检查，避免升级时
; 旧安装目录的残留进程仍占用文件，导致随后卸载/拷贝失败并再次弹出 appCannotBeClosed。
!macro customInit
  ${If} ${UAC_IsInnerInstance}
    !insertmacro SX_CHECK_APP_RUNNING_BODY
  ${EndIf}
!macroend
