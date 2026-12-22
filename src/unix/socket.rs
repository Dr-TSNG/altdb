//! Stream sockets shared by TCP, vsock, and controlled Unix domain transports.
use super::network;
use crate::config::{Backend, UnixPeerPolicy};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use socket2::{Domain, SockAddr, SockAddrStorage, Socket, TcpKeepalive, Type};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    mem,
    net::{Shutdown, TcpStream},
    os::{
        fd::{AsRawFd, OwnedFd, RawFd},
        unix::{fs::PermissionsExt, net::UnixListener},
    },
    path::Path,
    time::Duration,
};

pub const UNIX_SOCKET_NAME: &str = "transport.sock";

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(untagged)]
pub enum Endpoint {
    Tcp(network::Endpoint),
    Vsock { cid: u32, port: u32 },
    Unix { path: String },
}

impl Endpoint {
    pub fn display(&self) -> String {
        match self {
            Self::Tcp(ep) => ep.display(),
            Self::Vsock { cid, port } => format!("vsock:{cid}:{port}"),
            Self::Unix { path } => format!("unix:{path}"),
        }
    }

    pub fn tcp(&self) -> Option<&network::Endpoint> {
        match self {
            Self::Tcp(ep) => Some(ep),
            Self::Vsock { .. } | Self::Unix { .. } => None,
        }
    }
}

// Linux UAPI sockaddr_vm; explicit layout also supports Android libc versions
// that do not expose the vsock address type. All integer fields are host endian.
#[repr(C)]
#[derive(Clone, Copy)]
struct VsockAddress {
    family: libc::sa_family_t,
    reserved: u16,
    port: u32,
    cid: u32,
    zero: [u8; 4],
}

fn address(cid: u32, port: u32) -> SockAddr {
    let mut storage = SockAddrStorage::zeroed();
    let vm = VsockAddress {
        family: libc::AF_VSOCK as _,
        reserved: 0,
        port,
        cid,
        zero: [0; 4],
    };
    unsafe {
        *storage.view_as::<VsockAddress>() = vm;
        SockAddr::new(storage, mem::size_of::<VsockAddress>() as _)
    }
}

fn vsock_address(addr: &SockAddr) -> io::Result<VsockAddress> {
    if addr.len() as usize != mem::size_of::<VsockAddress>()
        || i32::from(addr.family()) != libc::AF_VSOCK
    {
        return Err(io::Error::other("expected a vsock endpoint"));
    }
    Ok(unsafe { addr.as_ptr().cast::<VsockAddress>().read_unaligned() })
}

fn local_cid() -> Result<u32> {
    let device = File::open("/dev/vsock").context("Cannot open vsock device")?;
    let mut cid = 0u32;
    // IOCTL_VM_SOCKETS_GET_LOCAL_CID = _IO(7, 0xb9).
    ensure!(
        unsafe { libc::ioctl(device.as_raw_fd(), 0x7b9, &mut cid) } == 0,
        "Cannot read vsock CID: {}",
        io::Error::last_os_error()
    );
    ensure!(
        cid > 2 && cid != u32::MAX,
        "vsock backend requires a guest CID"
    );
    Ok(cid)
}

fn verify_unix_peer(fd: RawFd, policy: &UnixPeerPolicy, test: bool) -> io::Result<()> {
    let mut cred: libc::ucred = unsafe { mem::zeroed() };
    let mut len = mem::size_of_val(&cred) as libc::socklen_t;
    if unsafe {
        libc::getsockopt(
            fd,
            libc::SOL_SOCKET,
            libc::SO_PEERCRED,
            (&mut cred as *mut libc::ucred).cast(),
            &mut len,
        )
    } != 0
        || len as usize != mem::size_of_val(&cred)
    {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "cannot read unix peer credentials",
        ));
    }
    let expected_uid = if test {
        unsafe { libc::geteuid() }
    } else {
        0
    };
    if cred.uid != expected_uid {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "unix peer uid is not authorized",
        ));
    }
    if policy.require_ancestor_pidns && cred.pid != 0 {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "unix peer is inside this pid namespace",
        ));
    }
    if let Some(expected) = &policy.peer_context {
        let mut buf = [0u8; 257];
        let mut len = buf.len() as libc::socklen_t;
        if unsafe {
            libc::getsockopt(
                fd,
                libc::SOL_SOCKET,
                libc::SO_PEERSEC,
                buf.as_mut_ptr().cast(),
                &mut len,
            )
        } != 0
        {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "cannot read unix peer security context",
            ));
        }
        let raw = &buf[..(len as usize).min(buf.len())];
        let trimmed = raw.strip_suffix(&[0]).unwrap_or(raw);
        let actual = std::str::from_utf8(trimmed).map_err(|_| {
            io::Error::new(
                io::ErrorKind::PermissionDenied,
                "invalid unix peer security context",
            )
        })?;
        if actual != expected {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "unix peer security context mismatch",
            ));
        }
    }
    Ok(())
}

pub fn listeners(
    backend: Backend,
    addresses: &[network::Endpoint],
    port: u16,
    state_dir: &Path,
    test: bool,
) -> Result<(Vec<Endpoint>, Vec<OwnedFd>)> {
    match backend {
        Backend::Tcp => {
            let (endpoints, listeners) = network::listeners(addresses, port, test)?;
            Ok((
                endpoints.into_iter().map(Endpoint::Tcp).collect(),
                listeners.into_iter().map(Into::into).collect(),
            ))
        }
        Backend::Vsock => {
            let cid = local_cid()?;
            let socket = Socket::new(Domain::from(libc::AF_VSOCK), Type::STREAM, None)
                .context("Cannot create vsock listener")?;
            socket.bind(&address(
                u32::MAX,
                if port == 0 { u32::MAX } else { port.into() },
            ))?;
            socket.listen(16)?;
            socket.set_nonblocking(true)?;
            let port = vsock_address(&socket.local_addr()?)?.port;
            Ok((vec![Endpoint::Vsock { cid, port }], vec![socket.into()]))
        }
        Backend::Unix => {
            let path = state_dir.join(UNIX_SOCKET_NAME);
            if fs::symlink_metadata(&path).is_ok() {
                fs::remove_file(&path).context("Cannot remove stale Unix socket")?;
            }
            let listener = UnixListener::bind(&path).context("Cannot bind Unix listener")?;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600))
                .context("Cannot secure Unix listener permissions")?;
            listener.set_nonblocking(true)?;
            Ok((
                vec![Endpoint::Unix {
                    path: path.to_string_lossy().into_owned(),
                }],
                vec![listener.into()],
            ))
        }
    }
}

pub struct Listener {
    socket: Socket,
    backend: Backend,
    unix_policy: UnixPeerPolicy,
    test: bool,
}

impl Listener {
    pub fn new(
        fd: OwnedFd,
        backend: Backend,
        unix_policy: UnixPeerPolicy,
        test: bool,
    ) -> Result<Self> {
        let socket = Socket::from(fd);
        let addr = socket.local_addr()?;
        match backend {
            Backend::Tcp => ensure!(addr.as_socket_ipv4().is_some(), "expected TCP listener"),
            Backend::Vsock => {
                vsock_address(&addr)?;
            }
            Backend::Unix => ensure!(
                i32::from(addr.family()) == libc::AF_UNIX,
                "expected Unix listener"
            ),
        }
        Ok(Self {
            socket,
            backend,
            unix_policy,
            test,
        })
    }

    pub fn accept(&self) -> io::Result<Stream> {
        let (socket, peer) = self.socket.accept()?;
        match self.backend {
            Backend::Tcp => {}
            Backend::Vsock => {
                if vsock_address(&peer)?.cid != 2 {
                    // Only the VM host may connect.
                    return Err(io::Error::new(
                        io::ErrorKind::PermissionDenied,
                        "vsock peer is not the host",
                    ));
                }
            }
            Backend::Unix => verify_unix_peer(socket.as_raw_fd(), &self.unix_policy, self.test)?,
        }
        socket.set_nonblocking(false)?;
        Ok(Stream {
            socket,
            backend: self.backend,
        })
    }
}

pub struct Stream {
    socket: Socket,
    backend: Backend,
}

impl From<TcpStream> for Stream {
    fn from(socket: TcpStream) -> Self {
        Self {
            socket: socket.into(),
            backend: Backend::Tcp,
        }
    }
}

impl Stream {
    pub fn backend(&self) -> Backend {
        self.backend
    }

    pub fn nodelay(&self) -> io::Result<()> {
        if self.backend == Backend::Tcp {
            self.socket.set_tcp_nodelay(true)?;
        }
        Ok(())
    }

    pub fn keepalive(&self) -> io::Result<()> {
        if self.backend == Backend::Tcp {
            self.socket.set_tcp_keepalive(
                &TcpKeepalive::new()
                    .with_time(Duration::from_secs(30))
                    .with_interval(Duration::from_secs(10))
                    .with_retries(3),
            )?;
            self.socket
                .set_tcp_user_timeout(Some(Duration::from_secs(60)))?;
        }
        Ok(())
    }

    pub fn set_read_timeout(&self, timeout: Option<Duration>) -> io::Result<()> {
        self.socket.set_read_timeout(timeout)
    }
    pub fn set_write_timeout(&self, timeout: Option<Duration>) -> io::Result<()> {
        self.socket.set_write_timeout(timeout)
    }
    pub fn set_nonblocking(&self, value: bool) -> io::Result<()> {
        self.socket.set_nonblocking(value)
    }
    pub fn shutdown(&self, how: Shutdown) -> io::Result<()> {
        self.socket.shutdown(how)
    }
    pub fn try_clone(&self) -> io::Result<Self> {
        Ok(Self {
            socket: self.socket.try_clone()?,
            backend: self.backend,
        })
    }
}

impl AsRawFd for Stream {
    fn as_raw_fd(&self) -> RawFd {
        self.socket.as_raw_fd()
    }
}
impl Read for Stream {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        (&self.socket).read(buffer)
    }
}
impl Write for Stream {
    fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
        (&self.socket).write(buffer)
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::net::UnixStream;

    #[test]
    fn vsock_address_and_ephemeral_port_keep_all_32_bits() {
        let value = vsock_address(&address(7, u32::MAX)).unwrap();
        assert_eq!((value.cid, value.port), (7, u32::MAX));
        let ep = Endpoint::Vsock {
            cid: 7,
            port: 0x80000000,
        };
        assert_eq!(
            serde_json::from_str::<Endpoint>(&serde_json::to_string(&ep).unwrap()).unwrap(),
            ep
        );
        assert_eq!(ep.display(), "vsock:7:2147483648");
        assert!(ep.tcp().is_none());
    }

    #[test]
    fn non_tcp_stream_skips_tcp_options_and_supports_cancellation() {
        let (a, mut b) = UnixStream::pair().unwrap();
        let mut stream = Stream {
            socket: Socket::from(OwnedFd::from(a)),
            backend: Backend::Vsock,
        };
        stream.nodelay().unwrap();
        stream.keepalive().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(1)))
            .unwrap();
        stream
            .set_write_timeout(Some(Duration::from_secs(1)))
            .unwrap();
        let cancel = stream.try_clone().unwrap();
        stream.write_all(b"TLS bytes").unwrap();
        let mut data = [0; 9];
        b.read_exact(&mut data).unwrap();
        assert_eq!(&data, b"TLS bytes");
        cancel.shutdown(Shutdown::Both).unwrap();
        assert_eq!(b.read(&mut data).unwrap(), 0);
    }

    #[test]
    fn listener_descriptor_must_match_selected_backend() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        assert!(Listener::new(listener.into(), Backend::Vsock, UnixPeerPolicy::default(), true).is_err());
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        assert!(Listener::new(listener.into(), Backend::Unix, UnixPeerPolicy::default(), true).is_err());
    }

    #[test]
    fn unix_endpoint_and_peer_policy_checks() {
        #[cfg(target_os = "android")]
        use std::os::android::net::SocketAddrExt;
        #[cfg(target_os = "linux")]
        use std::os::linux::net::SocketAddrExt;
        use std::os::unix::net::SocketAddr;

        let ep = Endpoint::Unix {
            path: "/data/adb/altdb/transport.sock".into(),
        };
        assert_eq!(
            serde_json::from_str::<Endpoint>(&serde_json::to_string(&ep).unwrap()).unwrap(),
            ep
        );
        assert_eq!(ep.display(), "unix:/data/adb/altdb/transport.sock");
        assert!(ep.tcp().is_none());

        let bind_abstract = |suffix: &str| {
            let name = format!("altdb-test-{}-{suffix}", std::process::id());
            let addr = SocketAddr::from_abstract_name(name.as_bytes()).unwrap();
            let listener = UnixListener::bind_addr(&addr).unwrap();
            listener.set_nonblocking(true).unwrap();
            (addr, listener)
        };

        let (addr, raw) = bind_abstract("ancestor");
        let listener = Listener::new(
            raw.into(),
            Backend::Unix,
            UnixPeerPolicy {
                require_ancestor_pidns: true,
                peer_context: None,
            },
            true,
        )
        .unwrap();
        let _client = UnixStream::connect_addr(&addr).unwrap();
        let err = listener
            .accept()
            .err()
            .expect("same pidns peer must be rejected");
        assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);

        let (addr, raw) = bind_abstract("context");
        let strict_ctx = Listener::new(
            raw.into(),
            Backend::Unix,
            UnixPeerPolicy {
                require_ancestor_pidns: false,
                peer_context: Some("u:r:nonexistent_test_domain:s0".into()),
            },
            true,
        )
        .unwrap();
        let _client = UnixStream::connect_addr(&addr).unwrap();
        let err = strict_ctx
            .accept()
            .err()
            .expect("mismatched peer context must be rejected");
        assert_eq!(err.kind(), io::ErrorKind::PermissionDenied);

        let (addr, raw) = bind_abstract("relaxed");
        let relaxed = Listener::new(
            raw.into(),
            Backend::Unix,
            UnixPeerPolicy {
                require_ancestor_pidns: false,
                peer_context: None,
            },
            true,
        )
        .unwrap();
        let mut client = UnixStream::connect_addr(&addr).unwrap();
        let mut server = relaxed.accept().unwrap();
        assert_eq!(server.backend(), Backend::Unix);
        server.write_all(b"ok").unwrap();
        let mut buf = [0u8; 2];
        client.read_exact(&mut buf).unwrap();
        assert_eq!(&buf, b"ok");
    }

    #[test]
    fn unix_filesystem_listener_sets_private_permissions() {
        let dir = tempfile::tempdir().unwrap();
        let socket_path = dir.path().join(UNIX_SOCKET_NAME);
        let (endpoints, fds) = match listeners(Backend::Unix, &[], 0, dir.path(), true) {
            Ok(result) => result,
            Err(error)
                if cfg!(target_os = "android")
                    && unsafe { libc::geteuid() } != 0
                    && error
                        .chain()
                        .any(|cause| {
                            cause
                                .downcast_ref::<io::Error>()
                                .is_some_and(|e| e.kind() == io::ErrorKind::PermissionDenied)
                        }) =>
            {
                // Unprivileged Android shell cannot bind sock_file in /data/local/tmp under SELinux.
                return;
            }
            Err(error) => panic!("unexpected Unix listener error: {error:#}"),
        };
        assert_eq!(
            endpoints,
            vec![Endpoint::Unix {
                path: socket_path.to_string_lossy().into_owned()
            }]
        );
        assert_eq!(fds.len(), 1);
        assert_eq!(
            fs::metadata(&socket_path).unwrap().permissions().mode() & 0o777,
            0o600
        );
        drop(fds);
        // Binding again removes the stale socket file cleanly.
        let (_, fds) = listeners(Backend::Unix, &[], 0, dir.path(), true).unwrap();
        assert_eq!(fds.len(), 1);
    }
}
