; 安装器完成页「运行 Sunshinex」启动方式覆写(2026-11-19 用户复测「点击完成时未响应」回归)。
;
; 根因:electron-builder 模板的 StartApp 走 StdUtils::ExecShellAsUser —— 该调用在安装器 UI
; 线程上等目标进程进入输入空闲(WaitForInputIdle),Electron 首启被 Defender 首次扫描 +
; daemon 装配拖慢的几秒里,安装器整窗无响应(用户看到「未响应」)。壳侧已经把 daemon 启动
; 分步让点(c8ded1cc),但冷机扫描时间不受应用控制,等待式启动仍是硬伤。
;
; 改法:交给已运行的 Explorer 代为启动——explorer.exe 属于登录会话的 shell 进程,Exec 立即
; 返回(不等待),应用仍以当前登录用户态拉起;安装器提权时也不会把管理员权限传给应用。
; 该宏会被 electron-builder 的 assistedInstaller.nsh 识别并替换默认完成页(含「运行」勾选)。
!macro customFinishPage
  Function StartApp
    Exec '"$WINDIR\explorer.exe" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  FunctionEnd

  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"
  !insertmacro MUI_PAGE_FINISH
!macroend

; 运行中进程检查覆写（2026-12-29 二轮：原生 tasklist/taskkill，去掉 PowerShell/WMI 依赖）：
; 首轮覆写依赖 PowerShell `Get-CimInstance Win32_Process` 路径匹配；在开启终端安全/限制 PowerShell 的机器上
; 检查会静默失败（结果非 0/1 被当作未命中），或运行实例不在注册表/新 $INSTDIR 路径下时漏检，安装器仍会卡在
; appCannotBeClosed 重试循环。现改为按镜像名 `${APP_EXECUTABLE_FILENAME}`（Sunshinex.exe）用系统自带
; tasklist/findstr 探测、taskkill /F /T 关闭：
;   - 不依赖 PowerShell/WMI/脚本执行策略；
;   - CSV 首列锚定精确匹配镜像名：不会命中安装器自身（setup/old-uninstaller/Uninstall 名字不同），天然无自匹配；
;   - 不受安装目录影响（旧 per-user/per-machine/自定义路径/残留目录同名进程都能命中）；
;   - Electron 主进程与各子进程同名，一网打尽；单进程无计数陷阱（绕开 PowerShell 5.1 单对象 .Count 为 null）。
; 交互文案沿用 electron-builder 语言串；诊断日志落 %TEMP%\sunshinex-install-check.log。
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
