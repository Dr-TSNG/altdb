import { exec } from 'kernelsu';
import {
  languageStorageKey,
  preference,
  resolveLocale,
  translate,
  translateBackend,
  type MessageKey,
} from './i18n';
import './style.css';

type InterfaceInfo = {
  name: string;
  addresses: string[];
  wifi: boolean;
  lan: boolean;
};
type Config = {
  enabled: boolean;
  backend: 'tcp' | 'vsock';
  port_mode: 'random' | 'fixed';
  fixed_port: number;
  mdns_enabled: boolean;
  interfaces: string[];
  private_pts: boolean;
  allow_adb_root: boolean;
};
type Host = { fingerprint: string; name: string; paired_at: number; last_connected: number | null };
type Status = {
  version: string;
  state: string;
  reason: string;
  root: boolean;
  config: Config;
  hosts: Host[];
  connections: number;
  endpoints: string[];
  interfaces?: InterfaceInfo[];
  pairing: null | { code: string; expires_at: number; failures: number; endpoints: string[] };
};
type Log = { time: number; message: string };
const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stateNames: Record<string, MessageKey> = {
  running: 'state_running',
  paused_native: 'state_paused_native',
  disabled: 'state_disabled',
  error: 'state_error',
  waiting_network: 'state_waiting_network',
  starting: 'state_starting',
};
let choice = preference(null);
try {
  choice = preference(localStorage.getItem(languageStorageKey));
} catch {
  /* Storage may be disabled in WebView. */
}
let locale = resolveLocale(choice, navigator.languages);
const t = (key: MessageKey, params?: Record<string, string | number>) =>
  translate(key, locale, params);
let current: Status | undefined;
let initialized = false;
let busy = false;
let polling = false;
let unavailable = false;
let hostSignature = '';
let interfacesSignature = '';
let selectedInterfaces = new Set<string>();
let interfacesTouched = false;
let logs: Log[] | undefined;
let lastNotice: { key: MessageKey; error: boolean; detail?: string } | undefined;

class UiError extends Error {
  constructor(readonly key: MessageKey) {
    super(key);
  }
}
function renderNotice() {
  if (!lastNotice) return;
  const node = get('notice');
  node.textContent = t(lastNotice.key, {
    detail: translateBackend(lastNotice.detail || '', locale),
  });
  node.hidden = false;
  node.classList.toggle('error', lastNotice.error);
}
function notice(key: MessageKey, error = false, detail?: string) {
  lastNotice = { key, error, detail };
  renderNotice();
}
function failure(error: unknown) {
  if (error instanceof UiError) notice(error.key, true);
  else notice('error_detail', true, error instanceof Error ? error.message : String(error));
}
function payload(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}
async function rpc<T>(request: object): Promise<T> {
  // Only a fixed binary and a base64url alphabet enter the shell command.
  const encoded = payload(request);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw new UiError('encoding_failed');
  const result = await exec(`/data/adb/modules/altdb/bin/altdb ctl --request '${encoded}'`);
  if (!result.stdout.trim()) throw new UiError('no_service');
  let reply: { ok: boolean; data?: T; error?: string };
  try {
    reply = JSON.parse(result.stdout);
  } catch {
    throw new UiError('invalid_reply');
  }
  if (!reply || typeof reply.ok !== 'boolean') throw new UiError('invalid_reply');
  if (!reply.ok || result.errno !== 0) {
    if (reply.error) throw new Error(reply.error);
    throw new UiError('failed');
  }
  return reply.data as T;
}
async function action(request: { op: string; [key: string]: unknown }) {
  if (busy) return;
  busy = true;
  get<HTMLButtonElement>('save').disabled = true;
  try {
    const status = await rpc<Status>(request);
    unavailable = false;
    if (request.op === 'configure') {
      interfacesTouched = false;
      selectedInterfaces = new Set(status.config.interfaces ?? []);
    }
    render(status);
    notice('updated');
  } catch (error) {
    failure(error);
  } finally {
    busy = false;
    get<HTMLButtonElement>('save').disabled = false;
  }
}
async function copy(text: string) {
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(text);
    else {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.append(area);
      area.select();
      try {
        if (!document.execCommand('copy')) throw new Error('Clipboard unavailable');
      } finally {
        area.remove();
      }
    }
    notice('copied');
  } catch {
    notice('copy_failed', true);
  }
}
function commands(id: string, addresses: string[], verb: string) {
  const parent = get(id);
  const signature = JSON.stringify([locale, verb, addresses]);
  if (parent.dataset.signature === signature) return;
  parent.dataset.signature = signature;
  parent.replaceChildren();
  for (const address of addresses) {
    const row = document.createElement('div');
    row.className = 'command';
    const code = document.createElement('code');
    code.textContent = address.startsWith('vsock:') ? address : `adb ${verb} ${address}`;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet';
    button.textContent = t('copy');
    button.onclick = () => {
      void copy(code.textContent || '');
    };
    row.append(code, button);
    parent.append(row);
  }
}
function renderInterfaces(status: Status) {
  const saved = status.config.interfaces ?? [];
  const active = status.interfaces ?? [];
  const byName = new Map(active.map((info) => [info.name, info]));
  const items: Array<{ name: string; addresses: string[]; wifi: boolean; active: boolean }> =
    active.map((info) => ({
      name: info.name,
      addresses: info.addresses,
      wifi: info.wifi,
      active: true,
    }));
  const offline = [...new Set([...saved, ...(interfacesTouched ? selectedInterfaces : [])])]
    .filter((name) => !byName.has(name))
    .sort();
  for (const name of offline) {
    items.push({ name, addresses: [], wifi: false, active: false });
  }
  const checkedFor = (item: { name: string; wifi: boolean }) =>
    interfacesTouched
      ? selectedInterfaces.has(item.name)
      : saved.length > 0
        ? saved.includes(item.name)
        : item.wifi;
  const selectedCount = interfacesTouched ? selectedInterfaces.size : saved.length;
  get('interfaces-mode').textContent =
    selectedCount === 0 ? t('interfaces_auto') : t('interfaces_selected', { count: selectedCount });
  const signature = JSON.stringify([
    locale,
    items.map((item) => [item.name, item.addresses, item.wifi, item.active]),
  ]);
  const container = get('interfaces');
  if (signature === interfacesSignature) {
    container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((input) => {
      const name = input.dataset.interface || '';
      const info = byName.get(name);
      input.checked = checkedFor({ name, wifi: info?.wifi ?? false });
    });
    return;
  }
  interfacesSignature = signature;
  container.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = t('no_interfaces');
    container.append(empty);
    return;
  }
  for (const item of items) {
    const row = document.createElement('label');
    row.className = 'interface-item';
    const detail = document.createElement('span');
    const head = document.createElement('span');
    head.className = 'interface-name';
    const name = document.createElement('code');
    name.textContent = item.name;
    head.append(name);
    if (item.wifi) {
      const tag = document.createElement('span');
      tag.className = 'interface-tag';
      tag.textContent = 'Wi-Fi';
      head.append(tag);
    }
    const sub = document.createElement('small');
    sub.textContent = item.active ? item.addresses.join(', ') : t('interface_unavailable');
    detail.append(head, sub);
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.interface = item.name;
    input.checked = checkedFor(item);
    input.addEventListener('change', () => {
      if (!interfacesTouched) {
        const currentSaved = current?.config.interfaces ?? [];
        selectedInterfaces = new Set(
          currentSaved.length > 0
            ? currentSaved
            : (current?.interfaces ?? []).filter((iface) => iface.wifi).map((iface) => iface.name),
        );
        interfacesTouched = true;
      }
      if (input.checked) selectedInterfaces.add(item.name);
      else selectedInterfaces.delete(item.name);
      if (current) renderInterfaces(current);
    });
    row.append(detail, input);
    container.append(row);
  }
}
function render(status: Status) {
  const enabledChanged = current?.config.enabled !== status.config.enabled;
  current = status;
  get('state').textContent = unavailable
    ? t('unavailable')
    : stateNames[status.state]
      ? t(stateNames[status.state])
      : status.state;
  get('state').classList.toggle('active', !unavailable && status.state === 'running');
  get('identity').textContent = status.root ? 'root' : 'shell';
  get('reason').textContent = status.reason
    ? translateBackend(status.reason, locale)
    : t('tls_only');
  get('version').textContent = status.version;
  get('connections').textContent = String(status.connections);
  get('connection-hint').textContent = t(
    status.config.backend === 'vsock'
      ? 'connection_vsock_hint'
      : status.config.mdns_enabled
        ? 'connection_hint'
        : 'connection_manual_hint',
  );
  const vsock = status.config.backend === 'vsock';
  get('pair-card').hidden = vsock;
  get('hosts-card').hidden = vsock;
  get('paired-count').hidden = vsock;
  get('host-count').textContent = String(status.hosts.length);
  commands('endpoints', status.endpoints, 'connect');
  get('pair-panel').hidden = !status.pairing;
  get('pair-code').textContent = status.pairing?.code || '';
  commands('pair-endpoints', status.pairing?.endpoints || [], 'pair');
  const toggle = get<HTMLButtonElement>('pair-toggle');
  toggle.textContent = t(status.pairing ? 'pair_stop' : 'pair_start');
  toggle.disabled = unavailable || status.state !== 'running';
  if (status.pairing) {
    const left = Math.max(0, status.pairing.expires_at - Math.floor(Date.now() / 1000));
    get('pair-time').textContent = t('pair_remaining', {
      time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`,
    });
  } else get('pair-time').textContent = t('pair_manual');
  if (!initialized) {
    populate(status.config);
    initialized = true;
  } else if (enabledChanged) {
    get<HTMLInputElement>('enabled').checked = status.config.enabled;
  }
  renderInterfaces(status);
  const signature = JSON.stringify([locale, status.hosts]);
  if (signature !== hostSignature) {
    hostSignature = signature;
    const container = get('hosts');
    container.replaceChildren();
    if (!status.hosts.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = t('no_hosts');
      container.append(empty);
    }
    for (const host of status.hosts) {
      const row = document.createElement('article');
      row.className = 'host';
      const detail = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = host.name;
      const fp = document.createElement('code');
      fp.textContent = host.fingerprint;
      const date = document.createElement('small');
      date.textContent = host.last_connected
        ? t('last_connected', { date: new Date(host.last_connected * 1000).toLocaleString(locale) })
        : t('never_connected');
      detail.append(name, fp, date);
      const revoke = document.createElement('button');
      revoke.className = 'quiet danger';
      revoke.textContent = t('revoke');
      revoke.onclick = () => {
        void action({ op: 'revoke', fingerprint: host.fingerprint });
      };
      row.append(detail, revoke);
      container.append(row);
    }
  }
}
function renderLogs() {
  get('logs').textContent =
    logs === undefined
      ? t('logs_prompt')
      : logs
          .map(
            (row) =>
              `${new Date(row.time * 1000).toLocaleTimeString(locale)}  ${translateBackend(row.message, locale)}`,
          )
          .join('\n') || t('no_logs');
}
function localize() {
  locale = resolveLocale(choice, navigator.languages);
  document.documentElement.lang = locale;
  get<HTMLSelectElement>('language').value = choice;
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((node) => {
    node.textContent = t(node.dataset.i18n as MessageKey);
  });
  document.querySelectorAll<HTMLElement>('[data-i18n-aria-label]').forEach((node) => {
    node.setAttribute('aria-label', t(node.dataset.i18nAriaLabel as MessageKey));
  });
  if (current) render(current);
  else if (unavailable) get('state').textContent = t('unavailable');
  renderNotice();
  renderLogs();
  backendFields();
}
function populate(config: Config) {
  get<HTMLInputElement>('enabled').checked = config.enabled;
  get<HTMLSelectElement>('backend').value = config.backend;
  get<HTMLSelectElement>('port-mode').value = config.port_mode;
  get<HTMLInputElement>('fixed-port').value = String(config.fixed_port);
  get<HTMLInputElement>('mdns-enabled').checked = config.mdns_enabled;
  interfacesTouched = false;
  selectedInterfaces = new Set(config.interfaces ?? []);
  get<HTMLInputElement>('private-pts').checked = config.private_pts;
  get<HTMLInputElement>('allow-adb-root').checked = config.allow_adb_root;
  backendFields();
}
function backendFields() {
  const vsock = get<HTMLSelectElement>('backend').value === 'vsock';
  get('tcp-settings').hidden = vsock;
  get('fixed-field').hidden = vsock || get<HTMLSelectElement>('port-mode').value !== 'fixed';
}
get('language').addEventListener('change', () => {
  choice = preference(get<HTMLSelectElement>('language').value);
  try {
    localStorage.setItem(languageStorageKey, choice);
  } catch {
    /* Keep the choice for this page session. */
  }
  localize();
});
window.addEventListener('languagechange', () => {
  if (choice === 'auto') localize();
});
get('port-mode').addEventListener('change', backendFields);
get('backend').addEventListener('change', backendFields);
get('pair-toggle').addEventListener('click', () => {
  void action({ op: current?.pairing ? 'pair_stop' : 'pair_start' });
});
get('settings').addEventListener('submit', (event) => {
  event.preventDefault();
  const backend = get<HTMLSelectElement>('backend').value as Config['backend'];
  let port = Number(get<HTMLInputElement>('fixed-port').value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    if (backend === 'tcp') {
      notice('invalid_port', true);
      return;
    }
    port = current?.config.fixed_port ?? 5555;
  }
  const config: Config = {
    enabled: get<HTMLInputElement>('enabled').checked,
    backend,
    port_mode: get<HTMLSelectElement>('port-mode').value as Config['port_mode'],
    fixed_port: port,
    mdns_enabled: get<HTMLInputElement>('mdns-enabled').checked,
    interfaces: interfacesTouched
      ? [...selectedInterfaces].sort()
      : [...(current?.config.interfaces ?? [])],
    private_pts: get<HTMLInputElement>('private-pts').checked,
    allow_adb_root: get<HTMLInputElement>('allow-adb-root').checked,
  };
  void action({ op: 'configure', config });
});
get('refresh-logs').addEventListener('click', async () => {
  try {
    logs = await rpc<Log[]>({ op: 'logs' });
    renderLogs();
  } catch (error) {
    failure(error);
  }
});
async function refresh() {
  if (busy || polling || document.hidden) return;
  polling = true;
  try {
    const status = await rpc<Status>({ op: 'status' });
    unavailable = false;
    render(status);
  } catch (error) {
    unavailable = true;
    if (current) render(current);
    else get('state').textContent = t('unavailable');
    failure(error);
  } finally {
    polling = false;
  }
}
localize();
void refresh();
setInterval(() => {
  void refresh();
}, 1000);
