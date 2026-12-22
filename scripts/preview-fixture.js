const fixture = {
    version: '0.3.1',
    state: 'running',
    reason: '',
    root: false,
    connections: 1,
    config: {
        enabled: true,
        backend: 'tcp',
        port_mode: 'random',
        fixed_port: 5555,
        mdns_enabled: true,
        interfaces: [],
        unix_require_ancestor_pidns: false,
        unix_peer_context: null,
        private_pts: false,
        allow_adb_root: false,
    },
    endpoints: ['192.168.31.24:37219'],
    interfaces: [
        { name: 'wlan0', addresses: ['192.168.31.24'], wifi: true, lan: true },
        { name: 'eth0', addresses: ['192.168.31.40'], wifi: false, lan: true },
        { name: 'rmnet_data0', addresses: ['10.24.0.15'], wifi: false, lan: false },
        { name: 'tun0', addresses: ['100.64.0.5'], wifi: false, lan: false },
    ],
    pairing: null,
    hosts: [
        {
            name: 'Workstation <img src=x onerror=alert(1)>',
            fingerprint: 'a1b2c3d4'.repeat(8),
            paired_at: 1789254000,
            last_connected: 1789254400,
        },
    ],
};
const scenario = new URL(location.href).searchParams.get('scenario');
if (scenario === 'paused') {
    fixture.state = 'paused_native';
    fixture.reason = 'Native USB debugging is enabled';
    fixture.endpoints = [];
} else if (scenario === 'vsock') {
    fixture.config.backend = 'vsock';
    fixture.endpoints = ['vsock:3:5555'];
} else if (scenario === 'unix') {
    fixture.config.backend = 'unix';
    fixture.endpoints = ['unix:/data/adb/altdb/transport.sock'];
} else if (scenario === 'root') {
    fixture.root = true;
    fixture.config.allow_adb_root = true;
} else if (scenario === 'pairing') {
    fixture.pairing = {
        code: '482917',
        expires_at: Math.floor(Date.now() / 1000) + 234,
        failures: 0,
        endpoints: ['192.168.31.24:43981'],
    };
}
window.ksu = {
    exec(command, options, callback) {
        const match = command.match(
            /^\/data\/adb\/modules\/altdb\/bin\/altdb ctl --request '([\w-]+)'$/,
        );
        if (!match) throw new Error('Unexpected fixture command');
        const request = JSON.parse(atob(match[1].replaceAll('-', '+').replaceAll('_', '/')));
        if (scenario === 'offline') {
            setTimeout(() => window[callback](1, '', 'Service unavailable'), 30);
            return;
        }
        let data = fixture;
        if (request.op === 'pair_start')
            fixture.pairing = {
                code: '123456',
                expires_at: Math.floor(Date.now() / 1000) + 300,
                failures: 0,
                endpoints: ['192.168.31.24:43981'],
            };
        if (request.op === 'pair_stop') fixture.pairing = null;
        if (request.op === 'configure') {
            fixture.config = request.config;
            fixture.state = request.config.enabled ? 'running' : 'disabled';
            fixture.reason = request.config.enabled ? '' : 'Disabled in settings';
            const selected = request.config.interfaces || [];
            fixture.endpoints = !request.config.enabled
                ? []
                : request.config.backend === 'vsock'
                  ? ['vsock:3:5555']
                  : request.config.backend === 'unix'
                    ? ['unix:/data/adb/altdb/transport.sock']
                    : fixture.interfaces
                          .filter((iface) =>
                              selected.length ? selected.includes(iface.name) : iface.wifi,
                          )
                          .flatMap((iface) =>
                              iface.addresses.map(
                                  (addr) =>
                                      `${addr}:${request.config.port_mode === 'fixed' ? request.config.fixed_port : 37219}`,
                              ),
                          );
        }
        if (request.op === 'revoke')
            fixture.hosts = fixture.hosts.filter((h) => h.fingerprint !== request.fingerprint);
        if (request.op === 'logs')
            data = [
                { time: 1789254000, message: 'Service started' },
                { time: 1789254120, message: 'Unknown diagnostic <script>literal text</script>' },
                { time: 1789254400, message: 'Paired host connected' },
            ];
        setTimeout(() => window[callback](0, JSON.stringify({ ok: true, data }), ''), 30);
    },
};
