//! Who may touch the files of the server on this PC: the access rights of its data folder, and the check
//! of the owner of what the app reads from it (plan 6.5, 6.7).
//!
//! A folder made below the root of a drive inherits what the root grants, and on Windows that is "Modify" for
//! every authenticated user: another account of the PC could then change the database, the key of the
//! admin API in `state/admin.json`, or the TLS key. The data folder therefore gets rights of its own that
//! inherit nothing from above and grant full control to the user, the system and the administrators only.
//!
//! Every object is looked at and changed through a handle opened without following a link and without
//! sharing deletion, so that what was checked is what is changed. A refused folder is refused before the
//! first change: [restrict_folder] reads the whole tree first.

use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{self, Read};
use std::mem::size_of;
use std::os::windows::io::AsRawHandle;
use std::path::{Path, PathBuf};

use windows::core::{BOOL, HRESULT, PCWSTR, PWSTR};
use windows::Win32::Foundation::{
    CloseHandle, LocalFree, ERROR_ALREADY_EXISTS, E_FAIL, GENERIC_ALL, GENERIC_WRITE, HANDLE,
    HLOCAL,
};
use windows::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, GetSecurityInfo,
    SetSecurityInfo, SDDL_REVISION_1, SE_FILE_OBJECT,
};
use windows::Win32::Security::{
    AclSizeInformation, GetAce, GetAclInformation, GetSecurityDescriptorControl,
    GetSecurityDescriptorDacl, ACCESS_ALLOWED_ACE, ACE_HEADER, ACL, ACL_SIZE_INFORMATION,
    DACL_SECURITY_INFORMATION, INHERITED_ACE, INHERIT_ONLY_ACE, OBJECT_SECURITY_INFORMATION,
    OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
    SECURITY_ATTRIBUTES, SE_DACL_PROTECTED, UNPROTECTED_DACL_SECURITY_INFORMATION,
};
use windows::Win32::Storage::FileSystem::{
    CreateDirectoryW, CreateFileW, GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, DELETE,
    FILE_APPEND_DATA, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT, FILE_DELETE_CHILD,
    FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES,
    FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_WRITE_ATTRIBUTES, FILE_WRITE_DATA, FILE_WRITE_EA,
    OPEN_EXISTING, READ_CONTROL, WRITE_DAC, WRITE_OWNER,
};

use super::windows::{current_user_sid, wide};
use super::Untrusted;
use crate::server_setup::script::Sid;

const SYSTEM_SID: &str = "S-1-5-18";
const ADMINISTRATORS_SID: &str = "S-1-5-32-544";
/// A DACL without an entry of its own: what a file has when everything it may do comes from its folder.
const INHERITED_ONLY: &str = "D:";
/// What is needed to read the rights of an object and to replace its DACL.
const RIGHTS_ACCESS: u32 = READ_CONTROL.0 | WRITE_DAC.0 | FILE_READ_ATTRIBUTES.0;
/// What lets somebody change a file or what it says about itself: writing, deleting, and the rights to
/// change the rights or the owner (the generic forms count too, in case a mask was not mapped).
const CHANGING: u32 = FILE_WRITE_DATA.0
    | FILE_APPEND_DATA.0
    | FILE_WRITE_EA.0
    | FILE_WRITE_ATTRIBUTES.0
    | FILE_DELETE_CHILD.0
    | DELETE.0
    | WRITE_DAC.0
    | WRITE_OWNER.0
    | GENERIC_WRITE.0
    | GENERIC_ALL.0;

/// The rights of the data folder in SDDL: protected (`P`, nothing from the folder above), and full control
/// for the user, the system and the administrators, which everything below the folder inherits.
fn data_folder_rights(user: &Sid) -> String {
    format!(
        "D:P(A;OICI;FA;;;{})(A;OICI;FA;;;{SYSTEM_SID})(A;OICI;FA;;;{ADMINISTRATORS_SID})",
        user.as_str()
    )
}

/// Whether `sid` is the user, the system or the administrators.
fn is_trusted(sid: &str, user: &Sid) -> bool {
    [user.as_str(), SYSTEM_SID, ADMINISTRATORS_SID].contains(&sid)
}

/// A security descriptor the system allocated, freed on drop.
struct Allocated(PSECURITY_DESCRIPTOR);

impl Drop for Allocated {
    fn drop(&mut self) {
        if !self.0 .0.is_null() {
            unsafe { LocalFree(Some(HLOCAL(self.0 .0))) };
        }
    }
}

/// The DACL of the descriptor an SDDL text describes; the descriptor owns it. There always is one: a
/// descriptor without a DACL would give everyone access.
struct Dacl {
    acl: *const ACL,
    descriptor: Allocated,
}

impl Dacl {
    fn of(sddl: &str) -> windows::core::Result<Self> {
        let text = wide(OsStr::new(sddl));
        let mut descriptor = PSECURITY_DESCRIPTOR::default();
        unsafe {
            ConvertStringSecurityDescriptorToSecurityDescriptorW(
                PCWSTR(text.as_ptr()),
                SDDL_REVISION_1,
                &mut descriptor,
                None,
            )
        }?;
        let descriptor = Allocated(descriptor);
        let (mut present, mut defaulted) = (BOOL::default(), BOOL::default());
        let mut acl = std::ptr::null_mut();
        unsafe { GetSecurityDescriptorDacl(descriptor.0, &mut present, &mut acl, &mut defaulted) }?;
        if !present.as_bool() || acl.is_null() {
            return Err(windows::core::Error::new(
                E_FAIL,
                "the descriptor has no DACL",
            ));
        }
        Ok(Self { acl, descriptor })
    }
}

/// A file or folder opened without following a link and shared for reading and writing but not for
/// deletion or renaming: while it is held it cannot be replaced by something else. Closed on drop.
struct Opened(HANDLE);

impl Opened {
    fn open(path: &Path, access: u32) -> windows::core::Result<Self> {
        let name = wide(path.as_os_str());
        let handle = unsafe {
            CreateFileW(
                PCWSTR(name.as_ptr()),
                access,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                None,
            )
        }?;
        Ok(Self(handle))
    }

    /// The attributes of the object the handle names (a link is the link itself here).
    fn attributes(&self) -> windows::core::Result<u32> {
        let mut information = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(self.0, &mut information) }?;
        Ok(information.dwFileAttributes)
    }
}

impl Drop for Opened {
    fn drop(&mut self) {
        let _ = unsafe { CloseHandle(self.0) };
    }
}

/// One entry of a DACL.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Entry {
    sid: String,
    /// A grant (any kind of entry that is not a plain denial counts as one).
    allow: bool,
    mask: u32,
    inherited: bool,
    /// Only for what is below, not for the object itself.
    inherit_only: bool,
}

impl Entry {
    /// A grant to anyone but the user, the system and the administrators.
    fn is_foreign(&self, user: &Sid) -> bool {
        self.allow && !is_trusted(&self.sid, user)
    }
}

/// The owner and the DACL of an object.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Rights {
    owner: String,
    protected: bool,
    entries: Vec<Entry>,
}

impl Rights {
    fn read(object: HANDLE) -> Result<Self, String> {
        let (mut owner, mut acl, mut descriptor) = (
            PSID::default(),
            std::ptr::null_mut::<ACL>(),
            PSECURITY_DESCRIPTOR::default(),
        );
        unsafe {
            GetSecurityInfo(
                object,
                SE_FILE_OBJECT,
                OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
                Some(&mut owner),
                None,
                Some(&mut acl),
                None,
                Some(&mut descriptor),
            )
        }
        .ok()
        .map_err(|e| format!("Die Rechte einer Datei sind nicht lesbar: {e}"))?;
        let _descriptor = Allocated(descriptor);
        let (mut control, mut revision) = (0u16, 0u32);
        unsafe { GetSecurityDescriptorControl(descriptor, &mut control, &mut revision) }
            .map_err(|e| format!("Die Rechte einer Datei sind nicht lesbar: {e}"))?;
        Ok(Self {
            owner: sid_text(owner)?,
            protected: control & SE_DACL_PROTECTED.0 != 0,
            entries: entries_of(acl)?,
        })
    }

    /// Whether a grant to anyone but the three is in the DACL, whether it counts for the object itself or
    /// only for what is below.
    fn grants_to_others(&self, user: &Sid) -> bool {
        self.entries.iter().any(|entry| entry.is_foreign(user))
    }

    /// Whether somebody but the three may change the object (write it, delete it, change its rights or its
    /// owner). What an entry gives only to what is below the object does not count.
    fn others_may_change(&self, user: &Sid) -> bool {
        self.entries.iter().any(|entry| {
            entry.is_foreign(user) && !entry.inherit_only && entry.mask & CHANGING != 0
        })
    }
}

/// An ACE type whose layout is header, mask, SID: allowed, denied, and their forms with a condition.
fn has_plain_layout(ace_type: u8) -> bool {
    matches!(ace_type, 0 | 1 | 9 | 10)
}

fn entries_of(acl: *const ACL) -> Result<Vec<Entry>, String> {
    // No DACL at all gives everyone every access.
    if acl.is_null() {
        return Ok(vec![Entry {
            sid: "S-1-1-0".to_owned(),
            allow: true,
            mask: u32::MAX,
            inherited: false,
            inherit_only: false,
        }]);
    }
    let unreadable =
        |e: windows::core::Error| format!("Die Rechte einer Datei sind nicht lesbar: {e}");
    let mut size = ACL_SIZE_INFORMATION::default();
    unsafe {
        GetAclInformation(
            acl,
            std::ptr::from_mut(&mut size).cast(),
            size_of::<ACL_SIZE_INFORMATION>() as u32,
            AclSizeInformation,
        )
    }
    .map_err(unreadable)?;
    (0..size.AceCount)
        .map(|index| {
            let mut entry = std::ptr::null_mut::<std::ffi::c_void>();
            unsafe { GetAce(acl, index, &mut entry) }.map_err(unreadable)?;
            // SAFETY: `GetAce` pointed at an entry of the DACL, which the caller's descriptor keeps alive.
            let header = unsafe { &*entry.cast::<ACE_HEADER>() };
            let (sid, allow, mask) = if has_plain_layout(header.AceType) {
                let grant = unsafe { &*entry.cast::<ACCESS_ALLOWED_ACE>() };
                let sid = PSID(std::ptr::from_ref(&grant.SidStart).cast_mut().cast());
                (
                    sid_text(sid)?,
                    header.AceType != 1 && header.AceType != 10,
                    grant.Mask,
                )
            } else {
                // A kind of entry that is not known here counts as a grant of everything.
                ("unknown".to_owned(), true, u32::MAX)
            };
            Ok(Entry {
                sid,
                allow,
                mask,
                inherited: header.AceFlags & INHERITED_ACE.0 as u8 != 0,
                inherit_only: header.AceFlags & INHERIT_ONLY_ACE.0 as u8 != 0,
            })
        })
        .collect()
}

fn sid_text(sid: PSID) -> Result<String, String> {
    let mut text = PWSTR::null();
    unsafe { ConvertSidToStringSidW(sid, &mut text) }
        .map_err(|e| format!("Die Kennung eines Besitzers ist nicht lesbar: {e}"))?;
    let sid = unsafe { text.to_string() }.unwrap_or_default();
    unsafe { LocalFree(Some(HLOCAL(text.0.cast()))) };
    Ok(sid)
}

fn not_yours(path: &Path, why: &str) -> String {
    format!(
        "Zettel kann den Zugriff auf {} nicht auf dich, das System und die Administratoren beschränken ({why}). Die Daten des Servers dürfen nur in einem Ordner liegen, den sonst niemand erreicht. Bitte wähle einen Ordner, den du selbst angelegt hast.",
        path.display()
    )
}

fn linked(path: &Path) -> String {
    format!(
        "In diesem Ordner liegt eine Verknüpfung ({}). Zettel richtet keinen Datenordner ein, in dem eine Verknüpfung (Junction oder symbolischer Link) liegt: Rechte und Server träfen sonst Ordner außerhalb. Bitte entferne die Verknüpfung oder wähle einen anderen Ordner.",
        path.display()
    )
}

/// The object at `path`, opened for its rights, when it is no link and the user, the system or the
/// administrators own it; with what it is (a folder or not) and its rights. Everything is read from the
/// one handle that the caller changes the rights through.
fn inspect(path: &Path, user: &Sid) -> Result<(Opened, bool, Rights), String> {
    let opened = Opened::open(path, RIGHTS_ACCESS).map_err(|e| not_yours(path, &e.to_string()))?;
    let attributes = opened
        .attributes()
        .map_err(|e| not_yours(path, &e.to_string()))?;
    if attributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
        return Err(linked(path));
    }
    let rights = Rights::read(opened.0).map_err(|why| not_yours(path, &why))?;
    if !is_trusted(&rights.owner, user) {
        return Err(not_yours(
            path,
            &format!("{} gehört dem Benutzer {}", path.display(), rights.owner),
        ));
    }
    Ok((opened, attributes & FILE_ATTRIBUTE_DIRECTORY.0 != 0, rights))
}

/// Replaces the DACL of `path` (a folder or a file) by the one `sddl` describes, on the handle that
/// checked it. `protection` is `PROTECTED_DACL_SECURITY_INFORMATION` to cut what the folder above grants
/// or `UNPROTECTED_DACL_SECURITY_INFORMATION` to take it in again.
fn set_rights(
    path: &Path,
    sddl: &str,
    protection: OBJECT_SECURITY_INFORMATION,
    user: &Sid,
) -> Result<(), String> {
    let dacl = Dacl::of(sddl).map_err(|e| not_yours(path, &e.to_string()))?;
    let (opened, _, _) = inspect(path, user)?;
    unsafe {
        SetSecurityInfo(
            opened.0,
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | protection,
            None,
            None,
            Some(dacl.acl),
            None,
        )
    }
    .ok()
    .map_err(|e| not_yours(path, &e.to_string()))
}

/// What has to be reset by hand: the folders and files whose own rights give something to others and that
/// the inheritance does not take care of. What only inherits a grant loses it when the folder above has its
/// new rights; a protected folder or file that has no grant to others is left as it is (the server narrows
/// its own folders to the user and the system, and that stays).
fn needs_reset(rights: &Rights, user: &Sid) -> bool {
    if rights.protected {
        rights.grants_to_others(user)
    } else {
        rights
            .entries
            .iter()
            .any(|entry| !entry.inherited && entry.is_foreign(user))
    }
}

/// Looks at everything in `folder` without changing anything: a link or an object of another owner or
/// one whose rights the user may not change refuses the folder. Returns what needs a reset, parents first.
fn audit(folder: &Path, user: &Sid, reset: &mut Vec<PathBuf>) -> Result<(), String> {
    let unreadable = |e: io::Error| {
        format!(
            "Der Ordner {} lässt sich nicht lesen: {e}",
            folder.display()
        )
    };
    for entry in fs::read_dir(folder).map_err(unreadable)? {
        let path = entry.map_err(unreadable)?.path();
        let (opened, is_folder, rights) = inspect(&path, user)?;
        drop(opened);
        if needs_reset(&rights, user) {
            reset.push(path.clone());
        }
        if is_folder {
            audit(&path, user, reset)?;
        }
    }
    Ok(())
}

/// Gives `folder` the rights of a data folder (protected, the user, the system and the administrators)
/// and takes every other grant out of what is in it. The folder, and everything in it, is looked at first
/// and a refusal leaves all as it was: a link inside, an owner other than the three, or rights the user
/// may not change. Everything the folder holds then inherits from it; only what has a grant of its own
/// for others is reset by hand. A link is never followed. The folder is taken as it is named: the folder
/// check refuses a link in its path.
pub fn restrict_folder(folder: &Path, user: &Sid) -> Result<(), String> {
    let (opened, is_folder, _) = inspect(folder, user)?;
    drop(opened);
    if !is_folder {
        return Err(not_yours(folder, "es ist kein Ordner"));
    }
    let mut reset = Vec::new();
    audit(folder, user, &mut reset)?;
    set_rights(
        folder,
        &data_folder_rights(user),
        PROTECTED_DACL_SECURITY_INFORMATION,
        user,
    )?;
    reset.iter().try_for_each(|path| {
        set_rights(
            path,
            INHERITED_ONLY,
            UNPROTECTED_DACL_SECURITY_INFORMATION,
            user,
        )
    })
}

/// Makes the folder `folder` below one that exists, with the rights of a data folder from the first moment:
/// the system makes it with them, so there is no time in which it inherits what the folder above grants.
/// A folder that is already there is refused (somebody else may have made it, with rights of its own);
/// what was made is checked on its handle (no link, an owner of the three).
pub fn create_protected_folder(folder: &Path, user: &Sid) -> Result<(), String> {
    let dacl =
        Dacl::of(&data_folder_rights(user)).map_err(|e| not_yours(folder, &e.to_string()))?;
    let attributes = SECURITY_ATTRIBUTES {
        nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: dacl.descriptor.0 .0,
        bInheritHandle: BOOL::from(false),
    };
    let name = wide(folder.as_os_str());
    match unsafe { CreateDirectoryW(PCWSTR(name.as_ptr()), Some(&attributes)) } {
        Ok(()) => {}
        Err(e) if e.code() == HRESULT::from_win32(ERROR_ALREADY_EXISTS.0) => {
            return Err(format!(
                "Der Ordner {} gibt es schon, obwohl er eben noch fehlte. Zettel richtet ihn nicht ein, weil er dann andere Zugriffsrechte haben kann. Bitte versuche es noch einmal.",
                folder.display()
            ));
        }
        Err(e) => return Err(not_yours(folder, &e.to_string())),
    }
    match inspect(folder, user) {
        Ok((_, true, _)) => Ok(()),
        failed => {
            // It was made a moment ago, by this call: nothing of the user's goes with it.
            let _ = fs::remove_dir(folder);
            failed.and(Err(not_yours(folder, "es ist kein Ordner")))
        }
    }
}

/// The content of a file of the server, when the user, the administrators or the system own it and nobody
/// else may change it. Owner and rights are read from the open file, so that the file that was checked is
/// the file that is read; a file that fails is [Untrusted]. Who may write to the data folder is a matter of
/// [restrict_folder]; this is for a folder that was made before it, or whose rights somebody changed.
pub fn read_trusted(path: &Path) -> io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    let user = current_user_sid()
        .and_then(|text| Sid::parse(&text))
        .map_err(io::Error::other)?;
    let rights = Rights::read(HANDLE(file.as_raw_handle())).map_err(io::Error::other)?;
    if !is_trusted(&rights.owner, &user) {
        return Err(io::Error::other(Untrusted::new(
            path,
            "gehört einem anderen Benutzer als dir, den Administratoren oder dem System",
        )));
    }
    if rights.others_may_change(&user) {
        return Err(io::Error::other(Untrusted::new(
            path,
            "darf von anderen Benutzern als dir, den Administratoren und dem System geändert werden",
        )));
    }
    let mut content = Vec::new();
    file.read_to_end(&mut content)?;
    Ok(content)
}

/// Gives `path` to the account `sid`. Taking a file for somebody else needs the privilege to restore, which
/// a process of an administrator has when it is elevated: the runner of windows-setup.yml, not a developer's
/// shell.
#[cfg(test)]
pub fn set_owner(path: &Path, sid: &str) -> Result<(), String> {
    use windows::Win32::Foundation::{GetLastError, ERROR_NOT_ALL_ASSIGNED, LUID};
    use windows::Win32::Security::Authorization::{ConvertStringSidToSidW, SetNamedSecurityInfoW};
    use windows::Win32::Security::{
        AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES, SE_PRIVILEGE_ENABLED,
        SE_RESTORE_NAME, TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    let failed = |what: &str, e: windows::core::Error| format!("{what}: {e}");
    let mut token = HANDLE::default();
    unsafe {
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut token,
        )
    }
    .map_err(|e| failed("token", e))?;
    let mut luid = LUID::default();
    unsafe { LookupPrivilegeValueW(None, SE_RESTORE_NAME, &mut luid) }
        .map_err(|e| failed("privilege", e))?;
    let privileges = TOKEN_PRIVILEGES {
        PrivilegeCount: 1,
        Privileges: [LUID_AND_ATTRIBUTES {
            Luid: luid,
            Attributes: SE_PRIVILEGE_ENABLED,
        }],
    };
    let adjusted = unsafe { AdjustTokenPrivileges(token, false, Some(&privileges), 0, None, None) };
    // The call succeeds without granting a privilege that the token does not hold.
    let all_assigned = unsafe { GetLastError() } != ERROR_NOT_ALL_ASSIGNED;
    let _ = unsafe { CloseHandle(token) };
    adjusted.map_err(|e| failed("adjust", e))?;
    if !all_assigned {
        return Err("this process may not give files to others (not elevated)".to_owned());
    }

    let text = wide(OsStr::new(sid));
    let mut owner = PSID::default();
    unsafe { ConvertStringSidToSidW(PCWSTR(text.as_ptr()), &mut owner) }
        .map_err(|e| failed("sid", e))?;
    let name = wide(path.as_os_str());
    let set = unsafe {
        SetNamedSecurityInfoW(
            PCWSTR(name.as_ptr()),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION,
            Some(owner),
            None,
            None,
            None,
        )
    }
    .ok();
    unsafe { LocalFree(Some(HLOCAL(owner.0))) };
    set.map_err(|e| failed("owner", e))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;
    use std::process::Command;

    use super::*;
    use crate::testutil::TempDir;

    const EVERYONE: &str = "S-1-1-0";
    /// A mask that reads and runs, and nothing else (what "Users" has on a folder).
    const READ_AND_RUN: u32 = 0x1200a9;

    fn me() -> Sid {
        Sid::parse(&current_user_sid().unwrap()).unwrap()
    }

    fn rights_of(path: &Path) -> Rights {
        let opened = Opened::open(path, READ_CONTROL.0 | FILE_READ_ATTRIBUTES.0).unwrap();
        Rights::read(opened.0).unwrap()
    }

    fn principals(rights: &Rights) -> BTreeSet<&str> {
        rights.entries.iter().map(|e| e.sid.as_str()).collect()
    }

    fn has_nothing_of_its_own(rights: &Rights) -> bool {
        rights.entries.iter().all(|e| e.inherited)
    }

    fn the_three(user: &Sid) -> BTreeSet<&str> {
        BTreeSet::from([user.as_str(), SYSTEM_SID, ADMINISTRATORS_SID])
    }

    fn grant(path: &Path, sddl: &str, protection: OBJECT_SECURITY_INFORMATION, user: &Sid) {
        set_rights(path, sddl, protection, user).unwrap();
    }

    /// The folder above grants everyone full control, as the root of a drive grants "Modify" to the
    /// authenticated users of the PC.
    fn open_folder(dir: &TempDir, user: &Sid) {
        grant(
            dir.path(),
            &format!("D:(A;OICI;FA;;;{EVERYONE})(A;OICI;FA;;;{})", user.as_str()),
            UNPROTECTED_DACL_SECURITY_INFORMATION,
            user,
        );
    }

    /// Makes `link` a junction to `target`; no privilege is needed for one.
    fn junction(link: &Path, target: &Path) {
        let made = Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
    }

    /// A folder that grants everyone everything, with a file in it that has an entry of its own.
    fn open_target(dir: &TempDir, name: &str, user: &Sid) -> PathBuf {
        let folder = dir.path().join(name);
        fs::create_dir(&folder).unwrap();
        let shared = format!("(A;OICI;FA;;;{EVERYONE})(A;OICI;FA;;;{})", user.as_str());
        grant(
            &folder,
            &format!("D:{shared}"),
            UNPROTECTED_DACL_SECURITY_INFORMATION,
            user,
        );
        fs::write(folder.join("secret.txt"), b"x").unwrap();
        folder
    }

    fn snapshot(paths: &[&Path]) -> Vec<Rights> {
        paths.iter().map(|path| rights_of(path)).collect()
    }

    #[test]
    fn a_folder_is_made_with_the_rights_of_a_data_folder_from_the_start() {
        let user = me();
        let dir = TempDir::new("acl-create");
        open_folder(&dir, &user);
        let plain = dir.path().join("plain");
        fs::create_dir(&plain).unwrap();
        assert!(
            principals(&rights_of(&plain)).contains(EVERYONE),
            "control: a folder made the plain way inherits the grant"
        );

        let data = dir.path().join("data");
        create_protected_folder(&data, &user).unwrap();

        let folder = rights_of(&data);
        assert!(folder.protected);
        assert_eq!(principals(&folder), the_three(&user));
        assert!(folder.entries.iter().all(|e| !e.inherited));
        assert!(is_trusted(&folder.owner, &user), "{}", folder.owner);
        let file = data.join("zettel.db");
        fs::write(&file, b"x").unwrap();
        assert_eq!(principals(&rights_of(&file)), the_three(&user));
    }

    #[test]
    fn a_folder_that_is_there_already_is_not_taken_over() {
        let user = me();
        let dir = TempDir::new("acl-create-exists");
        open_folder(&dir, &user);
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        let before = rights_of(&data);

        let error = create_protected_folder(&data, &user).unwrap_err();

        assert!(error.contains("gibt es schon"), "{error}");
        assert_eq!(rights_of(&data), before, "the rights are not touched");
    }

    #[test]
    fn what_is_in_a_folder_that_was_there_loses_every_other_grant() {
        let user = me();
        let dir = TempDir::new("acl-existing");
        let data = dir.path().join("data");
        let tls = data.join("state").join("tls");
        fs::create_dir_all(&tls).unwrap();
        let (db, key) = (data.join("zettel.db"), tls.join("key.pem"));
        fs::write(&db, b"x").unwrap();
        fs::write(&key, b"x").unwrap();
        let everyone = format!("(A;OICI;FA;;;{EVERYONE})(A;OICI;FA;;;{})", user.as_str());
        // Somebody else had a way in: a file of its own, and a folder that cut itself off from the one above.
        grant(
            &db,
            &format!("D:(A;;FA;;;{EVERYONE})(A;;FA;;;{})", user.as_str()),
            UNPROTECTED_DACL_SECURITY_INFORMATION,
            &user,
        );
        grant(
            &data.join("state"),
            &format!("D:P{everyone}"),
            PROTECTED_DACL_SECURITY_INFORMATION,
            &user,
        );
        for path in [&db, &key] {
            assert!(
                principals(&rights_of(path)).contains(EVERYONE),
                "control: {path:?} is shared"
            );
        }

        restrict_folder(&data, &user).unwrap();

        for path in [&data.join("state"), &tls, &db, &key] {
            let rights = rights_of(path);
            assert_eq!(principals(&rights), the_three(&user), "{path:?}");
            assert!(has_nothing_of_its_own(&rights), "{path:?}");
            assert!(!rights.protected, "{path:?}");
        }
    }

    #[test]
    fn a_subfolder_that_is_closed_to_others_already_stays_as_it_is() {
        let user = me();
        let dir = TempDir::new("acl-subset");
        let data = dir.path().join("data");
        let state = data.join("state");
        fs::create_dir_all(&state).unwrap();
        // What the server makes of its state folder: the user and the system, nothing inherited.
        grant(
            &state,
            &format!(
                "D:P(A;OICI;FA;;;{})(A;OICI;FA;;;{SYSTEM_SID})",
                user.as_str()
            ),
            PROTECTED_DACL_SECURITY_INFORMATION,
            &user,
        );
        let before = rights_of(&state);

        restrict_folder(&data, &user).unwrap();

        assert_eq!(rights_of(&state), before);
        assert!(before.protected);
        assert_eq!(
            principals(&before),
            BTreeSet::from([user.as_str(), SYSTEM_SID])
        );
    }

    #[test]
    fn a_junction_inside_the_folder_refuses_it_and_nothing_is_changed() {
        let user = me();
        let dir = TempDir::new("acl-junction");
        let outside = open_target(&dir, "outside", &user);
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        let shared = data.join("zettel.db");
        fs::write(&shared, b"x").unwrap();
        grant(
            &shared,
            &format!("D:(A;;FA;;;{EVERYONE})(A;;FA;;;{})", user.as_str()),
            UNPROTECTED_DACL_SECURITY_INFORMATION,
            &user,
        );
        let link = data.join("link");
        junction(&link, &outside);
        let secret = outside.join("secret.txt");
        let paths = [
            outside.as_path(),
            secret.as_path(),
            data.as_path(),
            shared.as_path(),
        ];
        let before = snapshot(&paths);
        assert!(
            principals(&before[1]).contains(EVERYONE),
            "control: it is shared"
        );

        let error = restrict_folder(&data, &user).unwrap_err();

        assert!(error.contains("Verknüpfung"), "{error}");
        assert!(error.contains(&link.display().to_string()), "{error}");
        assert_eq!(snapshot(&paths), before);
        // The junction is removed as itself; its target stays.
        fs::remove_dir(&link).unwrap();
        assert!(secret.exists());
    }

    #[test]
    fn a_state_folder_that_is_a_junction_to_a_foreign_folder_refuses_the_data_folder() {
        let user = me();
        let dir = TempDir::new("acl-junction-state");
        let foreign = open_target(&dir, "foreign", &user);
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        junction(&data.join("state"), &foreign);
        let secret = foreign.join("secret.txt");
        let paths = [foreign.as_path(), secret.as_path(), data.as_path()];
        let before = snapshot(&paths);

        let error = restrict_folder(&data, &user).unwrap_err();

        assert!(error.contains("Verknüpfung"), "{error}");
        assert_eq!(snapshot(&paths), before);
        fs::remove_dir(data.join("state")).unwrap();
    }

    #[test]
    fn a_folder_whose_rights_the_user_may_not_change_is_refused_and_named() {
        let user = me();
        let dir = TempDir::new("acl-refused");
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        // Read and delete, and no right to the rights even for the owner ("OW" is the owner's own entry).
        grant(
            &data,
            &format!("D:P(A;;FRSD;;;{})(A;;FRSD;;;OW)", user.as_str()),
            PROTECTED_DACL_SECURITY_INFORMATION,
            &user,
        );

        let error = restrict_folder(&data, &user).unwrap_err();

        assert!(error.contains(&data.display().to_string()), "{error}");
        assert!(error.contains("Bitte wähle einen Ordner"), "{error}");
    }

    #[test]
    fn a_file_is_no_data_folder() {
        let user = me();
        let dir = TempDir::new("acl-file");
        let file = dir.path().join("file.txt");
        fs::write(&file, b"x").unwrap();

        let error = restrict_folder(&file, &user).unwrap_err();

        assert!(error.contains("kein Ordner"), "{error}");
    }

    #[test]
    fn the_owners_that_count_are_the_user_the_administrators_and_the_system() {
        let user = Sid::parse("S-1-5-21-1-2-3-1001").unwrap();

        for owner in ["S-1-5-21-1-2-3-1001", SYSTEM_SID, ADMINISTRATORS_SID] {
            assert!(is_trusted(owner, &user), "{owner}");
        }
        for owner in [
            "S-1-5-21-1-2-3-1002",
            "S-1-5-21-1-2-3-500",
            EVERYONE,
            "S-1-5-32-545",
            "S-1-5-11",
            "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464",
            "",
        ] {
            assert!(!is_trusted(owner, &user), "{owner}");
        }
    }

    #[test]
    fn the_data_folder_rights_name_the_three_and_cut_off_the_folder_above() {
        let user = Sid::parse("S-1-5-21-1-2-3-1001").unwrap();

        assert_eq!(
            data_folder_rights(&user),
            "D:P(A;OICI;FA;;;S-1-5-21-1-2-3-1001)(A;OICI;FA;;;S-1-5-18)(A;OICI;FA;;;S-1-5-32-544)"
        );
    }

    #[test]
    fn a_descriptor_without_a_dacl_is_no_set_of_rights() {
        assert!(Dacl::of("O:BA").is_err());
        assert!(Dacl::of(&data_folder_rights(&me())).is_ok());
    }

    fn entry(sid: &str, allow: bool, mask: u32, inherit_only: bool) -> Entry {
        Entry {
            sid: sid.to_owned(),
            allow,
            mask,
            inherited: false,
            inherit_only,
        }
    }

    #[test]
    fn others_may_change_a_file_that_gives_them_write_delete_or_the_rights() {
        let user = Sid::parse("S-1-5-21-1-2-3-1001").unwrap();
        let rights = |entries| Rights {
            owner: user.as_str().to_owned(),
            protected: false,
            entries,
        };

        for mask in [
            FILE_WRITE_DATA.0,
            FILE_APPEND_DATA.0,
            DELETE.0,
            WRITE_DAC.0,
            WRITE_OWNER.0,
            GENERIC_WRITE.0,
            GENERIC_ALL.0,
            0x1301bf,
        ] {
            assert!(
                rights(vec![entry("S-1-5-11", true, mask, false)]).others_may_change(&user),
                "{mask:#x}"
            );
        }
        for harmless in [
            entry("S-1-5-11", true, READ_AND_RUN, false),
            entry("S-1-5-11", false, u32::MAX, false),
            entry("S-1-5-11", true, u32::MAX, true),
            entry(user.as_str(), true, u32::MAX, false),
            entry(SYSTEM_SID, true, u32::MAX, false),
            entry(ADMINISTRATORS_SID, true, u32::MAX, false),
        ] {
            assert!(
                !rights(vec![harmless.clone()]).others_may_change(&user),
                "{harmless:?}"
            );
        }
    }

    #[test]
    fn a_file_the_user_made_is_read_and_a_file_of_the_system_s_installer_is_not() {
        let dir = TempDir::new("acl-read");
        let own = dir.path().join("admin.json");
        fs::write(&own, b"{}").unwrap();
        // Closed to others, whatever the temp folder of this machine grants (a sandbox may add accounts).
        grant(
            &own,
            &format!("D:P(A;;FA;;;{})", me().as_str()),
            PROTECTED_DACL_SECURITY_INFORMATION,
            &me(),
        );
        let installers = Path::new(r"C:\Windows\System32\cmd.exe");

        let refused = read_trusted(installers).unwrap_err();

        assert_eq!(read_trusted(&own).unwrap(), b"{}");
        assert!(super::super::is_untrusted(&refused), "{refused}");
        assert_eq!(
            read_trusted(&dir.path().join("none")).unwrap_err().kind(),
            io::ErrorKind::NotFound
        );
    }

    #[test]
    fn a_file_that_others_may_change_is_not_read_but_one_they_may_only_read_is() {
        let user = me();
        let dir = TempDir::new("acl-read-rights");
        let file = dir.path().join("admin.json");
        fs::write(&file, b"{}").unwrap();
        let mine = format!("(A;;FA;;;{})", user.as_str());
        grant(
            &file,
            &format!("D:P{mine}(A;;0x1200a9;;;{EVERYONE})"),
            PROTECTED_DACL_SECURITY_INFORMATION,
            &user,
        );
        assert_eq!(
            read_trusted(&file).unwrap(),
            b"{}",
            "control: read-only for everyone"
        );

        grant(
            &file,
            &format!("D:P{mine}(A;;FW;;;{EVERYONE})"),
            PROTECTED_DACL_SECURITY_INFORMATION,
            &user,
        );

        let refused = read_trusted(&file).unwrap_err();
        assert!(super::super::is_untrusted(&refused), "{refused}");
        assert!(refused.to_string().contains("geändert"), "{refused}");
    }

    /// Gives a file to another account, which only an elevated process can do: run by windows-setup.yml.
    #[test]
    #[ignore = "gives a file to another owner, which needs an elevated process; run by windows-setup.yml"]
    fn a_file_of_another_owner_is_refused_and_the_same_file_of_the_user_is_not() {
        let dir = TempDir::new("acl-foreign");
        let file = dir.path().join("admin.json");
        fs::write(&file, b"{}").unwrap();
        assert_eq!(read_trusted(&file).unwrap(), b"{}", "control: it is ours");

        set_owner(&file, EVERYONE).unwrap();

        let refused = read_trusted(&file).unwrap_err();
        assert!(super::super::is_untrusted(&refused), "{refused}");
    }

    /// A data folder with a file inside that somebody else owns is refused, and nothing in it is changed.
    #[test]
    #[ignore = "gives a file to another owner, which needs an elevated process; run by windows-setup.yml"]
    fn a_folder_with_a_file_of_another_owner_is_refused() {
        let user = me();
        let dir = TempDir::new("acl-foreign-child");
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        let (foreign, other) = (data.join("zettel.db"), data.join("other.db"));
        fs::write(&foreign, b"x").unwrap();
        fs::write(&other, b"x").unwrap();
        grant(
            &other,
            &format!("D:(A;;FA;;;{EVERYONE})(A;;FA;;;{})", user.as_str()),
            UNPROTECTED_DACL_SECURITY_INFORMATION,
            &user,
        );
        set_owner(&foreign, EVERYONE).unwrap();
        let paths = [data.as_path(), foreign.as_path(), other.as_path()];
        let before = snapshot(&paths);

        let error = restrict_folder(&data, &user).unwrap_err();

        assert!(error.contains("zettel.db"), "{error}");
        assert!(error.contains(EVERYONE), "{error}");
        assert_eq!(snapshot(&paths), before, "a refusal changes nothing");
    }

    /// Made on the runner of windows-setup.yml, whose C:\ grants "Modify" to the authenticated users: a
    /// folder below it takes that in, as the data folder of a PC does. What the junction inside it leads to
    /// shares that grant, so a change that followed the link would show.
    #[test]
    #[ignore = "makes a folder below the root of C:, which grants the authenticated users access; run by windows-setup.yml"]
    fn a_junction_in_an_open_folder_below_the_drive_root_is_refused_and_nothing_changes() {
        let user = me();
        let root = PathBuf::from(r"C:\Zettel Junction CI");
        let _ = fs::remove_dir_all(&root);
        fs::create_dir(&root).unwrap();
        let (data, outside) = (root.join("data"), root.join("outside"));
        fs::create_dir(&data).unwrap();
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("secret.txt"), b"x").unwrap();
        fs::write(data.join("zettel.db"), b"x").unwrap();
        let link = data.join("link");
        junction(&link, &outside);
        let (db, secret) = (data.join("zettel.db"), outside.join("secret.txt"));
        let paths = [
            data.as_path(),
            db.as_path(),
            outside.as_path(),
            secret.as_path(),
        ];
        let before = snapshot(&paths);
        assert!(
            before.iter().all(|rights| rights.grants_to_others(&user)),
            "control: everything below C:\\ takes the grant of the authenticated users in: {before:?}"
        );

        let result = restrict_folder(&data, &user);

        let after = snapshot(&paths);
        let _ = fs::remove_dir(&link);
        let _ = fs::remove_dir_all(&root);
        let error = result.unwrap_err();
        assert!(error.contains("Verknüpfung"), "{error}");
        assert_eq!(after, before, "a refusal changes nothing");
    }
}
