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

; 运行中进程检查覆写（2026-12-29 用户实测「Sunshinex 无法关闭」重试死循环）：
; electron-builder 26.15.3 模板 allowOnlyOneInstallerInstance.nsh 的 FIND_PROCESS/KILL_PROCESS 三处缺陷：
;   1) PowerShell `(Get-CimInstance Win32_Process | ? {...}).Count -gt 0`：Windows PowerShell 5.1 下只有
;      一个进程命中时 .Count 为 $null（单 CimInstance 无 Count）→ 误判「未运行」，跳过关闭；旧 uninstaller
;      或 7z 拷贝撞上被占文件后弹出 appCannotBeClosed 重试/取消死循环（electron-builder #10454）。
;   2) 匹配条件 `Path.StartsWith('$INSTDIR')` 无 '\' 边界（同前缀兄弟目录误命中），且不排除自身 PID
;      （in-place uninstaller 或从安装目录运行的安装器会把自己当运行中应用）。
;   3) 仅匹配新 $INSTDIR，per-user ↔ per-machine 升级时旧安装目录里的运行实例漏检（#10024）。
; 覆写：`@(...)` 恒数组取 Count；根目录 = $INSTDIR + 注册表 HKCU/HKLM InstallLocation，统一加 '\' 边界；
; 排除当前进程 PID 与发起安装器 PID（经环境变量传给 uninstaller 子进程）；交互文案沿用 electron-builder 语言串。
!macro SX_CHECK_APP_FIND
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$roots=@($$env:SUNSHINEX_INSTALL_DIR,$$env:SUNSHINEX_PREV_USER_DIR,$$env:SUNSHINEX_PREV_MACHINE_DIR) | Where-Object { $$_ } | ForEach-Object { $$_.TrimEnd('\') + '\' }; $$me=@([int]$$env:SUNSHINEX_CHECK_PID); if ($$env:SUNSHINEX_INSTALLER_PID) { $$me += [int]$$env:SUNSHINEX_INSTALLER_PID }; $$hit=@(Get-CimInstance -ClassName Win32_Process -ErrorAction Stop | Where-Object { $$p=$$_.Path; ($$me -notcontains [int]$$_.ProcessId) -and $$p -and (@($$roots | Where-Object { $$p.StartsWith($$_, [System.StringComparison]::OrdinalIgnoreCase) }).Count -gt 0) }); if ($$hit.Count -gt 0) { exit 0 } else { exit 1 }"`
  Pop $R0
!macroend

!macro SX_CHECK_APP_KILL
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "$$roots=@($$env:SUNSHINEX_INSTALL_DIR,$$env:SUNSHINEX_PREV_USER_DIR,$$env:SUNSHINEX_PREV_MACHINE_DIR) | Where-Object { $$_ } | ForEach-Object { $$_.TrimEnd('\') + '\' }; $$me=@([int]$$env:SUNSHINEX_CHECK_PID); if ($$env:SUNSHINEX_INSTALLER_PID) { $$me += [int]$$env:SUNSHINEX_INSTALLER_PID }; Get-CimInstance -ClassName Win32_Process -ErrorAction SilentlyContinue | Where-Object { $$p=$$_.Path; ($$me -notcontains [int]$$_.ProcessId) -and $$p -and (@($$roots | Where-Object { $$p.StartsWith($$_, [System.StringComparison]::OrdinalIgnoreCase) }).Count -gt 0) } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
  Pop $R0
!macroend

!macro SX_CHECK_APP_RUNNING_BODY
  !define SX_CHECK_UID ${__LINE__}
  Push $R0
  Push $R1
  Push $R2

  System::Call 'kernel32::GetCurrentProcessId() i.R0'
  IntFmt $R1 "%d" $R0
  System::Call 'KERNEL32::SetEnvironmentVariableW(t "SUNSHINEX_CHECK_PID", t "$R1")i.R0'
  !ifdef BUILD_UNINSTALLER
    ReadEnvStr $R1 "SUNSHINEX_INSTALLER_PID"
    System::Call 'KERNEL32::SetEnvironmentVariableW(t "SUNSHINEX_INSTALLER_PID", t "$R1")i.R0'
  !else
    System::Call 'KERNEL32::SetEnvironmentVariableW(t "SUNSHINEX_INSTALLER_PID", t "$R1")i.R0'
  !endif

  StrCpy $R0 "$INSTDIR"
  StrCpy $R1 "$R0" 1 -1
  StrCmp $R1 "\" 0 +2
    StrCpy $R0 "$R0" -1
  System::Call 'KERNEL32::SetEnvironmentVariableW(t "SUNSHINEX_INSTALL_DIR", t "$R0")i.R0'
  ReadRegStr $R0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  System::Call 'KERNEL32::SetEnvironmentVariableW(t "SUNSHINEX_PREV_USER_DIR", t "$R0")i.R0'
  ReadRegStr $R0 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  System::Call 'KERNEL32::SetEnvironmentVariableW(t "SUNSHINEX_PREV_MACHINE_DIR", t "$R0")i.R0'

  !insertmacro SX_CHECK_APP_FIND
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
    StrCmp $R0 "0" 0 sxCheck_done_${SX_CHECK_UID}
    IntCmp $R2 2 sxCheck_still_${SX_CHECK_UID} sxCheck_kill_loop_${SX_CHECK_UID} sxCheck_still_${SX_CHECK_UID}

  sxCheck_still_${SX_CHECK_UID}:
    ${If} ${Silent}
      SetErrorLevel 2
      Quit
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY sxCheck_kill_loop_${SX_CHECK_UID}
    SetErrorLevel 2
    Quit

  sxCheck_done_${SX_CHECK_UID}:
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
