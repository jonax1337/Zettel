//! The network adapters of this PC as the assistant offers them for the address of the server: which
//! one is the home network, which a VPN and which a virtual adapter (of Hyper-V, WSL, VirtualBox,
//! VMware), and the profile Windows gave each network. The firewall rule applies to the Private
//! profile only, so a network classified as Public is worth a hint.

use std::net::{IpAddr, Ipv4Addr};

use serde::{Deserialize, Serialize};

/// `IfType` of a point-to-point (PPP) connection, as VPN clients report it.
const IF_TYPE_PPP: u32 = 23;
/// `IfType` of a tunnel (Teredo, 6to4, IKEv2).
const IF_TYPE_TUNNEL: u32 = 131;
/// The `IfType` values of a real LAN or WLAN card: Ethernet (also fast and gigabit) and IEEE 802.11.
const IF_TYPES_OF_CARDS: [u32; 5] = [6, 62, 69, 117, 71];

/// Parts of an adapter's description or name that make it a VPN. A VPN client of a name not listed
/// here shows up as a virtual adapter or, with a gateway, as a VPN by its type.
const VPN_WORDS: [&str; 15] = [
    "tailscale",
    "wireguard",
    "wintun",
    "openvpn",
    "tap-windows",
    "nordlynx",
    "mullvad",
    "protonvpn",
    "zerotier",
    "anyconnect",
    "fortinet",
    "globalprotect",
    "pangp",
    "vpn",
    "softether",
];

/// Parts that make an adapter one of a virtual machine host. The card of a virtual machine itself
/// ("Microsoft Hyper-V Network Adapter") is a LAN for that machine and must not match. With a
/// gateway the adapter is no longer a private network of the host: an external Hyper-V switch
/// carries the address of the card it bridges.
const VIRTUAL_WORDS: [&str; 8] = [
    "hyper-v virtual",
    "vethernet",
    "vswitch",
    "wsl",
    "virtualbox",
    "vmware",
    "docker",
    "wi-fi direct virtual",
];

/// What `GetAdaptersAddresses` reports of an adapter that is up (`platform::raw_adapters`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawAdapter {
    /// The name Windows shows ("Ethernet", "vEthernet (Default Switch)").
    pub name: String,
    /// The description of the driver ("Realtek PCIe GbE Family Controller").
    pub description: String,
    pub if_index: u32,
    pub if_type: u32,
    pub ipv4: Vec<Ipv4Addr>,
    pub gateway: Option<IpAddr>,
}

/// Declared in the order the assistant lists them: the home network first.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AdapterKind {
    /// A LAN or WLAN card with a gateway: the network a phone at home is in.
    Home,
    /// A LAN or WLAN card without a gateway: a cable to nothing, or a network without a router.
    NoGateway,
    Vpn,
    Virtual,
}

/// The network profile of Windows. The firewall rule opens the port for `Private` only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NetworkProfile {
    #[serde(alias = "Public")]
    Public,
    #[serde(alias = "Private")]
    Private,
    #[serde(alias = "DomainAuthenticated")]
    Domain,
}

/// The profile Windows gave the network of one adapter (`Get-NetConnectionProfile`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ConnectionProfile {
    pub index: u32,
    pub category: NetworkProfile,
}

/// An adapter as the assistant shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Adapter {
    pub name: String,
    pub description: String,
    pub addresses: Vec<Ipv4Addr>,
    pub gateway: Option<IpAddr>,
    pub kind: AdapterKind,
    pub profile: Option<NetworkProfile>,
}

pub fn classify(adapter: &RawAdapter) -> AdapterKind {
    let text = format!("{} {}", adapter.description, adapter.name).to_lowercase();
    let names_any = |words: &[&str]| words.iter().any(|word| text.contains(word));
    if matches!(adapter.if_type, IF_TYPE_TUNNEL | IF_TYPE_PPP) || names_any(&VPN_WORDS) {
        AdapterKind::Vpn
    } else if names_any(&VIRTUAL_WORDS) && adapter.gateway.is_none() {
        AdapterKind::Virtual
    } else if IF_TYPES_OF_CARDS.contains(&adapter.if_type) {
        if adapter.gateway.is_some() {
            AdapterKind::Home
        } else {
            AdapterKind::NoGateway
        }
    } else if adapter.gateway.is_some() {
        AdapterKind::Vpn
    } else {
        AdapterKind::Virtual
    }
}

/// The adapters a phone could be told to reach the server at: those with an address of their own
/// (no link-local one, which a network without DHCP hands out), classified, with the profile of
/// their network, the home network first.
pub fn offered(raw: &[RawAdapter], profiles: &[ConnectionProfile]) -> Vec<Adapter> {
    let mut adapters: Vec<Adapter> = raw
        .iter()
        .filter_map(|adapter| {
            let addresses: Vec<Ipv4Addr> = adapter
                .ipv4
                .iter()
                .copied()
                .filter(|address| {
                    !(address.is_link_local() || address.is_loopback() || address.is_unspecified())
                })
                .collect();
            (!addresses.is_empty()).then(|| Adapter {
                name: adapter.name.clone(),
                description: adapter.description.clone(),
                addresses,
                gateway: adapter.gateway,
                kind: classify(adapter),
                profile: profiles
                    .iter()
                    .find(|profile| profile.index == adapter.if_index)
                    .map(|profile| profile.category),
            })
        })
        .collect();
    adapters.sort_by_key(|adapter| adapter.kind);
    adapters
}

/// The profile of the network the server is reached in at home: that of the first home adapter.
pub fn home_profile(adapters: &[Adapter]) -> Option<NetworkProfile> {
    adapters
        .iter()
        .find(|adapter| adapter.kind == AdapterKind::Home)
        .and_then(|adapter| adapter.profile)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn adapter(
        name: &str,
        description: &str,
        if_index: u32,
        if_type: u32,
        ipv4: &str,
        gateway: Option<&str>,
    ) -> RawAdapter {
        RawAdapter {
            name: name.to_owned(),
            description: description.to_owned(),
            if_index,
            if_type,
            ipv4: vec![ipv4.parse().unwrap()],
            gateway: gateway.map(|gateway| gateway.parse().unwrap()),
        }
    }

    // Captured with Get-NetAdapter and Get-NetIPConfiguration on the maintainer's PC (Windows 11, Hyper-V, WSL, Tailscale).
    fn captured_ethernet() -> RawAdapter {
        adapter(
            "Ethernet",
            "Realtek PCIe GbE Family Controller",
            8,
            6,
            "192.168.178.32",
            Some("192.168.178.1"),
        )
    }
    fn captured_hyper_v_default_switch() -> RawAdapter {
        adapter(
            "vEthernet (Default Switch)",
            "Hyper-V Virtual Ethernet Adapter",
            17,
            6,
            "172.22.240.1",
            None,
        )
    }
    fn captured_wsl() -> RawAdapter {
        adapter(
            "vEthernet (WSL (Hyper-V firewall))",
            "Hyper-V Virtual Ethernet Adapter #2",
            25,
            6,
            "172.30.64.1",
            None,
        )
    }
    fn captured_tailscale() -> RawAdapter {
        adapter(
            "Tailscale",
            "Tailscale Tunnel",
            7,
            53,
            "169.254.83.107",
            None,
        )
    }
    // Not captured: names and types as the drivers report them, written down from their documentation and from reports.
    fn written_wlan() -> RawAdapter {
        adapter(
            "WLAN",
            "Intel(R) Wi-Fi 6 AX201 160MHz",
            12,
            71,
            "192.168.2.45",
            Some("192.168.2.1"),
        )
    }
    fn written_wireguard() -> RawAdapter {
        adapter("wg0", "WireGuard Tunnel", 31, 53, "10.8.0.2", None)
    }
    fn written_cable_without_router() -> RawAdapter {
        adapter(
            "Ethernet 2",
            "Intel(R) Ethernet Connection (7) I219-V",
            5,
            6,
            "10.0.0.7",
            None,
        )
    }
    fn written_virtualbox() -> RawAdapter {
        adapter(
            "Ethernet 3",
            "VirtualBox Host-Only Ethernet Adapter",
            19,
            6,
            "192.168.56.1",
            None,
        )
    }
    fn written_vmware() -> RawAdapter {
        adapter(
            "VMware Network Adapter VMnet8",
            "VMware Virtual Ethernet Adapter for VMnet8",
            20,
            6,
            "192.168.126.1",
            None,
        )
    }
    // The only card of a virtual machine (a GitHub runner): a network of that machine, not of its host.
    fn written_virtual_machine_card() -> RawAdapter {
        adapter(
            "Ethernet",
            "Microsoft Hyper-V Network Adapter",
            9,
            6,
            "10.1.0.4",
            Some("10.1.0.1"),
        )
    }
    // The host's own LAN after an external Hyper-V switch took over the card's address.
    fn written_external_switch() -> RawAdapter {
        adapter(
            "vEthernet (Extern)",
            "Hyper-V Virtual Ethernet Adapter #3",
            27,
            6,
            "192.168.2.60",
            Some("192.168.2.1"),
        )
    }
    fn written_openvpn_tap() -> RawAdapter {
        adapter(
            "Ethernet 4",
            "TAP-Windows Adapter V9",
            11,
            6,
            "10.8.0.6",
            Some("10.8.0.5"),
        )
    }

    #[test]
    fn the_card_of_a_virtual_machine_stays_a_card_even_without_a_gateway() {
        let card = adapter(
            "Ethernet",
            "Microsoft Hyper-V Network Adapter",
            9,
            6,
            "10.1.0.4",
            None,
        );

        assert_eq!(classify(&card), AdapterKind::NoGateway);
        assert_eq!(classify(&written_virtual_machine_card()), AdapterKind::Home);
    }

    #[test]
    fn a_lan_or_wlan_card_with_a_gateway_is_the_home_network() {
        for card in [captured_ethernet(), written_wlan()] {
            assert_eq!(classify(&card), AdapterKind::Home, "{}", card.name);
        }
    }

    #[test]
    fn the_adapters_of_hyper_v_wsl_virtualbox_and_vmware_are_virtual() {
        for card in [
            captured_hyper_v_default_switch(),
            captured_wsl(),
            written_virtualbox(),
            written_vmware(),
        ] {
            assert_eq!(classify(&card), AdapterKind::Virtual, "{}", card.name);
        }
    }

    #[test]
    fn an_external_hyper_v_switch_with_a_gateway_is_the_home_network() {
        assert_eq!(classify(&written_external_switch()), AdapterKind::Home);
    }

    #[test]
    fn tailscale_wireguard_and_openvpn_are_vpns() {
        for card in [
            captured_tailscale(),
            written_wireguard(),
            written_openvpn_tap(),
        ] {
            assert_eq!(classify(&card), AdapterKind::Vpn, "{}", card.name);
        }
    }

    #[test]
    fn a_card_without_a_gateway_is_neither_home_nor_virtual() {
        assert_eq!(
            classify(&written_cable_without_router()),
            AdapterKind::NoGateway
        );
    }

    #[test]
    fn the_card_of_a_virtual_machine_is_that_machines_lan() {
        assert_eq!(classify(&written_virtual_machine_card()), AdapterKind::Home);
    }

    #[test]
    fn a_tunnel_type_is_a_vpn_whatever_it_is_called_and_an_unknown_type_follows_its_gateway() {
        let tunnel = adapter("Verbindung", "Firmenzugang", 40, 131, "10.9.0.2", None);
        let unknown_with_gateway = adapter("Netz", "Gerät", 41, 53, "10.9.0.3", Some("10.9.0.1"));
        let unknown_without = adapter("Netz", "Gerät", 42, 53, "10.9.0.4", None);

        assert_eq!(classify(&tunnel), AdapterKind::Vpn);
        assert_eq!(classify(&unknown_with_gateway), AdapterKind::Vpn);
        assert_eq!(classify(&unknown_without), AdapterKind::Virtual);
    }

    #[test]
    fn the_offer_lists_the_home_network_first_and_drops_adapters_without_an_address_of_their_own() {
        let raw = [
            captured_hyper_v_default_switch(),
            captured_tailscale(),
            written_wireguard(),
            captured_ethernet(),
            captured_wsl(),
        ];

        let kinds: Vec<(String, AdapterKind)> = offered(&raw, &[])
            .into_iter()
            .map(|adapter| (adapter.name, adapter.kind))
            .collect();

        assert_eq!(
            kinds,
            [
                ("Ethernet".to_owned(), AdapterKind::Home),
                ("wg0".to_owned(), AdapterKind::Vpn),
                (
                    "vEthernet (Default Switch)".to_owned(),
                    AdapterKind::Virtual
                ),
                (
                    "vEthernet (WSL (Hyper-V firewall))".to_owned(),
                    AdapterKind::Virtual
                ),
            ]
        );
    }

    #[test]
    fn the_profile_of_a_network_is_found_by_the_interface_index() {
        let raw = [captured_ethernet(), written_wlan()];
        let profiles = [
            ConnectionProfile {
                index: 8,
                category: NetworkProfile::Public,
            },
            ConnectionProfile {
                index: 12,
                category: NetworkProfile::Private,
            },
        ];

        let adapters = offered(&raw, &profiles);

        assert_eq!(adapters[0].profile, Some(NetworkProfile::Public));
        assert_eq!(adapters[1].profile, Some(NetworkProfile::Private));
        assert_eq!(home_profile(&adapters), Some(NetworkProfile::Public));
    }

    #[test]
    fn a_pc_without_a_home_network_has_no_home_profile() {
        let adapters = offered(&[captured_wsl()], &[]);

        assert_eq!(home_profile(&adapters), None);
    }

    #[test]
    fn the_profile_names_of_windows_are_read() {
        let profiles: Vec<ConnectionProfile> = serde_json::from_str(
            r#"[{"index":8,"category":"Public"},{"index":7,"category":"Private"},{"index":3,"category":"DomainAuthenticated"}]"#,
        )
        .unwrap();

        let categories: Vec<NetworkProfile> =
            profiles.iter().map(|profile| profile.category).collect();
        assert_eq!(
            categories,
            [
                NetworkProfile::Public,
                NetworkProfile::Private,
                NetworkProfile::Domain
            ]
        );
    }
}
