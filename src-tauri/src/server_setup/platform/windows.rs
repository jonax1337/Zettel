use std::ffi::{c_void, OsString};
use std::mem::size_of;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::os::windows::ffi::OsStringExt;
use std::os::windows::process::CommandExt;
use std::path::{Component, Path, PathBuf, Prefix};
use std::process::{Command, Stdio};
use std::sync::atomic::AtomicBool;

use windows::core::{w, HRESULT, PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    CloseHandle, LocalFree, ERROR_BUFFER_OVERFLOW, ERROR_CANCELLED, ERROR_FILE_NOT_FOUND,
    ERROR_NO_MORE_ITEMS, ERROR_SUCCESS, HANDLE, HLOCAL, WAIT_EVENT, WAIT_OBJECT_0, WAIT_TIMEOUT,
};
use windows::Win32::NetworkManagement::IpHelper::{
    GetAdaptersAddresses, GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_SKIP_ANYCAST,
    GAA_FLAG_SKIP_DNS_SERVER, GAA_FLAG_SKIP_MULTICAST, IP_ADAPTER_ADDRESSES_LH,
    IP_ADAPTER_GATEWAY_ADDRESS_LH, IP_ADAPTER_UNICAST_ADDRESS_LH,
};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
use windows::Win32::Networking::WinSock::{
    AF_INET, AF_INET6, AF_UNSPEC, SOCKADDR_IN, SOCKADDR_IN6, SOCKET_ADDRESS,
};
use windows::Win32::Security::Authorization::ConvertSidToStringSidW;
use windows::Win32::Security::{
    GetTokenInformation, TokenUser, TOKEN_INFORMATION_CLASS, TOKEN_QUERY, TOKEN_USER,
};
use windows::Win32::Storage::FileSystem::GetDriveTypeW;
use windows::Win32::System::Registry::{
    RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER,
    KEY_ENUMERATE_SUB_KEYS, KEY_QUERY_VALUE, RRF_RT_REG_SZ,
};
use windows::Win32::System::SystemInformation::GetSystemDirectoryW;
use windows::Win32::System::Threading::{
    GetCurrentProcess, GetExitCodeProcess, OpenProcessToken, WaitForSingleObject, INFINITE,
};
use windows::Win32::System::WindowsProgramming::{DRIVE_FIXED, DRIVE_REMOTE, DRIVE_REMOVABLE};
use windows::Win32::UI::Shell::{
    ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
};
use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;

#[cfg(test)]
pub use super::acl::set_owner;
pub use super::acl::{check_parents, create_protected_folder, read_trusted, restrict_folder};
use super::{Elevated, InFlight};
use crate::server_setup::adapters::RawAdapter;
use crate::server_setup::folder::DriveKind;
use crate::server_setup::script;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Whether an elevated step is at work: from before its prompt until its process has ended.
static ELEVATED_IN_FLIGHT: AtomicBool = AtomicBool::new(false);
/// How long an elevated command is waited for once it runs. `ShellExecuteExW` does not return before the
/// prompt is answered, so the time the user takes at the prompt does not count.
const ELEVATED_TIMEOUT_MS: u32 = 5 * 60 * 1000;
const FIRST_ADAPTER_BUFFER: u32 = 16 * 1024;
const ADAPTER_ATTEMPTS: usize = 4;
const SYSTEM_DIRECTORY_CAPACITY: usize = 260;
/// Where OneDrive lists what it syncs, in the registry of the user: one key for each account and each
/// synchronized library of SharePoint or Teams, with the folder it is mounted at in `MountPoint`.
const ONEDRIVE_PROVIDERS_KEY: &str = r"Software\SyncEngines\Providers\OneDrive";
const MOUNT_POINT_VALUE: &str = "MountPoint";
/// A name of a registry key has at most 255 characters.
const KEY_NAME_CAPACITY: usize = 256;

pub const CANCELLED: &str =
    "Die Bestätigung der Benutzerkontensteuerung wurde abgebrochen. Firewall-Regel und Aufgabe wurden nicht angelegt; Ordner, die dafür neu angelegt wurden, sind wieder entfernt.";

fn windows_error(what: &str, error: &windows::core::Error) -> String {
    format!("{what}: {error}")
}

/// `powershell.exe` of the system folder, by the path Windows names it; not the first one on a PATH.
pub fn powershell_path() -> Result<PathBuf, String> {
    let mut buffer = [0u16; SYSTEM_DIRECTORY_CAPACITY];
    let length = unsafe { GetSystemDirectoryW(Some(&mut buffer)) } as usize;
    if length == 0 || length >= buffer.len() {
        return Err("Der Systemordner von Windows ist nicht zu ermitteln.".to_owned());
    }
    Ok(PathBuf::from(OsString::from_wide(&buffer[..length]))
        .join(r"WindowsPowerShell\v1.0\powershell.exe"))
}

pub fn raw_adapters() -> Result<Vec<RawAdapter>, String> {
    let flags = GAA_FLAG_INCLUDE_GATEWAYS
        | GAA_FLAG_SKIP_ANYCAST
        | GAA_FLAG_SKIP_MULTICAST
        | GAA_FLAG_SKIP_DNS_SERVER;
    let mut size = FIRST_ADAPTER_BUFFER;
    for _ in 0..ADAPTER_ATTEMPTS {
        // u64 units: the buffer holds structures that want 8-byte alignment.
        let mut buffer = vec![0u64; (size as usize).div_ceil(size_of::<u64>())];
        let first = buffer.as_mut_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>();
        let code = unsafe {
            GetAdaptersAddresses(u32::from(AF_UNSPEC.0), flags, None, Some(first), &mut size)
        };
        if code == ERROR_BUFFER_OVERFLOW.0 {
            continue;
        }
        if code != ERROR_SUCCESS.0 {
            return Err(format!(
                "Die Netzwerkadapter lassen sich nicht lesen (Fehler {code})."
            ));
        }
        // SAFETY: the call filled `buffer`, which lives until the walk is done.
        return Ok(unsafe { adapters_from(first) });
    }
    Err("Die Netzwerkadapter lassen sich nicht lesen: Die Liste ändert sich ständig.".to_owned())
}

/// SAFETY: `first` is the head of a list `GetAdaptersAddresses` wrote into a buffer that is still alive.
unsafe fn adapters_from(first: *const IP_ADAPTER_ADDRESSES_LH) -> Vec<RawAdapter> {
    let mut adapters = Vec::new();
    let mut current = first;
    while let Some(adapter) = unsafe { current.as_ref() } {
        if adapter.OperStatus == IfOperStatusUp {
            adapters.push(RawAdapter {
                name: unsafe { text_of(adapter.FriendlyName) },
                description: unsafe { text_of(adapter.Description) },
                if_index: unsafe { adapter.Anonymous1.Anonymous.IfIndex },
                if_type: adapter.IfType,
                ipv4: unsafe { unicast_ipv4(adapter.FirstUnicastAddress) },
                gateway: unsafe { first_gateway(adapter.FirstGatewayAddress) },
            });
        }
        current = adapter.Next;
    }
    adapters
}

unsafe fn text_of(text: PWSTR) -> String {
    if text.is_null() {
        return String::new();
    }
    unsafe { text.to_string() }.unwrap_or_default()
}

unsafe fn unicast_ipv4(first: *const IP_ADAPTER_UNICAST_ADDRESS_LH) -> Vec<Ipv4Addr> {
    let mut addresses = Vec::new();
    let mut current = first;
    while let Some(entry) = unsafe { current.as_ref() } {
        if let Some(IpAddr::V4(address)) = unsafe { ip_of(&entry.Address) } {
            addresses.push(address);
        }
        current = entry.Next;
    }
    addresses
}

unsafe fn first_gateway(first: *const IP_ADAPTER_GATEWAY_ADDRESS_LH) -> Option<IpAddr> {
    let mut current = first;
    let mut found = None;
    while let Some(entry) = unsafe { current.as_ref() } {
        // An IPv4 gateway is the one a phone's route goes through; an IPv6 one counts when there is none.
        match unsafe { ip_of(&entry.Address) } {
            Some(address @ IpAddr::V4(_)) => return Some(address),
            Some(address) => found = found.or(Some(address)),
            None => {}
        }
        current = entry.Next;
    }
    found
}

unsafe fn ip_of(address: &SOCKET_ADDRESS) -> Option<IpAddr> {
    let family = unsafe { address.lpSockaddr.as_ref() }?.sa_family;
    if family == AF_INET {
        let v4 = unsafe { &*address.lpSockaddr.cast::<SOCKADDR_IN>() };
        Some(IpAddr::V4(Ipv4Addr::from(
            unsafe { v4.sin_addr.S_un.S_addr }.to_ne_bytes(),
        )))
    } else if family == AF_INET6 {
        let v6 = unsafe { &*address.lpSockaddr.cast::<SOCKADDR_IN6>() };
        Some(IpAddr::V6(Ipv6Addr::from(unsafe { v6.sin6_addr.u.Byte })))
    } else {
        None
    }
}

pub fn drive_kind(path: &Path) -> DriveKind {
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return DriveKind::Other;
    };
    let Prefix::Disk(letter) = prefix.kind() else {
        return DriveKind::Other;
    };
    let root: Vec<u16> = format!("{}:\\", char::from(letter))
        .encode_utf16()
        .chain(Some(0))
        .collect();
    match unsafe { GetDriveTypeW(PCWSTR(root.as_ptr())) } {
        DRIVE_FIXED => DriveKind::Fixed,
        DRIVE_REMOVABLE => DriveKind::Removable,
        DRIVE_REMOTE => DriveKind::Remote,
        _ => DriveKind::Other,
    }
}

/// A key of the registry, closed on drop.
struct Key(HKEY);

impl Drop for Key {
    fn drop(&mut self) {
        let _ = unsafe { RegCloseKey(self.0) };
    }
}

/// The folders OneDrive has mounted for this user (personal, business, synchronized libraries of
/// SharePoint and Teams). No key is no OneDrive.
pub fn sync_roots() -> Result<Vec<PathBuf>, String> {
    mount_points_below(HKEY_CURRENT_USER, ONEDRIVE_PROVIDERS_KEY)
}

/// `MountPoint` of every key below `parent`.
fn mount_points_below(root: HKEY, parent: &str) -> Result<Vec<PathBuf>, String> {
    let parent = wide(std::ffi::OsStr::new(parent));
    let mut opened = HKEY::default();
    let code = unsafe {
        RegOpenKeyExW(
            root,
            PCWSTR(parent.as_ptr()),
            None,
            KEY_ENUMERATE_SUB_KEYS | KEY_QUERY_VALUE,
            &mut opened,
        )
    };
    if code == ERROR_FILE_NOT_FOUND {
        return Ok(Vec::new());
    }
    registry_result("Die Ordner von OneDrive sind nicht zu lesen", code)?;
    let key = Key(opened);
    let mut mount_points = Vec::new();
    for index in 0.. {
        let mut name = [0u16; KEY_NAME_CAPACITY];
        let mut length = name.len() as u32;
        let code = unsafe {
            RegEnumKeyExW(
                key.0,
                index,
                Some(PWSTR(name.as_mut_ptr())),
                &mut length,
                None,
                None,
                None,
                None,
            )
        };
        if code == ERROR_NO_MORE_ITEMS {
            break;
        }
        registry_result("Die Ordner von OneDrive sind nicht zu lesen", code)?;
        mount_points.extend(mount_point_of(&key, &name[..length as usize])?);
    }
    Ok(mount_points)
}

fn registry_result(
    what: &str,
    code: windows::Win32::Foundation::WIN32_ERROR,
) -> Result<(), String> {
    if code == ERROR_SUCCESS {
        Ok(())
    } else {
        Err(format!("{what} (Fehler {}).", code.0))
    }
}

/// `MountPoint` of the key `name` below `key`; none when it has none or an empty one.
fn mount_point_of(key: &Key, name: &[u16]) -> Result<Option<PathBuf>, String> {
    let subkey: Vec<u16> = name.iter().copied().chain(Some(0)).collect();
    let value = wide(std::ffi::OsStr::new(MOUNT_POINT_VALUE));
    let read = |data: Option<*mut c_void>, size: &mut u32| unsafe {
        RegGetValueW(
            key.0,
            PCWSTR(subkey.as_ptr()),
            PCWSTR(value.as_ptr()),
            RRF_RT_REG_SZ,
            None,
            data,
            Some(size),
        )
    };
    let mut size = 0u32;
    let code = read(None, &mut size);
    if code == ERROR_FILE_NOT_FOUND {
        return Ok(None);
    }
    registry_result("Die Ordner von OneDrive sind nicht zu lesen", code)?;
    let mut buffer = vec![0u16; (size as usize).div_ceil(size_of::<u16>())];
    registry_result(
        "Die Ordner von OneDrive sind nicht zu lesen",
        read(Some(buffer.as_mut_ptr().cast::<c_void>()), &mut size),
    )?;
    let units = buffer
        .iter()
        .position(|unit| *unit == 0)
        .unwrap_or(buffer.len());
    Ok(Some(PathBuf::from(OsString::from_wide(&buffer[..units])))
        .filter(|path| !path.as_os_str().is_empty()))
}

/// A handle the system gave out, closed on drop: the token of this process, or a process we started.
struct Handle(HANDLE);

// SAFETY: a handle of the kernel names an object of the system, not memory of a thread, and may be used and
// closed from another one (the wait for a step that outran its time runs on a thread of its own).
unsafe impl Send for Handle {}

impl Handle {
    fn of_this_process_token() -> Result<Self, String> {
        let mut handle = HANDLE::default();
        unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut handle) }
            .map_err(|e| windows_error("Das Zugriffstoken ist nicht lesbar", &e))?;
        Ok(Self(handle))
    }

    /// What `GetTokenInformation` writes for `class`, in 8-byte units.
    fn information(&self, class: TOKEN_INFORMATION_CLASS) -> Result<Vec<u64>, String> {
        let mut length = 0u32;
        // The first call only asks for the size and fails for that very reason.
        let _ = unsafe { GetTokenInformation(self.0, class, None, 0, &mut length) };
        let mut buffer = vec![0u64; (length as usize).div_ceil(size_of::<u64>()).max(1)];
        unsafe {
            GetTokenInformation(
                self.0,
                class,
                Some(buffer.as_mut_ptr().cast::<c_void>()),
                length,
                &mut length,
            )
        }
        .map_err(|e| windows_error("Das Zugriffstoken ist nicht lesbar", &e))?;
        Ok(buffer)
    }

    fn sid_text(&self) -> Result<String, String> {
        let buffer = self.information(TokenUser)?;
        // SAFETY: the buffer holds a TOKEN_USER that `GetTokenInformation` just wrote.
        let user = unsafe { &*buffer.as_ptr().cast::<TOKEN_USER>() };
        let mut text = PWSTR::null();
        unsafe { ConvertSidToStringSidW(user.User.Sid, &mut text) }
            .map_err(|e| windows_error("Die Kennung des Benutzers ist nicht lesbar", &e))?;
        let sid = unsafe { text_of(text) };
        // The text is allocated by the system and ours to free.
        unsafe { LocalFree(Some(HLOCAL(text.0.cast()))) };
        Ok(sid)
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

/// The SID of the user who runs the app, as text.
pub fn current_user_sid() -> Result<String, String> {
    Handle::of_this_process_token()?.sid_text()
}

pub(super) fn wide(text: &std::ffi::OsStr) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    text.encode_wide().chain(Some(0)).collect()
}

/// Runs `script` in an elevated PowerShell behind the prompt of the User Account Control, waits for
/// it and returns how it ended. The prompt asks the user, or another administrator, and may be
/// cancelled ([CANCELLED]); a command that takes longer than [ELEVATED_TIMEOUT_MS] after the prompt
/// is [Elevated::Unfinished]: it is not stopped and may still finish.
pub fn run_elevated(script: &str) -> Result<Elevated, String> {
    let in_flight = InFlight::take(&ELEVATED_IN_FLIGHT)?;
    let file = wide(powershell_path()?.as_os_str());
    let parameters = wide(std::ffi::OsStr::new(&script::command_line(script)));
    let mut info = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(file.as_ptr()),
        lpParameters: PCWSTR(parameters.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };
    unsafe { ShellExecuteExW(&mut info) }.map_err(|e| {
        if e.code() == HRESULT::from_win32(ERROR_CANCELLED.0) {
            CANCELLED.to_owned()
        } else {
            windows_error("Der erhöhte Schritt lässt sich nicht starten", &e)
        }
    })?;
    let process = Handle(info.hProcess);
    let waited = unsafe { WaitForSingleObject(process.0, ELEVATED_TIMEOUT_MS) };
    let outcome = elevated_after_wait(waited, windows::core::Error::from_thread, || {
        let mut code = 0u32;
        unsafe { GetExitCodeProcess(process.0, &mut code) }.map_err(|e| {
            windows_error("Das Ergebnis des erhöhten Schritts ist nicht lesbar", &e)
        })?;
        Ok(code)
    });
    if outcome == Elevated::Unfinished {
        hold_until_it_ends(process, in_flight);
    }
    Ok(outcome)
}

/// Keeps `in_flight` until `process` has ended: the app stopped waiting for it, it did not stop it.
fn hold_until_it_ends(process: Handle, in_flight: InFlight) {
    std::thread::spawn(move || {
        unsafe { WaitForSingleObject(process.0, INFINITE) };
        drop(process);
        drop(in_flight);
    });
}

/// How the elevated command stands after `WaitForSingleObject`: only a signalled process has an exit code
/// to read. A timeout leaves it running, and a failed wait (or an exit code that cannot be read) says nothing
/// about it, which is not the same as it having failed: the caller must not undo what it may have done.
fn elevated_after_wait(
    waited: WAIT_EVENT,
    failure: impl FnOnce() -> windows::core::Error,
    exit_code: impl FnOnce() -> Result<u32, String>,
) -> Elevated {
    if waited == WAIT_OBJECT_0 {
        exit_code().map_or_else(Elevated::Lost, Elevated::Exited)
    } else if waited == WAIT_TIMEOUT {
        Elevated::Unfinished
    } else {
        Elevated::Lost(windows_error(
            "Das Warten auf den erhöhten Schritt ist fehlgeschlagen",
            &failure(),
        ))
    }
}

fn powershell(script: &str) -> Result<Command, String> {
    let mut command = Command::new(powershell_path()?);
    command
        .args(script::POWERSHELL_FLAGS)
        .arg(script::encoded_command(script))
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);
    Ok(command)
}

/// Runs `script` in a PowerShell of the user without elevation and returns what it printed.
pub fn read_script(script: &str) -> Result<String, String> {
    let output = powershell(script)?
        .output()
        .map_err(|e| format!("PowerShell lässt sich nicht starten: {e}"))?;
    let printed = String::from_utf8_lossy(&output.stdout).into_owned();
    if output.status.success() {
        Ok(printed)
    } else {
        Err(format!(
            "PowerShell meldet einen Fehler: {} {printed}",
            String::from_utf8_lossy(&output.stderr)
        ))
    }
}

/// Asks the running server to end (`zettel-server stop --setup-file`) and waits until it has.
pub fn stop_server(executable: &Path, setup_file: &Path) -> Result<(), String> {
    let output = Command::new(executable)
        .arg("stop")
        .arg("--setup-file")
        .arg(setup_file)
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("zettel-server lässt sich nicht starten: {e}"))?;
    if output.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).into_owned())
    }
}

/// What a test run does where the process is already elevated (the runner of the setup workflow):
/// the command runs in a PowerShell of its own, without the prompt, and its output is shown.
#[cfg(test)]
pub fn run_in_elevated_process(script: &str) -> Result<Elevated, String> {
    let output = powershell(script)?
        .output()
        .map_err(|e| format!("PowerShell lässt sich nicht starten: {e}"))?;
    println!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    output
        .status
        .code()
        .and_then(|code| u32::try_from(code).ok())
        .map(Elevated::Exited)
        .ok_or_else(|| "PowerShell endete ohne Exitcode.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_adapters_of_this_pc_are_read_and_have_names_and_addresses() {
        let adapters = raw_adapters().unwrap();

        assert!(adapters.iter().all(|adapter| !adapter.name.is_empty()));
        assert!(adapters.iter().all(|adapter| adapter.if_index > 0));
        assert!(adapters.iter().any(|adapter| !adapter.ipv4.is_empty()));
    }

    /// A key of its own below HKCU that looks like the one of OneDrive, removed again at the end.
    struct TestKey(String);

    impl TestKey {
        /// One key for each test: the tests run side by side in one process, and the end of one deletes its key.
        fn new(test: &str) -> Self {
            Self(format!(
                r"Software\Zettel-Test-{}-{test}",
                std::process::id()
            ))
        }

        fn add(&self, below: &str, value: Option<&str>) {
            let mut command = Command::new("reg");
            command.arg("add").arg(format!(r"HKCU\{}\{below}", self.0));
            if let Some(value) = value {
                command.args(["/v", MOUNT_POINT_VALUE, "/t", "REG_SZ", "/d", value]);
            }
            assert!(command.arg("/f").output().unwrap().status.success());
        }
    }

    impl Drop for TestKey {
        fn drop(&mut self) {
            let _ = Command::new("reg")
                .args(["delete", &format!(r"HKCU\{}", self.0), "/f"])
                .output();
        }
    }

    #[test]
    fn the_mount_points_of_the_providers_are_read_and_those_without_one_are_left_out() {
        let key = TestKey::new("providers");
        key.add(r"OneDrive\Personal", Some(r"C:\Users\Jonas\OneDrive"));
        key.add(
            r"OneDrive\Business1",
            Some(r"C:\Users\Jonas\OneDrive - Müller GmbH"),
        );
        key.add(r"OneDrive\TeamSite", Some("D:\\Sync\\Team \u{4e2d}"));
        key.add(r"OneDrive\NoMountPoint", None);
        key.add(r"OneDrive\Empty", Some(""));

        let mut found =
            mount_points_below(HKEY_CURRENT_USER, &format!(r"{}\OneDrive", key.0)).unwrap();
        found.sort();

        assert_eq!(
            found,
            [
                PathBuf::from(r"C:\Users\Jonas\OneDrive"),
                PathBuf::from(r"C:\Users\Jonas\OneDrive - Müller GmbH"),
                PathBuf::from("D:\\Sync\\Team \u{4e2d}"),
            ]
        );
    }

    #[test]
    fn no_key_is_no_mount_point_and_this_pcs_own_key_reads_without_an_error() {
        let key = TestKey::new("no-key");

        assert_eq!(
            mount_points_below(HKEY_CURRENT_USER, &format!(r"{}\OneDrive", key.0)),
            Ok(vec![])
        );
        sync_roots().unwrap();
    }

    #[test]
    fn only_a_process_that_ended_has_an_exit_code_and_a_failed_wait_is_not_an_exit() {
        use windows::Win32::Foundation::{WAIT_ABANDONED_0, WAIT_FAILED};

        let failure = || windows::core::Error::from_hresult(HRESULT::from_win32(6));
        let code = |value: u32| move || Ok(value);
        let unreadable = || Err("kein Ergebnis".to_owned());
        let never = || -> Result<u32, String> { panic!("no exit code to read without a signal") };

        assert_eq!(
            elevated_after_wait(WAIT_OBJECT_0, failure, code(23)),
            Elevated::Exited(23)
        );
        assert_eq!(
            elevated_after_wait(WAIT_TIMEOUT, failure, never),
            Elevated::Unfinished
        );
        assert_eq!(
            elevated_after_wait(WAIT_OBJECT_0, failure, unreadable),
            Elevated::Lost("kein Ergebnis".to_owned())
        );
        for waited in [WAIT_FAILED, WAIT_ABANDONED_0] {
            let Elevated::Lost(message) = elevated_after_wait(waited, failure, never) else {
                panic!("{waited:?} is no exit");
            };
            assert!(message.contains("Das Warten"), "{message}");
        }
    }

    #[test]
    fn a_step_that_outran_its_time_keeps_the_lock_until_its_process_has_ended() {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::{DuplicateHandle, DUPLICATE_SAME_ACCESS};

        static FLAG: AtomicBool = AtomicBool::new(false);
        let mut child = Command::new(powershell_path().unwrap())
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Start-Sleep -Seconds 2",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .unwrap();
        let mut duplicate = HANDLE::default();
        unsafe {
            DuplicateHandle(
                GetCurrentProcess(),
                HANDLE(child.as_raw_handle()),
                GetCurrentProcess(),
                &mut duplicate,
                0,
                false,
                DUPLICATE_SAME_ACCESS,
            )
        }
        .unwrap();

        hold_until_it_ends(Handle(duplicate), InFlight::take(&FLAG).unwrap());

        assert!(InFlight::take(&FLAG).is_err(), "the process still runs");
        child.wait().unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while InFlight::take(&FLAG).is_err() {
            assert!(
                std::time::Instant::now() < deadline,
                "the lock is never let go"
            );
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }

    #[test]
    fn the_user_is_a_sid_the_script_accepts() {
        script::Sid::parse(&current_user_sid().unwrap()).unwrap();
    }

    #[test]
    fn the_drive_of_the_temp_folder_is_a_known_kind_and_a_relative_path_has_none() {
        assert_ne!(drive_kind(&std::env::temp_dir()), DriveKind::Remote);
        assert_eq!(drive_kind(Path::new("relativ")), DriveKind::Other);
        assert_eq!(drive_kind(Path::new(r"\\server\share\x")), DriveKind::Other);
    }

    #[test]
    fn powershell_is_the_one_of_the_system_folder() {
        let path = powershell_path().unwrap();

        assert!(path.is_file(), "{}", path.display());
        assert!(path.starts_with(std::env::var_os("SystemRoot").unwrap()));
    }

    #[test]
    fn a_script_without_elevation_answers_with_what_it_prints_and_a_failing_one_is_an_error() {
        assert_eq!(read_script("Write-Output 'hello'").unwrap().trim(), "hello");
        assert!(read_script("exit 3").is_err());
    }

    /// A harmless script whose command line is at least `length` characters long.
    fn padded_script(length: usize) -> String {
        let mut script = String::from("exit 7");
        while script::command_line(&script).len() < length {
            script = format!("# padding to the length of the real command\n{script}");
        }
        script
    }

    /// The longest command line the install can have gets through ShellExecute (the verb is "open" here:
    /// nothing is elevated; the workflow runs the same length with "runas").
    #[test]
    fn the_longest_install_command_line_runs_through_shell_execute() {
        let padded = padded_script(script::longest_install_command_line().len());
        let file = wide(powershell_path().unwrap().as_os_str());
        let parameters = wide(std::ffi::OsStr::new(&script::command_line(&padded)));
        let mut info = SHELLEXECUTEINFOW {
            cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC,
            lpVerb: w!("open"),
            lpFile: PCWSTR(file.as_ptr()),
            lpParameters: PCWSTR(parameters.as_ptr()),
            nShow: SW_HIDE.0,
            ..Default::default()
        };

        unsafe { ShellExecuteExW(&mut info) }.unwrap();
        let process = Handle(info.hProcess);
        unsafe { WaitForSingleObject(process.0, 60_000) };
        let mut code = 0u32;
        unsafe { GetExitCodeProcess(process.0, &mut code) }.unwrap();

        assert_eq!(code, 7);
    }

    /// Two elevated steps do not run side by side: the second is refused while the first is at work (on
    /// the runner, which already is elevated, no prompt appears). Run by windows-setup.yml.
    #[test]
    #[ignore = "starts an elevated process; run by windows-setup.yml"]
    fn a_second_elevated_step_is_refused_while_one_runs() {
        let first = std::thread::spawn(|| run_elevated("Start-Sleep -Seconds 6; exit 5"));
        std::thread::sleep(std::time::Duration::from_secs(2));

        let second = run_elevated("exit 6");

        assert_eq!(second, Err(super::super::ALREADY_RUNNING.to_owned()));
        assert_eq!(first.join().unwrap(), Ok(Elevated::Exited(5)));
        assert_eq!(run_elevated("exit 7"), Ok(Elevated::Exited(7)));
    }

    /// The same length through the real elevated path ("runas"): on the runner, which already is
    /// elevated, the prompt does not appear. Run by windows-setup.yml.
    #[test]
    #[ignore = "starts an elevated process; run by windows-setup.yml"]
    fn the_longest_install_command_line_runs_through_runas() {
        let padded = padded_script(script::longest_install_command_line().len());

        assert_eq!(run_elevated(&padded), Ok(Elevated::Exited(7)));
    }
}
