use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

pub const MIN_KSU: u32 = 32525;
pub const DATA_DIR: &str = "/data/adb/altdb";
pub const MAX_HOSTS: usize = 32;
pub const MAX_INTERFACES: usize = 32;
pub const MAX_TRANSPORTS: usize = 8;
pub const MAX_STREAMS: usize = 64;
pub const PAIR_SECONDS: u64 = 300;
pub const MAX_PAIR_FAILURES: u32 = 10;

pub fn valid_interface_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 15
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Backend {
    #[default]
    Tcp,
    Vsock,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PortMode {
    #[default]
    Random,
    Fixed,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct Config {
    pub enabled: bool,
    #[serde(default)]
    pub backend: Backend,
    pub port_mode: PortMode,
    pub fixed_port: u16,
    #[serde(default = "default_mdns_enabled")]
    pub mdns_enabled: bool,
    #[serde(default)]
    pub interfaces: Vec<String>,
    #[serde(default)]
    pub private_pts: bool,
    pub allow_adb_root: bool,
}

fn default_mdns_enabled() -> bool {
    true
}

impl Default for Config {
    fn default() -> Self {
        Self {
            enabled: true,
            backend: Backend::Tcp,
            port_mode: PortMode::Random,
            fixed_port: 5555,
            mdns_enabled: true,
            interfaces: vec![],
            private_pts: false,
            allow_adb_root: false,
        }
    }
}

impl Config {
    pub fn mdns(&self) -> bool {
        self.backend == Backend::Tcp && self.mdns_enabled
    }

    pub fn normalize(&mut self) {
        self.interfaces.sort();
        self.interfaces.dedup();
    }

    fn interface_set(&self) -> BTreeSet<&str> {
        self.interfaces.iter().map(String::as_str).collect()
    }

    pub fn endpoints_changed(&self, previous: &Self) -> bool {
        self.backend != previous.backend
            || self.enabled != previous.enabled
            || self.port() != previous.port()
            || self.mdns() != previous.mdns()
            || (self.backend == Backend::Tcp && self.interface_set() != previous.interface_set())
    }

    pub fn validate(&self) -> Result<()> {
        if self.backend == Backend::Tcp {
            ensure!(self.fixed_port >= 1024, "fixed port must be 1024–65535");
        }
        ensure!(
            self.interfaces.len() <= MAX_INTERFACES,
            "too many configured interfaces"
        );
        for name in &self.interfaces {
            ensure!(valid_interface_name(name), "invalid network interface name");
        }
        Ok(())
    }

    pub fn port(&self) -> u16 {
        if self.backend == Backend::Vsock {
            5555
        } else if self.port_mode == PortMode::Random {
            0
        } else {
            self.fixed_port
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Host {
    pub fingerprint: String,
    pub public_key: String,
    pub name: String,
    pub paired_at: u64,
    pub last_connected: Option<u64>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Control {
    Status,
    Configure { config: Config },
    Toggle,
    PairStart,
    PairStop,
    Revoke { fingerprint: String },
    Logs,
    Stop,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn safe_defaults() {
        let c = Config::default();
        assert_eq!(c.port(), 0);
        assert!(c.mdns_enabled);
        assert!(!c.private_pts);
        assert!(!c.allow_adb_root);
        assert!(serde_json::from_str::<Config>(r#"{"enabled":true}"#).is_err());
    }
    #[test]
    fn legacy_config_enables_mdns() {
        let c: Config = serde_json::from_str(
            r#"{"enabled":true,"port_mode":"random","fixed_port":5555,"allow_adb_root":false}"#,
        )
        .unwrap();
        assert_eq!(c, Config::default());
    }
    #[test]
    fn reject_privileged_port() {
        let c = Config {
            fixed_port: 80,
            ..Config::default()
        };
        assert!(c.validate().is_err());
    }

    #[test]
    fn private_pts_applies_to_new_services_without_changing_endpoints() {
        let previous = Config::default();
        let updated = Config {
            private_pts: true,
            ..previous.clone()
        };
        assert!(!updated.endpoints_changed(&previous));
        let saved = serde_json::to_string(&updated).unwrap();
        assert_eq!(serde_json::from_str::<Config>(&saved).unwrap(), updated);
    }

    #[test]
    fn interface_config_validation_and_endpoint_change() {
        let mut c = Config {
            interfaces: vec!["tun0".into(), "wlan0".into(), "tun0".into()],
            ..Config::default()
        };
        assert!(c.validate().is_ok());
        assert!(c.endpoints_changed(&Config::default()));
        let mut normalized = c.clone();
        normalized.normalize();
        assert_eq!(normalized.interfaces, vec!["tun0", "wlan0"]);
        assert!(!normalized.endpoints_changed(&c));

        let vsock_prev = Config {
            backend: Backend::Vsock,
            ..Config::default()
        };
        let vsock_next = Config {
            interfaces: vec!["tun0".into()],
            ..vsock_prev.clone()
        };
        assert!(!vsock_next.endpoints_changed(&vsock_prev));

        for invalid in [
            "",
            "../etc",
            "wlan0/foo",
            "wlan 0",
            "a.b",
            "0123456789abcdef",
        ] {
            c.interfaces = vec![invalid.into()];
            assert!(c.validate().is_err(), "{invalid}");
        }
        c.interfaces = (0..=MAX_INTERFACES).map(|i| format!("eth{i}")).collect();
        assert!(c.validate().is_err());
    }
}
