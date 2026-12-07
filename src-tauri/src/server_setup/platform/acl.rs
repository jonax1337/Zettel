//! Who may touch the files of the server on this PC: the access rights of its data folder, and the check
//! of the owner of what the app reads from it (plan 6.5, 6.7).
//!
//! A folder made below the root of a drive inherits what the root grants, and on Windows that is "Modify" for
//! every authenticated user: another account of the PC could then change the database, the key of the
//! admin API in `state/admin.json`, or the TLS key. The data folder therefore gets rights of its own that
//! inherit nothing from above and grant full control to the user, the system and the administrators only.

use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{self, Read};
use std::os::windows::fs::MetadataExt;
use std::os::windows::io::AsRawHandle;
use std::path::Path;

use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{LocalFree, HANDLE, HLOCAL};
use windows::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
    GetNamedSecurityInfoW, GetSecurityInfo, SetNamedSecurityInfoW, SDDL_REVISION_1, SE_FILE_OBJECT,
};
use windows::Win32::Security::{
    GetSecurityDescriptorDacl, ACL, DACL_SECURITY_INFORMATION, OBJECT_SECURITY_INFORMATION,
    OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
    UNPROTECTED_DACL_SECURITY_INFORMATION,
};
use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
use zettel_core::paths::simplify;

use super::windows::{current_user_sid, wide};
use super::ForeignOwner;
use crate::server_setup::script::Sid;

const SYSTEM_SID: &str = "S-1-5-18";
const ADMINISTRATORS_SID: &str = "S-1-5-32-544";
/// A DACL without an entry of its own: what a file has when everything it may do comes from its folder.
const INHERITED_ONLY: &str = "D:";

/// The rights of the data folder in SDDL: protected (`P`, nothing from the folder above), and full control
/// for the user, the system and the administrators, which everything below the folder inherits.
fn data_folder_rights(user: &Sid) -> String {
    format!(
        "D:P(A;OICI;FA;;;{})(A;OICI;FA;;;{SYSTEM_SID})(A;OICI;FA;;;{ADMINISTRATORS_SID})",
        user.as_str()
    )
}

/// A file or folder of this owner is the user's, or the system's or the administrators'.
fn is_trusted_owner(owner: &str, user: &Sid) -> bool {
    [user.as_str(), SYSTEM_SID, ADMINISTRATORS_SID].contains(&owner)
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

/// The DACL of the descriptor an SDDL text describes; the descriptor owns it.
struct Dacl {
    acl: *const ACL,
    _descriptor: Allocated,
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
        let (mut present, mut defaulted) = (Default::default(), Default::default());
        let mut acl = std::ptr::null_mut();
        unsafe { GetSecurityDescriptorDacl(descriptor.0, &mut present, &mut acl, &mut defaulted) }?;
        Ok(Self {
            acl,
            _descriptor: descriptor,
        })
    }
}

/// Replaces the DACL of `path` (a folder or a file) by the one `sddl` describes. `protection` is
/// `PROTECTED_DACL_SECURITY_INFORMATION` to cut what the folder above grants or
/// `UNPROTECTED_DACL_SECURITY_INFORMATION` to take it in again; either way what the new DACL lets
/// below is handed down to the unprotected children.
fn set_rights(
    path: &Path,
    sddl: &str,
    protection: OBJECT_SECURITY_INFORMATION,
) -> windows::core::Result<()> {
    let dacl = Dacl::of(sddl)?;
    let name = wide(path.as_os_str());
    unsafe {
        SetNamedSecurityInfoW(
            PCWSTR(name.as_ptr()),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | protection,
            None,
            None,
            Some(dacl.acl),
            None,
        )
    }
    .ok()
}

fn sid_text(sid: PSID) -> Result<String, String> {
    let mut text = PWSTR::null();
    unsafe { ConvertSidToStringSidW(sid, &mut text) }
        .map_err(|e| format!("Die Kennung des Besitzers ist nicht lesbar: {e}"))?;
    let sid = unsafe { text.to_string() }.unwrap_or_default();
    unsafe { LocalFree(Some(HLOCAL(text.0.cast()))) };
    Ok(sid)
}

fn unreadable_owner(e: &windows::core::Error) -> String {
    format!("Der Besitzer einer Datei ist nicht lesbar: {e}")
}

/// The SID of the owner of `path`, as text.
fn owner_of(path: &Path) -> Result<String, String> {
    let name = wide(path.as_os_str());
    let (mut owner, mut descriptor) = (PSID::default(), PSECURITY_DESCRIPTOR::default());
    unsafe {
        GetNamedSecurityInfoW(
            PCWSTR(name.as_ptr()),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION,
            Some(&mut owner),
            None,
            None,
            None,
            &mut descriptor,
        )
    }
    .ok()
    .map_err(|e| unreadable_owner(&e))?;
    let _descriptor = Allocated(descriptor);
    sid_text(owner)
}

/// The SID of the owner of the open `file`, as text: the file that is read is the file that was checked.
fn owner_of_open(file: &File) -> Result<String, String> {
    let (mut owner, mut descriptor) = (PSID::default(), PSECURITY_DESCRIPTOR::default());
    unsafe {
        GetSecurityInfo(
            HANDLE(file.as_raw_handle()),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION,
            Some(&mut owner),
            None,
            None,
            None,
            Some(&mut descriptor),
        )
    }
    .ok()
    .map_err(|e| unreadable_owner(&e))?;
    let _descriptor = Allocated(descriptor);
    sid_text(owner)
}

fn not_yours(path: &Path, why: &str) -> String {
    format!(
        "Zettel kann den Zugriff auf {} nicht auf dich, das System und die Administratoren beschränken ({why}). Die Daten des Servers dürfen nur in einem Ordner liegen, den sonst niemand erreicht. Bitte wähle einen Ordner, den du selbst angelegt hast.",
        path.display()
    )
}

/// Refuses `path` when another user owns it: that owner can change its rights again.
fn require_own(path: &Path, user: &Sid) -> Result<(), String> {
    let owner = owner_of(path).map_err(|why| not_yours(path, &why))?;
    if is_trusted_owner(&owner, user) {
        Ok(())
    } else {
        Err(not_yours(
            path,
            &format!("{} gehört dem Benutzer {owner}", path.display()),
        ))
    }
}

/// Gives `folder` the rights of a data folder (protected, the user, the system and the administrators)
/// and resets everything in it to what it inherits from there, so that a file that was shared with others
/// before stops being. A link inside the folder is left as it is and not followed. A folder that the user
/// may not change or that another user owns is refused, before its rights are touched.
pub fn restrict_folder(folder: &Path, user: &Sid) -> Result<(), String> {
    // A link as the data folder: the rights belong to the folder it leads to, which the folder check judged.
    let folder = fs::canonicalize(folder)
        .map(simplify)
        .map_err(|e| not_yours(folder, &e.to_string()))?;
    require_own(&folder, user)?;
    set_rights(
        &folder,
        &data_folder_rights(user),
        PROTECTED_DACL_SECURITY_INFORMATION,
    )
    .map_err(|e| not_yours(&folder, &e.to_string()))?;
    reset_below(&folder, user)
}

fn reset_below(folder: &Path, user: &Sid) -> Result<(), String> {
    let unreadable = |e: io::Error| {
        format!(
            "Der Ordner {} lässt sich nicht lesen: {e}",
            folder.display()
        )
    };
    for entry in fs::read_dir(folder).map_err(unreadable)? {
        let entry = entry.map_err(unreadable)?;
        let metadata = entry.metadata().map_err(unreadable)?;
        // A link is not a file of the folder: it is left as it is, and what it points at is not ours to change.
        if metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
            continue;
        }
        let path = entry.path();
        require_own(&path, user)?;
        set_rights(&path, INHERITED_ONLY, UNPROTECTED_DACL_SECURITY_INFORMATION)
            .map_err(|e| not_yours(&path, &e.to_string()))?;
        if metadata.is_dir() {
            reset_below(&path, user)?;
        }
    }
    Ok(())
}

/// The content of a file of the server, when the user, the administrators or the system own it. The owner
/// is read from the open file, so that the file that was checked is the file that is read; a file of
/// another owner is [ForeignOwner]. Who may write to the data folder is a matter of [restrict_folder]; this
/// is for a folder that was made before it, or whose rights somebody changed.
pub fn read_trusted(path: &Path) -> io::Result<Vec<u8>> {
    let mut file = File::open(path)?;
    let user = current_user_sid()
        .and_then(|text| Sid::parse(&text))
        .map_err(io::Error::other)?;
    let owner = owner_of_open(&file).map_err(io::Error::other)?;
    if !is_trusted_owner(&owner, &user) {
        return Err(io::Error::other(ForeignOwner(path.to_owned())));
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
    use windows::Win32::Foundation::{CloseHandle, GetLastError, ERROR_NOT_ALL_ASSIGNED, LUID};
    use windows::Win32::Security::Authorization::ConvertStringSidToSidW;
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
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::process::Command;

    use windows::Win32::Security::{
        AclSizeInformation, GetAce, GetAclInformation, GetSecurityDescriptorControl,
        ACCESS_ALLOWED_ACE, ACE_HEADER, ACL_SIZE_INFORMATION, INHERITED_ACE, SE_DACL_PROTECTED,
    };

    use super::*;
    use crate::testutil::TempDir;

    const EVERYONE: &str = "S-1-1-0";
    /// `ACCESS_ALLOWED_ACE_TYPE`, a constant of a part of the crate this one does not use.
    const ACCESS_ALLOWED: u8 = 0;

    fn me() -> Sid {
        Sid::parse(&current_user_sid().unwrap()).unwrap()
    }

    /// The rights of a file as the system reports them: whether the folder above is cut off, and who has
    /// an entry (by SID, never by a name) with whether it is inherited.
    #[derive(Debug, Clone, PartialEq, Eq)]
    struct Rights {
        protected: bool,
        entries: Vec<(String, bool)>,
    }

    impl Rights {
        fn of(path: &Path) -> Self {
            let name = wide(path.as_os_str());
            let (mut acl, mut descriptor) =
                (std::ptr::null_mut::<ACL>(), PSECURITY_DESCRIPTOR::default());
            unsafe {
                GetNamedSecurityInfoW(
                    PCWSTR(name.as_ptr()),
                    SE_FILE_OBJECT,
                    DACL_SECURITY_INFORMATION,
                    None,
                    None,
                    Some(&mut acl),
                    None,
                    &mut descriptor,
                )
            }
            .ok()
            .unwrap();
            let _descriptor = Allocated(descriptor);
            let mut control = 0u16;
            let mut revision = 0u32;
            unsafe { GetSecurityDescriptorControl(descriptor, &mut control, &mut revision) }
                .unwrap();
            let mut size = ACL_SIZE_INFORMATION::default();
            unsafe {
                GetAclInformation(
                    acl,
                    std::ptr::from_mut(&mut size).cast(),
                    size_of::<ACL_SIZE_INFORMATION>() as u32,
                    AclSizeInformation,
                )
            }
            .unwrap();
            let entries = (0..size.AceCount)
                .map(|index| {
                    let mut entry = std::ptr::null_mut::<c_void>();
                    unsafe { GetAce(acl, index, &mut entry) }.unwrap();
                    // SAFETY: `GetAce` pointed at an entry of the DACL, which the descriptor keeps alive.
                    let header = unsafe { &*entry.cast::<ACE_HEADER>() };
                    assert_eq!(header.AceType, ACCESS_ALLOWED, "only grants are made");
                    let grant = unsafe { &*entry.cast::<ACCESS_ALLOWED_ACE>() };
                    let sid = PSID(std::ptr::from_ref(&grant.SidStart).cast_mut().cast());
                    (
                        sid_text(sid).unwrap(),
                        header.AceFlags & INHERITED_ACE.0 as u8 != 0,
                    )
                })
                .collect();
            Self {
                protected: control & SE_DACL_PROTECTED.0 != 0,
                entries,
            }
        }

        fn principals(&self) -> BTreeSet<&str> {
            self.entries.iter().map(|(sid, _)| sid.as_str()).collect()
        }

        fn has_nothing_of_its_own(&self) -> bool {
            self.entries.iter().all(|(_, inherited)| *inherited)
        }
    }

    fn the_three(user: &Sid) -> BTreeSet<&str> {
        BTreeSet::from([user.as_str(), SYSTEM_SID, ADMINISTRATORS_SID])
    }

    /// The folder above grants everyone full control, as the root of a drive grants "Modify" to the
    /// authenticated users of the PC.
    fn open_folder(dir: &TempDir, user: &Sid) {
        set_rights(
            dir.path(),
            &format!("D:(A;OICI;FA;;;{EVERYONE})(A;OICI;FA;;;{})", user.as_str()),
            UNPROTECTED_DACL_SECURITY_INFORMATION,
        )
        .unwrap();
    }

    #[test]
    fn a_new_folder_below_one_that_grants_everyone_is_cut_off_from_it() {
        let user = me();
        let dir = TempDir::new("acl-new");
        open_folder(&dir, &user);
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        assert!(
            Rights::of(&data).principals().contains(EVERYONE),
            "control: a folder made the plain way inherits the grant"
        );

        restrict_folder(&data, &user).unwrap();
        let file = data.join("zettel.db");
        fs::write(&file, b"x").unwrap();

        let folder = Rights::of(&data);
        assert!(folder.protected);
        assert_eq!(folder.principals(), the_three(&user));
        assert!(folder.entries.iter().all(|(_, inherited)| !inherited));
        let child = Rights::of(&file);
        assert!(!child.protected);
        assert_eq!(child.principals(), the_three(&user));
        assert!(child.has_nothing_of_its_own());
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
        set_rights(
            &db,
            &format!("D:(A;;FA;;;{EVERYONE})(A;;FA;;;{})", user.as_str()),
            UNPROTECTED_DACL_SECURITY_INFORMATION,
        )
        .unwrap();
        set_rights(
            &data.join("state"),
            &format!("D:P{everyone}"),
            PROTECTED_DACL_SECURITY_INFORMATION,
        )
        .unwrap();
        for path in [&db, &key] {
            assert!(
                Rights::of(path).principals().contains(EVERYONE),
                "control: {path:?} is shared"
            );
        }

        restrict_folder(&data, &user).unwrap();

        for path in [&data.join("state"), &tls, &db, &key] {
            let rights = Rights::of(path);
            assert_eq!(rights.principals(), the_three(&user), "{path:?}");
            assert!(rights.has_nothing_of_its_own(), "{path:?}");
            assert!(!rights.protected, "{path:?}");
        }
    }

    #[test]
    fn a_junction_inside_the_folder_is_not_followed() {
        let user = me();
        let dir = TempDir::new("acl-junction");
        let outside = dir.path().join("outside");
        fs::create_dir(&outside).unwrap();
        set_rights(
            &outside,
            &format!("D:P(A;OICI;FA;;;{EVERYONE})(A;OICI;FA;;;{})", user.as_str()),
            PROTECTED_DACL_SECURITY_INFORMATION,
        )
        .unwrap();
        fs::write(outside.join("secret.txt"), b"x").unwrap();
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        let link = data.join("link");
        let made = Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&outside)
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
        let before = (
            Rights::of(&outside),
            Rights::of(&outside.join("secret.txt")),
        );

        restrict_folder(&data, &user).unwrap();

        assert_eq!(
            before,
            (
                Rights::of(&outside),
                Rights::of(&outside.join("secret.txt"))
            )
        );
        assert!(before.1.principals().contains(EVERYONE));
        // The junction is removed as itself; its target stays.
        fs::remove_dir(&link).unwrap();
    }

    #[test]
    fn a_data_folder_that_is_a_junction_gets_the_rights_on_the_folder_it_leads_to() {
        let user = me();
        let dir = TempDir::new("acl-junction-data");
        open_folder(&dir, &user);
        let real = dir.path().join("real");
        fs::create_dir(&real).unwrap();
        fs::write(real.join("zettel.db"), b"x").unwrap();
        let link = dir.path().join("link");
        let made = Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&real)
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
        assert!(
            Rights::of(&real).principals().contains(EVERYONE),
            "control: the folder behind the link is open"
        );

        restrict_folder(&link, &user).unwrap();

        let folder = Rights::of(&real);
        assert!(folder.protected);
        assert_eq!(folder.principals(), the_three(&user));
        assert_eq!(
            Rights::of(&real.join("zettel.db")).principals(),
            the_three(&user)
        );
        fs::remove_dir(&link).unwrap();
    }

    #[test]
    fn a_folder_whose_rights_the_user_may_not_change_is_refused_and_named() {
        let user = me();
        let dir = TempDir::new("acl-refused");
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        // Read and delete, and no right to the rights even for the owner ("OW" is the owner's own entry).
        set_rights(
            &data,
            &format!("D:P(A;;FRSD;;;{})(A;;FRSD;;;OW)", user.as_str()),
            PROTECTED_DACL_SECURITY_INFORMATION,
        )
        .unwrap();

        let error = restrict_folder(&data, &user).unwrap_err();

        // The folder is named as the system names it (a temp folder under a short user name is resolved).
        let named = simplify(fs::canonicalize(&data).unwrap());
        assert!(error.contains(&named.display().to_string()), "{error}");
        assert!(error.contains("Bitte wähle einen Ordner"), "{error}");
    }

    #[test]
    fn the_owners_that_count_are_the_user_the_administrators_and_the_system() {
        let user = Sid::parse("S-1-5-21-1-2-3-1001").unwrap();

        for owner in ["S-1-5-21-1-2-3-1001", SYSTEM_SID, ADMINISTRATORS_SID] {
            assert!(is_trusted_owner(owner, &user), "{owner}");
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
            assert!(!is_trusted_owner(owner, &user), "{owner}");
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
    fn a_file_the_user_made_is_read_and_a_file_of_the_system_s_installer_is_not() {
        let dir = TempDir::new("acl-read");
        let own = dir.path().join("admin.json");
        fs::write(&own, b"{}").unwrap();
        let installers = Path::new(r"C:\Windows\System32\cmd.exe");

        let refused = read_trusted(installers).unwrap_err();

        assert_eq!(read_trusted(&own).unwrap(), b"{}");
        assert!(super::super::is_foreign_owner(&refused), "{refused}");
        assert_eq!(
            read_trusted(&dir.path().join("none")).unwrap_err().kind(),
            io::ErrorKind::NotFound
        );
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
        assert!(super::super::is_foreign_owner(&refused), "{refused}");
    }

    /// A folder of the data folder's own kind with a file inside that somebody else owns: refused, not reset.
    #[test]
    #[ignore = "gives a file to another owner, which needs an elevated process; run by windows-setup.yml"]
    fn a_folder_with_a_file_of_another_owner_is_refused() {
        let user = me();
        let dir = TempDir::new("acl-foreign-child");
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        let file = data.join("zettel.db");
        fs::write(&file, b"x").unwrap();
        restrict_folder(&data, &user).unwrap();

        set_owner(&file, EVERYONE).unwrap();
        let error = restrict_folder(&data, &user).unwrap_err();

        assert!(error.contains("zettel.db"), "{error}");
        assert!(error.contains(EVERYONE), "{error}");
    }
}
