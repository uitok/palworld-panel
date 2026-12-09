export const localizeSteamAuthMessage = (message?: string | null) => {
  if (!message) return '';
  if (message === 'Install or update the server before configuring Workshop credentials.') {
    return '请先安装或更新一次服务端以构建 SteamCMD 运行环境，然后再配置 Workshop 登录。';
  }
  if (message === 'Enter the Steam account name and password used for Workshop downloads.') {
    return '请输入用于 Workshop 下载的 Steam 账户名和密码。';
  }
  if (message === 'Steam credentials are configured. Workshop downloads will log in explicitly before use.') {
    return 'Steam 凭据已配置；每次 Workshop 下载都会显式登录，不再依赖登录缓存。';
  }
  if (message === 'Steam credentials are configured and the local SteamCMD session is authorized for Workshop downloads.') {
    return 'Steam 凭据和本机授权已配置；Workshop 下载会复用已批准的 SteamCMD 会话。';
  }
  if (message === 'Verify the saved Steam credentials before downloading Workshop Mods.') {
    return '请验证已保存的 Steam 凭据后再下载 Workshop Mod。';
  }
  if (message === 'Steam Guard verification code is required') {
    return 'Steam 要求新的 Steam Guard 验证码，请输入后重新验证。';
  }
  if (message === 'Steam Mobile login confirmation is required') {
    return 'Steam 要求在手机 App 中确认本次登录。请重新提交，并立即在 Steam 手机 App 中批准新登录。';
  }
  if (message === 'invalid Steam credentials') {
    return 'Steam 拒绝了账号或密码，请重新输入。';
  }
  if (message === 'Enter the Steam account name used for the local SteamCMD session.') {
    return '请输入本机 SteamCMD 会话使用的 Steam 账户名。';
  }
  if (message.startsWith('Steam login is required')) {
    return '需要先配置 Steam 账号和密码，才能下载 Workshop Mod。';
  }
  if (message === 'Steam login operations are available only from the server host') {
    return 'Steam 登录操作只能在 PalPanel 所在的服务器主机上执行。';
  }
  if (message === 'Steam login operation was cancelled') return 'Steam 登录操作已取消。';
  if (message === 'Steam login verification timed out') return 'Steam 登录验证超时，请重新尝试。';
  if (message === 'Steam login operation failed') return 'Steam 登录操作失败，请检查账号、密码、Steam Guard 或网络连接。';
  if (message === 'Complete login in the SteamCMD window, enter quit, then verify the session.') {
    return 'SteamCMD 登录窗口正在运行。完成密码和 Steam Guard 验证后，请输入 quit 并等待窗口关闭；面板会自动检测登录缓存。';
  }
  if (message === 'Verify the cached SteamCMD session before downloading Workshop Mods.') {
    return '请验证 SteamCMD 登录缓存后再下载 Workshop MOD。';
  }
  if (message === 'Cached SteamCMD credentials are missing or expired. Open the login window and sign in again.') {
    return '未找到有效的 SteamCMD 登录缓存，或缓存已经过期。请重新打开登录窗口并完成登录，最后输入 quit 退出。';
  }
  if (message === 'SteamCMD login window is still open; complete login, enter quit, and wait for the window to close') {
    return 'SteamCMD 登录窗口仍在运行。请完成登录、输入 quit，并等待窗口关闭后再验证。';
  }
  return message;
};
