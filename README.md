# altdb

A standalone, TLS-only ADB daemon for KernelSU over local-network TCP, guest-to-host `vsock`, or a controlled Unix domain socket.

Connect with the standard `adb` client and manage pairing, ports, interfaces, and permissions from the KernelSU WebUI. System `adbd` and its existing keys are left untouched.

## Highlights

- **TLS 1.3 only**: TCP connections use 6-digit SPAKE2 pairing and per-host key authorization with no plaintext fallback. `vsock` and `unix` authenticate verified host peers directly via TLS without pairing.
- **Privilege separation**: Network parsing runs in an unprivileged `altdb_net` worker (UID 2000, root escalation blocked via KernelSU), while each ADB service runs in its own isolated child process.
- **Everyday ADB support**: Interactive and non-interactive shell, `push`/`pull` file sync, app install/uninstall, `logcat`, `reboot`, and `forward`/`reverse` port forwarding.
- **Flexible networking**: Auto-binds active Wi-Fi IPv4 interfaces with mDNS discovery by default, or bind specific interfaces (Ethernet, VPN, cellular) with per-interface socket binding and ingress filtering. `vsock` and `unix` operate independently of network interfaces and IP addresses.
- **Clean lifecycle**: Starts early during `post-fs-data`, yields automatically whenever system debugging is enabled, supports KernelSU hot install, and preserves active sessions across framework-only soft restarts.
- **Built-in WebUI**: Live status, one-tap copy commands, pairing code display, settings, host management, and diagnostics in English and Simplified Chinese.

## Requirements

- **Android 11+** (API 30+) on **ARM64** (`arm64-v8a`)
- **KernelSU v3.2.5** (`32525`) or later
- A computer with standard **`adb`** installed:
  - **TCP**: reachable IPv4 network
  - **vsock**: VM environment with `AF_VSOCK` transport
  - **Unix**: local or container host able to reach `/data/adb/altdb/transport.sock`

## Quick Start (TCP)

1. Install the module ZIP in KernelSU Manager. On KernelSU versions with hot install, altdb starts immediately; otherwise reboot as prompted.
2. Disable system **USB debugging** and **Wireless debugging**.
3. Open the module **WebUI** and select **Start pairing**.
4. Run the commands shown in the WebUI on your computer and enter the 6-digit pairing code:

   ```sh
   adb pair <PHONE_IP>:<PAIRING_PORT>
   adb connect <PHONE_IP>:<CONNECTION_PORT>
   ```

> Pairing and connection use different ports. A pairing window stays open for 5 minutes and closes automatically after one successful pairing. Afterward, reconnect with `adb connect` directly (or let `adb` discover the device via mDNS).

## Controls & Coexistence

- **Enable / disable**: Toggle altdb using the WebUI master switch, the KernelSU module **Action** button, or `altdb ctl toggle`. Turning it off persists the state and disconnects active sessions.
- **System debugging coexistence**: All backends automatically pause while system USB or wireless debugging is enabled (or system `adbd` is running), closing listeners and sessions. Once debugging is turned off and `adbd` has stopped, altdb resumes automatically in `shell` mode.

## Settings

All options are configured from the module WebUI:

| Setting | Default | Description |
| --- | --- | --- |
| **Transport backend** | `TCP` | Choose between `TCP`, `vsock`, and `Unix`. Switching disconnects sessions and closes pairing; TCP settings are saved while hidden in non-TCP modes. |
| **Connection port** *(TCP)* | `Random` | Use a random port or a fixed port (`1024–65535`). Port conflicts are reported as an error. `vsock` always listens on port `5555`. |
| **mDNS discovery** *(TCP)* | `On` | Advertises connection and pairing services on bound LAN interfaces (`Wi-Fi` / Ethernet). Interfaces that reject multicast are skipped without blocking startup. |
| **Network interfaces** *(TCP)* | `Auto (Wi-Fi)` | Automatically binds active Wi-Fi IPv4 interfaces when none are selected, or binds only selected interfaces (Ethernet, VPN, cellular, etc.) with per-interface socket binding and ingress filtering. |
| **Require host PID namespace** *(Unix)* | `Off` | Connections always require `SO_PEERCRED` `uid == 0`. When enabled, `SO_PEERCRED` also requires `pid == 0` (a root peer outside the container's PID namespace). |
| **Peer SELinux context** *(Unix)* | *(empty)* | Optional. When set, verifies the peer's exact SELinux context via `SO_PEERSEC`. |
| **Allow adb root** | `Off` | Permits `adb root` / `adb unroot` to switch permissions for *new* services across connections without dropping TLS sessions or changing running services. Toggling this setting disconnects existing sessions; a service restart resets to `shell`. |
| **Private PTY** | `Off` | Allocates new terminal PTYs in a separate `devpts` instance while keeping the shell in its original mount namespace. Programs that reopen their terminal should use existing FDs or `/dev/tty` rather than the path returned by `tty`. |
| **Paired computers** *(TCP)* | — | Revoking a host immediately disconnects it; it must pair again to reconnect. |
| **Language** | `System` | Follows system locale (`English` / `简体中文`) or stores a manual override on the device. |

### Permissions, Shell Environment & Upgrades

- Sessions start with `shell` permissions by default; access to `su` follows KernelSU's grant for `shell`.
- After `adb root`, new shells append `/data/adb/ksu/bin` to `PATH`. Interactive shells load `/data/adb/ksu/.ksurc` when present, matching KernelSU; non-interactive commands (`adb shell <cmd>`, `adb exec-out <cmd>`) do not. Running `adb unroot` restores the default environment for new shells.
- Module updates preserve settings and paired computers (hot install restarts the daemon and disconnects active sessions without requiring re-pairing). Uninstalling removes altdb's own data directory (`/data/adb/altdb`).

## vsock Backend

Select **vsock** in the WebUI (or set `"backend": "vsock"` in the configuration). The `vsock` backend is completely independent of Wi-Fi, Ethernet, and IP addresses.

- Listens on `AF_VSOCK` port `5555` and accepts TLS 1.3 connections only from the VM host (`CID 2`).
- The host proves possession of its ADB key during the TLS handshake—no pairing step or pairing records are used, so any host running the VM can connect immediately with its own ADB key.
- Works directly with SuperAVD's host bridge. On a Linux VM host, forward the guest endpoint to loopback (bind only to `127.0.0.1`, as any client able to reach the bridge shares host ADB access):

```sh
socat TCP4-LISTEN:15555,bind=127.0.0.1,reuseaddr,fork VSOCK-CONNECT:<GUEST_CID>:5555
adb connect 127.0.0.1:15555
```

## Unix Socket Backend

Select **Unix** in the WebUI (or set `"backend": "unix"` in the configuration). This backend listens on `/data/adb/altdb/transport.sock` (`0600`) inside altdb's private state directory with no extra mounts required, and operates independently of Wi-Fi, Ethernet, and IP addresses.

Every accepted connection is verified in the kernel before TLS starts:

- `SO_PEERCRED` always requires `uid == 0`.
- When `"unix_require_ancestor_pidns": true` is enabled (off by default), `SO_PEERCRED` also requires `pid == 0`, which Linux reports only for peers in an ancestor PID namespace outside the container.
- When `"unix_peer_context"` is set (for example `"u:r:host_daemon:s0"`), `SO_PEERSEC` must match that exact SELinux context.

Peers prove possession of their ADB key over TLS 1.3 without TCP pairing records. A host bridge running in the parent namespace can connect via `/proc/<container_init_pid>/root/data/adb/altdb/transport.sock` and forward a loopback TCP port to `adb connect`.

## CLI

The binary is installed at `/data/adb/modules/altdb/bin/altdb` (CLI output is always in English):

```sh
altdb ctl status       # Show daemon state, endpoints, config, and paired hosts (JSON)
altdb ctl toggle       # Enable or disable altdb
altdb ctl pair-start   # Open a 5-minute TCP pairing window
altdb ctl pair-stop    # Close the active pairing window
altdb ctl logs         # Show recent daemon events
altdb doctor           # Check KernelSU version, UAPI, and escalation isolation
```

## Scope & Troubleshooting

- **Not supported**: USB gadget transport, JDWP/IDE debugging, incremental installation, `remount`, `verity`, and recovery sideload. Some commands remain subject to device permissions.
- **Connection issues**: Check the status reason and **Diagnostics** log in the WebUI, confirm system USB/wireless debugging is off, run `altdb doctor` if the service is unavailable, and try the manual `adb connect` command shown on the page.

## Documentation

- [Architecture & Security Boundaries](docs/ARCHITECTURE.md)
- [Building & Development](docs/BUILD.md)
- [Validation Notes](docs/VALIDATION.md)
