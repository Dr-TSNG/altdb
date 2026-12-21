const english = {
  backend: 'Backend',
  language: 'Language',
  language_auto: 'System',
  dismiss: 'Dismiss',
  connecting: 'Connecting',
  connections: 'Active sessions',
  host_count: 'Paired computers',
  pair_title: 'Pair a computer',
  pair_manual: 'Closed',
  pair_code: 'Pairing code',
  pair_start: 'Start pairing',
  pair_stop: 'Stop pairing',
  pair_remaining: 'Closes in {time}',
  settings: 'Settings',
  unsaved: 'Unsaved',
  discard: 'Reset',
  enable: 'Enable altdb',
  port: 'Connection port',
  port_random: 'Random',
  port_fixed: 'Fixed',
  fixed_port: 'Port number',
  adb_root: 'Allow adb root',
  mdns: 'mDNS discovery',
  interfaces: 'Network interfaces',
  interfaces_auto: 'Auto (Wi-Fi)',
  interfaces_selected: '{count} selected',
  interfaces_reset: 'Auto',
  no_interfaces: 'No active IPv4 interfaces',
  interface_unavailable: 'Unavailable',
  private_pts: 'Private PTY',
  save: 'Save',
  hosts: 'Paired computers',
  no_hosts: 'No paired computers',
  logs: 'Diagnostics',
  refresh: 'Refresh',
  no_logs: 'No events',
  state_running: 'Running',
  state_paused_native: 'System debugging',
  state_disabled: 'Disabled',
  state_error: 'Needs attention',
  state_waiting_network: 'Waiting for network',
  state_starting: 'Starting',
  unavailable: 'Service unavailable',
  encoding_failed: 'Could not encode the request',
  no_service: 'Service is not running. Check module status or run altdb doctor',
  invalid_reply: 'Invalid service response',
  failed: 'Operation failed',
  error_detail: 'Operation failed: {detail}',
  saved: 'Saved',
  toggled_on: 'Enabled',
  toggled_off: 'Disabled',
  pair_opened: 'Pairing opened',
  pair_closed: 'Pairing closed',
  revoked: 'Revoked',
  updated: 'Updated',
  copied: 'Copied',
  code_copied: 'Pairing code copied',
  logs_copied: 'Diagnostics copied',
  copy_failed: 'Copy failed',
  copy: 'Copy',
  last_connected: 'Last connected: {date}',
  never_connected: 'Never connected',
  revoke: 'Revoke',
  revoke_confirm: 'Confirm',
  invalid_port: 'Port must be 1024–65535',
  ai_copied: 'AI prompt copied',
  ai_prompt:
    '[altdb wireless pairing] Connect to my phone over ADB. Pairing code: {code}; pair endpoint → connect endpoint: {rows}; window expires in {time}. Steps: adb pair <reachable pair endpoint> {code} → adb connect <matching connect endpoint> → adb devices. If none are reachable, forward the pairing and connection ports via EasyTier and use 127.0.0.1:<local port>; if the window expired, ask me to regenerate.',
} as const;

export type MessageKey = keyof typeof english;
export type Locale = 'en' | 'zh-CN';
export type LanguagePreference = 'auto' | Locale;
export const languageStorageKey = 'altdb.language';
export const messages = {
  en: english,
  'zh-CN': {
    backend: '传输后端',
    language: '语言',
    language_auto: '跟随系统',
    dismiss: '关闭',
    connecting: '连接中',
    connections: '活跃会话',
    host_count: '已配对电脑',
    pair_title: '配对电脑',
    pair_manual: '未开启',
    pair_code: '配对码',
    pair_start: '开始配对',
    pair_stop: '结束配对',
    pair_remaining: '{time} 后关闭',
    settings: '设置',
    unsaved: '未保存',
    discard: '重置',
    enable: '启用 altdb',
    port: '通信端口',
    port_random: '随机',
    port_fixed: '固定',
    fixed_port: '端口号',
    adb_root: '允许 adb root',
    mdns: 'mDNS 自动发现',
    interfaces: '绑定网卡',
    interfaces_auto: '自动 (Wi-Fi)',
    interfaces_selected: '已选 {count} 项',
    interfaces_reset: '恢复自动',
    no_interfaces: '无可用 IPv4 网卡',
    interface_unavailable: '不可用',
    private_pts: '独立 PTY',
    save: '保存',
    hosts: '已配对电脑',
    no_hosts: '暂无配对记录',
    logs: '诊断日志',
    refresh: '刷新',
    no_logs: '暂无记录',
    state_running: '运行中',
    state_paused_native: '原生调试优先',
    state_disabled: '已停用',
    state_error: '需要处理',
    state_waiting_network: '等待网络',
    state_starting: '启动中',
    unavailable: '服务不可用',
    encoding_failed: '请求编码失败',
    no_service: '服务未运行，请检查模块状态或运行 altdb doctor',
    invalid_reply: '服务返回无效响应',
    failed: '操作失败',
    error_detail: '操作失败：{detail}',
    saved: '已保存',
    toggled_on: '已启用',
    toggled_off: '已停用',
    pair_opened: '配对已开启',
    pair_closed: '配对已关闭',
    revoked: '已撤销',
    updated: '已更新',
    copied: '已复制',
    code_copied: '配对码已复制',
    logs_copied: '日志已复制',
    copy_failed: '复制失败',
    copy: '复制',
    last_connected: '最近连接：{date}',
    never_connected: '尚未连接',
    revoke: '撤销',
    revoke_confirm: '确认撤销',
    invalid_port: '端口范围需为 1024–65535',
    ai_copied: '已复制 AI 接入提示词',
    ai_prompt:
      '【altdb 无线调试接入】请用 ADB 无线连接我的手机。配对码：{code}；配对地址 → 连接地址：{rows}；配对窗口剩余 {time}。步骤：adb pair <可达配对地址> {code} → adb connect <对应连接地址> → adb devices 确认。若地址都不通，用 EasyTier 把配对端口和连接端口转发到本机后改连 127.0.0.1:<本地端口>；若窗口过期请直接告诉我重新生成。',
  } satisfies Record<MessageKey, string>,
};

export function preference(value: string | null): LanguagePreference {
  return value === 'en' || value === 'zh-CN' ? value : 'auto';
}

export function resolveLocale(choice: LanguagePreference, languages: readonly string[]): Locale {
  if (choice !== 'auto') return choice;
  for (const language of languages) {
    const tag = language.toLowerCase().replaceAll('_', '-');
    if (tag === 'zh' || tag.startsWith('zh-')) return 'zh-CN';
    if (tag === 'en' || tag.startsWith('en-')) return 'en';
  }
  return 'en';
}

export function translate(
  key: MessageKey,
  locale: Locale,
  params: Record<string, string | number> = {},
): string {
  return messages[locale][key].replace(/\{(\w+)\}/g, (token, name: string) =>
    String(params[name] ?? token),
  );
}

// English service messages are the message IDs. Unknown diagnostics remain
// verbatim, and user-provided host names are never sent through this catalog.
export const backendMessages: Record<string, string> = {
  'Debugging settings are temporarily unavailable; keeping connections':
    '调试设置暂时无法读取，保持现有连接',
  'Debugging settings are available again': '调试设置读取已恢复',
  'Checking network worker permissions': '正在检查网络进程权限',
  'Service is not running': '服务当前未运行',
  'Paired host limit reached; revoke a host first': '请先撤销一个主机授权，已达到配对数量上限',
  'Pairing window opened': '配对窗口已开启',
  'Pairing window closed': '配对窗口已关闭',
  'Configuration updated; checking startup conditions': '配置已更新，正在重新检查启动条件',
  'Configuration saved': '配置已保存',
  'Host authorization revoked': '主机授权已撤销',
  'Service stopped': '服务已停止',
  'VM host connected': '虚拟机宿主已连接',
  'The vsock host connects without pairing': 'vsock 宿主无需配对',
  'Paired host connected': '已配对主机已连接',
  'Host paired successfully': '主机配对成功',
  'Pairing authentication failed': '配对认证失败',
  'Pairing window expired': '配对窗口已到期',
  'Service started': '服务已启动',
  'Network worker communication failed': '网络进程通信失败',
  'Network worker exited; check SELinux and KernelSU': '网络进程已退出，请检查 SELinux 与 KernelSU',
  'Disabled in settings': '已在设置中停用',
  'Cannot read system debugging state; service paused: {error}':
    '无法读取系统调试状态，服务已暂停：{error}',
  'Waiting for Wi-Fi': '等待 Wi-Fi 网络',
  'Waiting for selected network interfaces': '等待已选网卡就绪',
  'Network changed; starting service': '网络已变化，正在启动服务',
  'Cannot bind port; check port availability and interface permissions':
    '无法绑定端口，请检查端口占用和接口权限',
  'Cannot read network interfaces': '无法读取网络接口',
  'Native wireless debugging is enabled': '原生无线调试已开启',
  'Native USB debugging is enabled': '原生 USB 调试已开启',
  'Native adbd is running or stopping': '原生 adbd 正在运行或停止中',
  'Cannot determine native adbd state': '无法确认原生 adbd 的运行状态',
  'Cannot read native debugging settings or processes; service paused: {error}':
    '无法读取原生调试设置或进程，服务已暂停：{error}',
  'Checking native debugging settings and processes': '正在检查原生调试设置和进程',
  'Native debugging check is stale; service paused': '原生调试检测结果已过期，服务已暂停',
  'A running native adbd process was detected': '检测到正在运行的原生 adbd 进程',
  'Timed out reading debugging settings': '读取调试设置超时',
  'Cannot read system debugging settings': '无法读取系统调试设置',
  'System debugging settings are unavailable': '系统调试设置不可用',
  'Native debugging is enabled in developer options': '系统开发者选项已开启原生调试',
  'Unrecognized native debugging setting': '原生调试开关值不可识别',
  'fixed port must be 1024–65535': '固定端口必须为 1024–65535',
  'too many configured interfaces': '配置的网卡数量过多',
  'invalid network interface name': '网卡名称无效',
  'pairing window closed': '配对窗口已关闭',
  'pairing window expired': '配对窗口已到期',
  'host is no longer authorized': '主机授权已被撤销',
  'root required': '需要 root 权限',
  'adb root is disabled in altdb': 'altdb 已禁用 adb root',
  'network worker unavailable': '网络进程不可用',
  'connection limit reached': '已达到连接数量上限',
};

export function translateBackend(message: string, locale: Locale, depth = 0): string {
  if (locale === 'en' || depth >= 4) return message;
  if (Object.hasOwn(backendMessages, message)) return backendMessages[message];
  for (const [source, translation] of Object.entries(backendMessages)) {
    if (!source.endsWith('{error}')) continue;
    const prefix = source.slice(0, -'{error}'.length);
    if (message.startsWith(prefix)) {
      return translation.replace('{error}', () =>
        translateBackend(message.slice(prefix.length), locale, depth + 1),
      );
    }
  }
  return message;
}

export type PairingPromptStatus = {
  endpoints: string[];
  pairing: null | { code: string; expires_at: number; endpoints: string[] };
};

function stripVsock(address: string): string {
  return address.startsWith('vsock:') ? address.slice('vsock:'.length) : address;
}

function hostOf(address: string): string {
  const index = address.lastIndexOf(':');
  return index > 0 ? address.slice(0, index) : address;
}

export function buildPairingPrompt(
  status: PairingPromptStatus,
  locale: Locale,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): string {
  const pairing = status.pairing;
  if (!pairing) return '';
  const left = Math.max(0, pairing.expires_at - nowSeconds);
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  const connects = status.endpoints.map(stripVsock);
  const rows = pairing.endpoints
    .map(stripVsock)
    .map((pair) => {
      const match = connects.find((connect) => hostOf(connect) === hostOf(pair));
      return match ? `${pair} → ${match}` : pair;
    })
    .join(locale === 'zh-CN' ? '；' : '; ');
  return translate('ai_prompt', locale, { code: pairing.code, rows, time });
}
