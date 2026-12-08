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

use std::collections::BTreeSet;
use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{self, Read};
use std::mem::size_of;
use std::os::windows::ffi::OsStringExt;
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
    CreateDirectoryW, CreateFileW, GetFileInformationByHandle, GetFinalPathNameByHandleW,
    GetVolumeInformationByHandleW, BY_HANDLE_FILE_INFORMATION, DELETE, FILE_APPEND_DATA,
    FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT, FILE_DELETE_CHILD,
    FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_LIST_DIRECTORY,
    FILE_NAME_NORMALIZED, FILE_READ_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE,
    FILE_WRITE_ATTRIBUTES, FILE_WRITE_DATA, FILE_WRITE_EA, OPEN_EXISTING, READ_CONTROL, WRITE_DAC,
    WRITE_OWNER,
};

use windows::Win32::System::Com::CoTaskMemFree;
use windows::Win32::UI::Shell::{FOLDERID_Profile, SHGetKnownFolderPath, KF_FLAG_DEFAULT};
use zettel_core::paths::simplify;

use super::windows::{current_user_sid, wide};
use super::Untrusted;
use crate::server_setup::script::Sid;

const SYSTEM_SID: &str = "S-1-5-18";
const ADMINISTRATORS_SID: &str = "S-1-5-32-544";
/// A DACL without an entry of its own: what a file has when everything it may do comes from its folder.
const INHERITED_ONLY: &str = "D:";
/// "Creator owner": an entry for it applies to nobody on the folder that holds it, only to what is made below.
const CREATOR_OWNER_SID: &str = "S-1-3-0";
/// `FILE_PERSISTENT_ACLS`: the volume stores access rights (NTFS does, FAT and exFAT do not).
const PERSISTENT_ACLS: u32 = 0x8;
/// What lets somebody rename or delete a folder: the right to delete it, or to give themselves that right
/// (to change the rights or the owner), or everything.
const DELETING: u32 = DELETE.0 | WRITE_DAC.0 | WRITE_OWNER.0 | GENERIC_ALL.0;
/// What lets somebody rename or delete a folder from the folder above it, or give themselves that right.
const DELETING_CHILDREN: u32 = FILE_DELETE_CHILD.0 | WRITE_DAC.0 | WRITE_OWNER.0 | GENERIC_ALL.0;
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
/// deletion or renaming: while it is held it cannot be replaced by something else (see [Opened::hold]).
/// Closed on drop.
struct Opened(HANDLE);

impl Opened {
    /// Opens `path` for its rights and, where the system allows it, for reading its data (or listing it): a
    /// handle with a right to the data counts for the sharing rules, so what is held cannot be moved,
    /// renamed or deleted by anybody else. An object that does not allow the second right is held without it
    /// (the rights are still changed through this handle, which is what keeps them off other objects); the
    /// flag says whether the data right was had, that is whether the object cannot be replaced meanwhile.
    fn hold(path: &Path) -> windows::core::Result<(Self, bool)> {
        match Self::open(path, RIGHTS_ACCESS | FILE_LIST_DIRECTORY.0) {
            Ok(opened) => Ok((opened, true)),
            Err(_) => Self::open(path, RIGHTS_ACCESS).map(|opened| (opened, false)),
        }
    }

    /// [Opened::hold] for an object whose rights are not changed, only whose place is kept.
    fn keep(path: &Path) -> windows::core::Result<Self> {
        Self::open(path, FILE_READ_ATTRIBUTES.0 | FILE_LIST_DIRECTORY.0)
            .or_else(|_| Self::open(path, FILE_READ_ATTRIBUTES.0))
    }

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

    /// Attributes and number of links of the object the handle names (a link is the link itself here).
    fn information(&self) -> windows::core::Result<BY_HANDLE_FILE_INFORMATION> {
        let mut information = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(self.0, &mut information) }?;
        Ok(information)
    }

    /// The place the handle really names, as the system reports it (long names, no `\\?\` prefix).
    fn final_path(&self) -> Result<PathBuf, String> {
        let mut buffer = vec![0u16; 1024];
        loop {
            let length =
                unsafe { GetFinalPathNameByHandleW(self.0, &mut buffer, FILE_NAME_NORMALIZED) }
                    as usize;
            if length == 0 {
                return Err(format!(
                    "Der Ort einer Datei ist nicht lesbar: {}",
                    windows::core::Error::from_thread()
                ));
            }
            if length < buffer.len() {
                buffer.truncate(length);
                return Ok(simplify(PathBuf::from(std::ffi::OsString::from_wide(
                    &buffer,
                ))));
            }
            buffer.resize(length + 1, 0);
        }
    }

    /// Whether the volume of the object stores access rights.
    fn volume_flags(&self) -> windows::core::Result<u32> {
        let mut flags = 0u32;
        unsafe { GetVolumeInformationByHandleW(self.0, None, None, None, Some(&mut flags), None) }?;
        Ok(flags)
    }
}

/// Whether two places are the same one: Windows names differ in case only.
fn same_place(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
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

/// An object that was looked at and is still held: its handle stays open (without sharing deletion or
/// renaming, so nothing can replace it or a folder above it) until the end of the change, and the change
/// is made through exactly this handle. `path` is where the system says the handle is.
struct Held {
    opened: Opened,
    path: PathBuf,
    is_folder: bool,
    rights: Rights,
    /// Whether nobody can move, rename or delete the object while it is held (see [Opened::hold]).
    cannot_be_replaced: bool,
}

fn moved(wanted: &Path, found: &Path) -> String {
    format!(
        "{} liegt nicht an der Stelle, an der es gelesen wurde (es liegt in {}). Es wurde während der Einrichtung ersetzt oder verschoben. Zettel ändert nichts daran.",
        wanted.display(),
        found.display()
    )
}

fn hard_linked(path: &Path) -> String {
    format!(
        "{} ist eine Datei mit mehr als einem Namen (Hardlink): Rechte, die Zettel setzt, gälten auch dort, wo der andere Name liegt. Bitte entferne den zweiten Namen oder wähle einen anderen Ordner.",
        path.display()
    )
}

/// The object at `path`, opened for its rights, when it is no link, no file with a second name, and the
/// user, the system or the administrators own it; with its rights. Everything is read from the one handle
/// that the caller changes the rights through.
fn inspect(path: &Path, user: &Sid) -> Result<Held, String> {
    let (opened, cannot_be_replaced) =
        Opened::hold(path).map_err(|e| not_yours(path, &e.to_string()))?;
    let information = opened
        .information()
        .map_err(|e| not_yours(path, &e.to_string()))?;
    if information.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
        return Err(linked(path));
    }
    if information.nNumberOfLinks > 1 {
        return Err(hard_linked(path));
    }
    let rights = Rights::read(opened.0).map_err(|why| not_yours(path, &why))?;
    if !is_trusted(&rights.owner, user) {
        return Err(not_yours(
            path,
            &format!("{} gehört dem Benutzer {}", path.display(), rights.owner),
        ));
    }
    let found = opened.final_path().map_err(|why| not_yours(path, &why))?;
    Ok(Held {
        opened,
        path: found,
        is_folder: information.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY.0 != 0,
        rights,
        cannot_be_replaced,
    })
}

fn unholdable(path: &Path) -> String {
    format!(
        "{} lässt sich nicht so festhalten, dass es niemand austauschen kann, während Zettel die Rechte ändert (ein anderes Programm hat es gesperrt, oder du darfst es nicht lesen). Zettel ändert nichts daran. Bitte beende den Server und alle Programme, die den Ordner geöffnet haben, und versuche es noch einmal.",
        path.display()
    )
}

impl Held {
    /// The object, when it can be held for the whole change: a folder, or a file whose rights are reset, that
    /// the system lets nobody replace meanwhile. What is only looked at and let go needs no such hold.
    fn kept(self, user: &Sid) -> Result<Self, String> {
        if self.cannot_be_replaced || !(self.is_folder || needs_reset(&self.rights, user)) {
            Ok(self)
        } else {
            Err(unholdable(&self.path))
        }
    }
}

/// [inspect], and the object must be where `expected` says: what was read in a folder is in that folder.
fn inspect_at(expected: &Path, user: &Sid) -> Result<Held, String> {
    let held = inspect(expected, user)?;
    if same_place(&held.path, expected) {
        Ok(held)
    } else {
        Err(moved(expected, &held.path))
    }
}

/// Replaces the DACL of a held object by the one `sddl` describes. `protection` is
/// `PROTECTED_DACL_SECURITY_INFORMATION` to cut what the folder above grants or
/// `UNPROTECTED_DACL_SECURITY_INFORMATION` to take it in again.
fn set_dacl(
    held: &Held,
    sddl: &str,
    protection: OBJECT_SECURITY_INFORMATION,
) -> Result<(), String> {
    let dacl = Dacl::of(sddl).map_err(|e| not_yours(&held.path, &e.to_string()))?;
    unsafe {
        SetSecurityInfo(
            held.opened.0,
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | protection,
            None,
            None,
            Some(dacl.acl),
            None,
        )
    }
    .ok()
    .map_err(|e| not_yours(&held.path, &e.to_string()))
}

/// [set_dacl] on what is at `path`, for the tests that need an object with certain rights.
#[cfg(test)]
fn set_rights(
    path: &Path,
    sddl: &str,
    protection: OBJECT_SECURITY_INFORMATION,
    user: &Sid,
) -> Result<(), String> {
    set_dacl(&inspect(path, user)?, sddl, protection)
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

/// Looks at everything in `dir` without changing anything and holds every folder in it and every file that
/// needs a reset: a link, a file with a second name, an object of another owner, one whose rights the user
/// may not change, or one that is not where its folder says refuses the folder.
fn audit(dir: &Held, user: &Sid, held: &mut Vec<Held>) -> Result<(), String> {
    let unreadable = |e: io::Error| {
        format!(
            "Der Ordner {} lässt sich nicht lesen: {e}",
            dir.path.display()
        )
    };
    for entry in fs::read_dir(&dir.path).map_err(unreadable)? {
        let item =
            inspect_at(&dir.path.join(entry.map_err(unreadable)?.file_name()), user)?.kept(user)?;
        if item.is_folder {
            audit(&item, user, held)?;
        }
        if item.is_folder || needs_reset(&item.rights, user) {
            held.push(item);
        }
    }
    Ok(())
}

/// Holds every folder between the root of the drive and `folder` (not the root itself, a volume may be
/// mounted there): none is a link, and each lies in the one above it, so the path that is opened next leads
/// where it says. Returns the handles and the place of the last one.
fn hold_ancestors(folder: &Path) -> Result<(Vec<Opened>, Option<PathBuf>), String> {
    let mut chain: Vec<&Path> = folder
        .ancestors()
        .skip(1)
        .filter(|ancestor| ancestor.parent().is_some())
        .collect();
    chain.reverse();
    let mut held = Vec::new();
    let mut above: Option<PathBuf> = None;
    for ancestor in chain {
        let opened = Opened::keep(ancestor).map_err(|e| not_yours(ancestor, &e.to_string()))?;
        let attributes = opened
            .information()
            .map_err(|e| not_yours(ancestor, &e.to_string()))?
            .dwFileAttributes;
        if attributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
            return Err(linked(ancestor));
        }
        let found = opened
            .final_path()
            .map_err(|why| not_yours(ancestor, &why))?;
        require_inside(ancestor, &found, above.as_deref())?;
        above = Some(found);
        held.push(opened);
    }
    Ok((held, above))
}

/// Whether `found` lies directly in `above` (when there is a folder above): else a link in the path
/// leads somewhere else than the path says.
fn require_inside(wanted: &Path, found: &Path, above: Option<&Path>) -> Result<(), String> {
    match (above, found.parent()) {
        (Some(above), Some(parent)) if !same_place(above, parent) => Err(moved(wanted, found)),
        _ => Ok(()),
    }
}

fn no_acls(path: &Path) -> String {
    format!(
        "Der Datenträger von {} speichert keine Zugriffsrechte (etwa FAT oder exFAT): Dort lässt sich der Datenordner nicht schützen. Bitte wähle einen Ordner auf einer NTFS-Platte.",
        path.display()
    )
}

fn require_persistent_acls(flags: u32, path: &Path) -> Result<(), String> {
    if flags & PERSISTENT_ACLS == 0 {
        Err(no_acls(path))
    } else {
        Ok(())
    }
}

/// Gives `folder` the rights of a data folder (protected, the user, the system and the administrators)
/// and takes every other grant out of what is in it. The folder, and everything in it, is looked at first
/// and a refusal leaves all as it was: a link or a hard link inside, an owner other than the three, rights
/// the user may not change. The folders and what needs a reset stay open from that look to the end and the
/// rights are set through exactly those handles, so nothing that is swapped in between is reached. After
/// the change the folder is looked at once more: what appeared meanwhile refuses it, and the rights stay as
/// they are then. Everything the folder holds inherits from it; only what has a grant of its own for others
/// is reset by hand. A link is never followed.
pub fn restrict_folder(folder: &Path, user: &Sid) -> Result<(), String> {
    restrict_with(folder, user, &|| {}, &|| {})
}

/// [restrict_folder], with `after_look` run after the first look and before the first change, and
/// `after_change` after the rights of the folder are set (for the tests: what somebody could do then).
fn restrict_with(
    folder: &Path,
    user: &Sid,
    after_look: &dyn Fn(),
    after_change: &dyn Fn(),
) -> Result<(), String> {
    let (_ancestors, above) = hold_ancestors(folder)?;
    let root = inspect(folder, user)?.kept(user)?;
    if !root.is_folder {
        return Err(not_yours(folder, "es ist kein Ordner"));
    }
    require_inside(folder, &root.path, above.as_deref())?;
    require_persistent_acls(
        root.opened
            .volume_flags()
            .map_err(|e| not_yours(folder, &e.to_string()))?,
        folder,
    )?;
    let mut held = Vec::new();
    audit(&root, user, &mut held)?;
    after_look();
    set_dacl(
        &root,
        &data_folder_rights(user),
        PROTECTED_DACL_SECURITY_INFORMATION,
    )?;
    reset(&held, user)?;
    after_change();
    // What an account with access to the folder made while it was being looked at is found now.
    let mut meanwhile = Vec::new();
    audit(&root, user, &mut meanwhile).map_err(|why| {
        format!("{why} Der Ordner hat sich während der Einrichtung geändert: Seine Rechte sind schon beschränkt, Zettel richtet ihn aber nicht ein.")
    })?;
    reset(&meanwhile, user)
}

/// Takes the own rights away from what has some for others, so that it inherits from its folder again.
fn reset(held: &[Held], user: &Sid) -> Result<(), String> {
    held.iter()
        .filter(|item| needs_reset(&item.rights, user))
        .try_for_each(|item| set_dacl(item, INHERITED_ONLY, UNPROTECTED_DACL_SECURITY_INFORMATION))
}

/// Whether the rights are those of a data folder and nothing else: protected, nothing inherited, the user,
/// the system and the administrators.
fn is_closed_to_others(rights: &Rights, user: &Sid) -> bool {
    let wanted = BTreeSet::from([user.as_str(), SYSTEM_SID, ADMINISTRATORS_SID]);
    rights.protected
        && rights.entries.iter().all(|entry| !entry.inherited)
        && rights
            .entries
            .iter()
            .map(|entry| entry.sid.as_str())
            .collect::<BTreeSet<_>>()
            == wanted
}

/// Makes the folder `folder` below one that exists, with the rights of a data folder from the first moment:
/// the system makes it with them, so there is no time in which it inherits what the folder above grants.
/// The folder above is held while it is made, and the volume must store rights. A folder that is already
/// there is refused (somebody else may have made it, with rights of its own). What was made is checked on its
/// handle: it lies in the folder that was held, is no link, an owner of the three has it, and it has exactly
/// the rights of a data folder; else it is removed again.
pub fn create_protected_folder(folder: &Path, user: &Sid) -> Result<(), String> {
    let parent = folder
        .parent()
        .ok_or_else(|| not_yours(folder, "es hat keinen übergeordneten Ordner"))?;
    let above = Opened::keep(parent).map_err(|e| not_yours(parent, &e.to_string()))?;
    let information = above
        .information()
        .map_err(|e| not_yours(parent, &e.to_string()))?;
    if information.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
        return Err(linked(parent));
    }
    require_persistent_acls(
        above
            .volume_flags()
            .map_err(|e| not_yours(parent, &e.to_string()))?,
        folder,
    )?;
    let above_place = above.final_path().map_err(|why| not_yours(parent, &why))?;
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
    let checked = inspect(folder, user).and_then(|made| {
        require_inside(folder, &made.path, Some(&above_place))?;
        if made.is_folder && is_closed_to_others(&made.rights, user) {
            Ok(())
        } else {
            Err(not_yours(
                folder,
                "der neue Ordner hat nicht genau die Rechte eines Datenordners",
            ))
        }
    });
    if checked.is_err() {
        // It was made a moment ago, by this call: nothing of the user's goes with it.
        let _ = fs::remove_dir(folder);
    }
    checked
}

fn deletable_message(path: &Path) -> String {
    format!(
        "Zettel richtet den Datenordner nicht unter {} ein: Dort darf ein anderes Konto den Ordner umbenennen oder löschen und könnte dem Server damit einen fremden Ordner unterschieben. Bitte wähle einen Ordner, den nur du, das System und die Administratoren verändern dürfen, etwa unter deinem Benutzerordner.",
        path.display()
    )
}

/// What `sid` is granted on the folder `rights` belong to itself (not what it only passes on). Only allow
/// entries count; a deny entry is not taken off again, so an account that the folder both grants and denies
/// a right is counted as holding it.
fn granted_to(rights: &Rights, sid: &str) -> u32 {
    rights
        .entries
        .iter()
        .filter(|entry| entry.allow && !entry.inherit_only && entry.sid == sid)
        .fold(0, |granted, entry| granted | entry.mask)
}

fn owned_by_others_message(path: &Path, owner: &str) -> String {
    format!(
        "Zettel richtet den Datenordner nicht unter {} ein: Der Ordner gehört dem Benutzer {owner}, nicht dir, den Administratoren oder dem System. Wer einen Ordner besitzt, darf seine Rechte ändern und ihn ersetzen und könnte dem Server damit einen fremden Ordner unterschieben. Bitte wähle einen Ordner, den nur du, das System und die Administratoren verändern dürfen, etwa unter deinem Benutzerordner.",
        path.display()
    )
}

/// Whether `rights` give somebody but the three one of the rights in `mask` on the folder itself. What an
/// entry gives only to what is below does not count, nor does "creator owner", which applies to nobody on
/// the folder itself.
///
/// Inside the profile (`program` is the rights of the folder of the server program) one kind of entry does
/// not count either: one whose account holds the same rights on the folder of the program, so that it can
/// replace the program already. Where an entry comes from does not matter: the source of an inherited entry
/// may pass it on only (inherit-only), which is not judged above, so it is judged here like any other.
fn gives_others(rights: &Rights, user: &Sid, mask: u32, program: Option<&Rights>) -> bool {
    rights.entries.iter().any(|entry| {
        let concerned = entry.mask & mask;
        let excused =
            program.is_some_and(|program| concerned & !granted_to(program, &entry.sid) == 0);
        entry.is_foreign(user)
            && !entry.inherit_only
            && entry.sid != CREATOR_OWNER_SID
            && concerned != 0
            && !excused
    })
}

/// Whether the account `sid` may replace the folder of the server program (`program` are its rights):
/// delete it, or change its rights or owner.
fn may_replace(program: &Rights, sid: &str) -> bool {
    granted_to(program, sid) & DELETING != 0
}

fn read_rights(path: &Path) -> Result<Rights, String> {
    let opened = Opened::open(path, READ_CONTROL.0 | FILE_READ_ATTRIBUTES.0)
        .map_err(|e| not_yours(path, &e.to_string()))?;
    Rights::read(opened.0).map_err(|why| not_yours(path, &why))
}

/// Refuses a data folder that other accounts can replace through a folder above it: an existing folder on
/// the way (below the root of the drive, which is not judged) that others may rename or delete, because
/// they have the right to delete it or the right to delete children on the folder above it; and the
/// deepest existing folder, when the data folder is yet to be made in it, if others may delete children
/// there; the right to change the rights or the owner of such a folder counts like the right to delete it.
/// An existing folder on the way that none of the three owns is refused too (inside the profile unless its
/// owner may replace the folder of the server program).
/// Whoever may replace one of them decides which folder the server starts in. The data folder itself is not
/// judged by its own rights: they are replaced.
///
/// Inside the profile folder of the user only what the reasoning behind the exemption covers is let through:
/// Zettel itself lives there (`%LOCALAPPDATA%\Zettel`), so an account that may replace a folder there may
/// replace the program of the server too, and refusing the data folder would add nothing. That holds for an
/// entry of an account that has the same rights on the folder of the server program (`executable_dir`), and
/// for an owner that may delete that folder or change its rights. Inherited entries are no exception: what a
/// folder above passes on to this one only, the program's folder does not get. A folder in the profile that
/// gives another account rights of its own that the program's folder does not (say `C:\Users\me\Austausch`)
/// is refused like any other, and so is one that another account owns. The data folder is no safer than the
/// profile, but no less safe than the program either.
pub fn check_parents(folder: &Path, user: &Sid, executable_dir: &Path) -> Result<(), String> {
    check_parents_below(folder, user, None, &profile_folder()?, executable_dir)
}

/// The profile folder of the user (`FOLDERID_Profile`), not read from an environment variable that the
/// process or its parent may have changed.
fn profile_folder() -> Result<PathBuf, String> {
    let unreadable = |e: windows::core::Error| format!("Der Benutzerordner ist nicht lesbar: {e}");
    let text = unsafe { SHGetKnownFolderPath(&FOLDERID_Profile, KF_FLAG_DEFAULT, None) }
        .map_err(unreadable)?;
    let path = unsafe { text.to_string() }
        .map(PathBuf::from)
        .map_err(|e| format!("Der Benutzerordner ist nicht lesbar: {e}"));
    unsafe { CoTaskMemFree(Some(text.0.cast_const().cast())) };
    path
}

/// Whether `place` (an existing folder) is `profile` or lies below it, as the system names it (so that a
/// short 8.3 spelling or a different case does not matter).
fn is_in_profile(place: &Path, profile: &Path) -> bool {
    let named = |path: &Path| {
        Opened::keep(path)
            .ok()
            .and_then(|opened| opened.final_path().ok())
            .unwrap_or_else(|| path.to_owned())
    };
    let lowered = |path: PathBuf| PathBuf::from(path.to_string_lossy().to_lowercase());
    lowered(named(place)).starts_with(lowered(named(profile)))
}

/// [check_parents] for the folders below `floor`, which is not judged itself (for the tests: the folders
/// of a PC above a temp folder are not theirs to set), with `profile` as the profile folder.
fn check_parents_below(
    folder: &Path,
    user: &Sid,
    floor: Option<&Path>,
    profile: &Path,
    executable_dir: &Path,
) -> Result<(), String> {
    // A program folder that cannot be read excuses nobody.
    let program = read_rights(executable_dir).unwrap_or(Rights {
        owner: String::new(),
        protected: false,
        entries: Vec::new(),
    });
    let mut deepest = true;
    for place in folder.ancestors() {
        let Some(above) = place.parent() else {
            break;
        };
        if Some(place) == floor {
            break;
        }
        if !place.exists() {
            continue;
        }
        let first = std::mem::take(&mut deepest);
        let excusing = |folder: &Path| is_in_profile(folder, profile).then_some(&program);
        let own = read_rights(place)?;
        let (own_program, above_program) = (excusing(place), excusing(above));
        // The owner of a folder on the way is one of the three: else he decides what is there. Inside the profile
        // an owner who could replace the program of the server anyway is let through.
        let owner_excused = own_program.is_some_and(|program| may_replace(program, &own.owner));
        if place != folder && !is_trusted(&own.owner, user) && !owner_excused {
            return Err(owned_by_others_message(place, &own.owner));
        }
        let replaceable = (place != folder && gives_others(&own, user, DELETING, own_program))
            || gives_others(&read_rights(above)?, user, DELETING_CHILDREN, above_program)
            || (first
                && place != folder
                && gives_others(&own, user, DELETING_CHILDREN, own_program));
        if replaceable {
            return Err(deletable_message(place));
        }
    }
    Ok(())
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

    /// A data folder (closed, a closed temp folder holds it) with a folder `sub` in it that has a file with a
    /// grant of its own for everyone, so that the file is on the list the reset works through. Next to it, a
    /// folder `target` that grants everyone everything, with a private file of the user's in it.
    struct Swap {
        _dir: crate::testutil::TempDir,
        data: PathBuf,
        sub: PathBuf,
        target_file: PathBuf,
        before: Rights,
    }

    fn swap_setup(user: &Sid) -> Swap {
        let dir = super::super::closed_temp_dir("acl-swap");
        let data = dir.path().join("data");
        let sub = data.join("sub");
        fs::create_dir_all(&sub).unwrap();
        let file = sub.join("f.txt");
        fs::write(&file, b"x").unwrap();
        grant(
            &file,
            &format!("D:(A;;FA;;;{EVERYONE})(A;;FA;;;{})", user.as_str()),
            UNPROTECTED_DACL_SECURITY_INFORMATION,
            user,
        );
        let target = open_target(&dir, "target", user);
        let target_file = target.join("f.txt");
        fs::write(&target_file, b"private").unwrap();
        grant(
            &target_file,
            &format!("D:P(A;;FA;;;{})", user.as_str()),
            PROTECTED_DACL_SECURITY_INFORMATION,
            user,
        );
        let before = rights_of(&target_file);
        Swap {
            _dir: dir,
            data,
            sub,
            target_file,
            before,
        }
    }

    #[test]
    fn a_folder_swapped_for_a_junction_after_the_look_cannot_redirect_the_reset() {
        use std::cell::Cell;

        let user = me();
        let swap = swap_setup(&user);
        let target = swap.target_file.parent().unwrap().to_owned();
        let renamed = Cell::new(false);
        // What another account with the right to rename the folder would do once the look is over.
        let swapping = || {
            let moved = swap.sub.with_extension("old");
            if fs::rename(&swap.sub, &moved).is_ok() {
                renamed.set(true);
                junction(&swap.sub, &target);
            }
        };

        let result = restrict_with(&swap.data, &user, &swapping, &|| {});

        assert!(
            !renamed.get(),
            "a folder that was looked at cannot be moved"
        );
        assert!(result.is_ok(), "{result:?}");
        assert_eq!(
            rights_of(&swap.target_file),
            swap.before,
            "the private file of the user's was not opened to everyone"
        );
        let reset = rights_of(&swap.sub.join("f.txt"));
        assert_eq!(principals(&reset), the_three(&user));
    }

    /// A file of the user's that the user may not read (a deny for the data), with the grant of its own that puts
    /// it on the reset list when `shared`: its rights can be read and changed, but it cannot be held so that
    /// nobody replaces it.
    fn unreadable_file(data: &Path, user: &Sid, shared: bool) -> PathBuf {
        let file = data.join("zettel.db");
        fs::write(&file, b"x").unwrap();
        let mine = format!("(D;;0x1;;;{0})(A;;FA;;;{0})", user.as_str());
        let (sddl, protection) = if shared {
            (
                format!("D:{mine}(A;;FA;;;{EVERYONE})"),
                UNPROTECTED_DACL_SECURITY_INFORMATION,
            )
        } else {
            (format!("D:P{mine}"), PROTECTED_DACL_SECURITY_INFORMATION)
        };
        grant(&file, &sddl, protection, user);
        file
    }

    #[test]
    fn a_file_on_the_reset_list_that_cannot_be_held_is_refused_and_nothing_is_changed() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-unholdable");
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        let file = unreadable_file(&data, &user, true);
        assert!(
            Opened::hold(&file).is_ok_and(|(_, data_right)| !data_right),
            "control: the file can only be held without the data right"
        );
        let paths = [data.as_path(), file.as_path()];
        let before = snapshot(&paths);

        let error = restrict_folder(&data, &user).unwrap_err();

        assert!(error.contains("festhalten"), "{error}");
        assert!(error.contains("zettel.db"), "{error}");
        assert_eq!(snapshot(&paths), before);
    }

    #[test]
    fn a_file_that_is_only_looked_at_needs_no_hold() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-unholdable-closed");
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        // Closed to others already: nothing is reset, the file is looked at and let go.
        let file = unreadable_file(&data, &user, false);

        restrict_folder(&data, &user).unwrap();

        assert!(file.exists());
    }

    #[test]
    fn a_file_on_the_list_cannot_be_replaced_after_the_look_either() {
        use std::cell::Cell;

        let user = me();
        let swap = swap_setup(&user);
        let file = swap.sub.join("f.txt");
        let replaced = Cell::new(false);
        let replacing = || {
            replaced.set(fs::rename(&file, swap.sub.join("g.txt")).is_ok());
        };

        restrict_with(&swap.data, &user, &replacing, &|| {}).unwrap();

        assert!(!replaced.get());
    }

    #[test]
    fn something_that_appears_after_the_rights_are_set_refuses_the_folder_and_the_rights_stay() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-late");
        let outside = open_target(&dir, "outside", &user);
        let secret = outside.join("secret.txt");
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        let link = data.join("late");
        let before = rights_of(&secret);

        let error = restrict_with(&data, &user, &|| {}, &|| junction(&link, &outside)).unwrap_err();

        assert!(error.contains("Verknüpfung"), "{error}");
        assert!(error.contains("während der Einrichtung"), "{error}");
        let folder = rights_of(&data);
        assert!(folder.protected);
        assert_eq!(
            principals(&folder),
            the_three(&user),
            "the rights stay narrowed"
        );
        assert_eq!(rights_of(&secret), before);
        fs::remove_dir(&link).unwrap();
    }

    #[test]
    fn a_file_with_a_second_name_refuses_the_folder_and_nothing_is_changed() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-hardlink");
        let outside = open_target(&dir, "outside", &user);
        let secret = outside.join("secret.txt");
        let data = dir.path().join("data");
        fs::create_dir(&data).unwrap();
        let name = data.join("h.txt");
        fs::hard_link(&secret, &name).unwrap();
        let paths = [outside.as_path(), secret.as_path(), data.as_path()];
        let before = snapshot(&paths);

        let error = restrict_folder(&data, &user).unwrap_err();

        assert!(error.contains("Hardlink"), "{error}");
        // Named by the place the system reports, which may spell the folders above it in full (no 8.3 names).
        assert!(error.contains("data\\h.txt"), "{error}");
        assert_eq!(snapshot(&paths), before);
    }

    #[test]
    fn a_folder_below_a_link_is_refused_by_the_layer_that_changes_the_rights_too() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-ancestor-link");
        let real = dir.path().join("real");
        fs::create_dir_all(real.join("data")).unwrap();
        let link = dir.path().join("link");
        junction(&link, &real);
        let before = rights_of(&real.join("data"));

        let error = restrict_folder(&link.join("data"), &user).unwrap_err();

        assert!(error.contains("Verknüpfung"), "{error}");
        assert_eq!(rights_of(&real.join("data")), before);
        fs::remove_dir(&link).unwrap();
    }

    #[test]
    fn a_handle_must_be_where_the_path_says() {
        let (above, inside) = (Path::new(r"C:\Data\Zettel"), Path::new(r"c:\data\zettel\x"));

        assert!(require_inside(inside, inside, None).is_ok());
        assert!(
            require_inside(inside, inside, Some(above)).is_ok(),
            "case does not count"
        );
        assert!(require_inside(inside, Path::new(r"C:\Other\x"), Some(above)).is_err());
        assert!(require_inside(inside, Path::new(r"C:\Data\Zettel\y\x"), Some(above)).is_err());
    }

    #[test]
    fn a_volume_without_stored_rights_is_refused_and_this_one_stores_them() {
        let dir = TempDir::new("acl-volume");
        let opened = Opened::open(dir.path(), FILE_READ_ATTRIBUTES.0).unwrap();

        assert!(require_persistent_acls(opened.volume_flags().unwrap(), dir.path()).is_ok());
        let error = require_persistent_acls(0, dir.path()).unwrap_err();
        assert!(error.contains("keine Zugriffsrechte"), "{error}");
        assert!(error.contains("NTFS"), "{error}");
    }

    #[test]
    fn only_exactly_the_rights_of_a_data_folder_count_as_closed() {
        let user = me();
        let closed = |entries: Vec<Entry>, protected| Rights {
            owner: user.as_str().to_owned(),
            protected,
            entries,
        };
        let three = || {
            vec![
                entry(user.as_str(), true, u32::MAX, false),
                entry(SYSTEM_SID, true, u32::MAX, false),
                entry(ADMINISTRATORS_SID, true, u32::MAX, false),
            ]
        };
        assert!(is_closed_to_others(&closed(three(), true), &user));

        assert!(
            !is_closed_to_others(&closed(three(), false), &user),
            "not protected"
        );
        let mut more = three();
        more.push(entry("S-1-5-11", true, READ_AND_RUN, false));
        assert!(
            !is_closed_to_others(&closed(more, true), &user),
            "a fourth entry"
        );
        assert!(
            !is_closed_to_others(&closed(three()[..2].to_vec(), true), &user),
            "one is missing"
        );
        let mut inherited = three();
        inherited[0].inherited = true;
        assert!(
            !is_closed_to_others(&closed(inherited, true), &user),
            "inherited"
        );
    }

    /// A folder below a closed temp folder with the entries `extra` on top of the user's own full control
    /// (inheritable, protected): a stand-in for the folders above a data folder.
    fn parent_with(dir: &TempDir, name: &str, extra: &str, user: &Sid) -> PathBuf {
        closed_folder_with(&dir.path().join(name), extra, user)
    }

    fn closed_folder_with(folder: &Path, extra: &str, user: &Sid) -> PathBuf {
        let folder = folder.to_owned();
        fs::create_dir_all(&folder).unwrap();
        grant(
            &folder,
            &format!("D:P(A;OICI;FA;;;{}){extra}", user.as_str()),
            PROTECTED_DACL_SECURITY_INFORMATION,
            user,
        );
        folder
    }

    /// The profile of a PC that no temp folder lies in: nothing is judged to be inside it.
    const NO_PROFILE: &str = r"Z:\no-profile";

    fn parents_of(data: &Path, floor: &Path, user: &Sid) -> Result<(), String> {
        check_parents_below(
            data,
            user,
            Some(floor),
            Path::new(NO_PROFILE),
            Path::new(NO_PROFILE),
        )
    }

    #[test]
    fn a_folder_that_others_may_rename_or_delete_refuses_a_data_folder_below_it() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-parents");
        let floor = dir.path().to_owned();

        for (name, extra) in [
            ("modify", "(A;OICI;0x1301bf;;;BU)".to_owned()),
            ("delete", "(A;OICI;SD;;;BU)".to_owned()),
            ("full", format!("(A;OICI;FA;;;{EVERYONE})")),
            ("delete-child", "(A;OICI;0x40;;;AU)".to_owned()),
            ("write-dac", "(A;OICI;WD;;;BU)".to_owned()),
            ("write-owner", "(A;OICI;WO;;;BU)".to_owned()),
        ] {
            let parent = parent_with(&dir, name, &extra, &user);
            let data = parent.join("data");

            let error = parents_of(&data, &floor, &user).unwrap_err();

            assert!(
                error.contains(&parent.display().to_string()),
                "{name}: {error}"
            );
            assert!(error.contains("umbenennen oder löschen"), "{name}: {error}");
        }
    }

    #[test]
    fn the_right_to_change_the_rights_or_the_owner_of_the_folder_above_counts_too() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-parents-dac");
        let floor = dir.path().to_owned();

        for (name, grant) in [("dac", "(A;;WD;;;BU)"), ("owner", "(A;;WO;;;BU)")] {
            let grand = parent_with(&dir, name, grant, &user);
            let parent = grand.join("parent");
            fs::create_dir(&parent).unwrap();
            self::grant(
                &parent,
                &format!("D:P(A;OICI;FA;;;{})", user.as_str()),
                PROTECTED_DACL_SECURITY_INFORMATION,
                &user,
            );

            let error = parents_of(&parent.join("data"), &floor, &user).unwrap_err();

            assert!(
                error.contains(&parent.display().to_string()),
                "{name}: {error}"
            );
        }
    }

    #[test]
    fn a_folder_on_the_way_that_none_of_the_three_owns_is_refused_outside_the_profile() {
        let user = me();
        // The folder of Windows belongs to TrustedInstaller, and its rights give others nothing to delete.
        let windows = Path::new(r"C:\Windows");
        let data = windows.join("Zettel Server");
        let program = Path::new(NO_PROFILE);
        let outside = check_parents_below(&data, &user, None, Path::new(NO_PROFILE), program);
        let inside = check_parents_below(&data, &user, None, windows, program);

        let error = outside.unwrap_err();
        assert!(error.contains("gehört dem Benutzer"), "{error}");
        assert!(error.contains(r"C:\Windows"), "{error}");
        // Inside the profile it is refused as well, as the program folder does not give TrustedInstaller the
        // right to replace it (here it cannot even be read).
        let inside = inside.unwrap_err();
        assert!(inside.contains("gehört dem Benutzer"), "{inside}");
    }

    #[test]
    fn an_account_may_replace_the_program_folder_with_delete_or_the_rights_and_not_without() {
        let rights = |entries| Rights {
            owner: String::new(),
            protected: false,
            entries,
        };
        let granting =
            |mask, allow, inherit_only| rights(vec![entry("S-1-5-11", allow, mask, inherit_only)]);

        for mask in [
            DELETE.0,
            WRITE_DAC.0,
            WRITE_OWNER.0,
            GENERIC_ALL.0,
            0x1301bf,
        ] {
            assert!(
                may_replace(&granting(mask, true, false), "S-1-5-11"),
                "{mask:#x}"
            );
        }
        assert!(!may_replace(
            &granting(READ_AND_RUN, true, false),
            "S-1-5-11"
        ));
        assert!(
            !may_replace(&granting(0x1301bf, false, false), "S-1-5-11"),
            "a deny grants nothing"
        );
        assert!(
            !may_replace(&granting(0x1301bf, true, true), "S-1-5-11"),
            "passed on only"
        );
        assert!(
            !may_replace(&granting(0x1301bf, true, false), "S-1-5-32-545"),
            "another account"
        );
    }

    #[test]
    fn a_folder_whose_own_parent_may_delete_children_for_others_is_refused() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-parents-grand");
        let floor = dir.path().to_owned();
        // The grandparent lets others delete what is in it; the parent is closed itself.
        let grand = parent_with(&dir, "grand", "(A;;0x40;;;BU)", &user);
        let parent = grand.join("parent");
        fs::create_dir(&parent).unwrap();
        grant(
            &parent,
            &format!("D:P(A;OICI;FA;;;{})", user.as_str()),
            PROTECTED_DACL_SECURITY_INFORMATION,
            &user,
        );

        let error = parents_of(&parent.join("data"), &floor, &user).unwrap_err();

        assert!(error.contains(&parent.display().to_string()), "{error}");
    }

    #[test]
    fn closed_folders_and_rights_that_do_not_replace_a_folder_pass() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-parents-ok");
        let floor = dir.path().to_owned();
        let passing = [
            ("closed", String::new()),
            ("read", format!("(A;OICI;0x1200a9;;;{EVERYONE})")),
            ("only-below", "(A;OICIIO;FA;;;BU)".to_owned()),
            ("creator-owner", "(A;OICI;FA;;;CO)".to_owned()),
            ("denied", "(D;OICI;FA;;;BU)".to_owned()),
        ];
        for (name, extra) in passing {
            let parent = parent_with(&dir, name, &extra, &user);

            let existing = parents_of(&parent.join("data"), &floor, &user);
            fs::create_dir(parent.join("data")).unwrap();
            let present = parents_of(&parent.join("data"), &floor, &user);

            assert!(existing.is_ok(), "{name}: {existing:?}");
            assert!(present.is_ok(), "{name}: {present:?}");
        }
    }

    /// \`profile\` with \`AppData\Local\` in it that gives the account \`BU\` "Modify" (what a sandbox account has
    /// there), and \`Zettel\server\` below that, which inherits it: the folder of the server program.
    fn profile_with_sandbox(dir: &TempDir, user: &Sid) -> (PathBuf, PathBuf, PathBuf) {
        let profile = parent_with(dir, "profile", "", user);
        let local = closed_folder_with(
            &profile.join("AppData").join("Local"),
            "(A;OICI;0x1301bf;;;BU)",
            user,
        );
        let program = local.join("Zettel").join("server");
        fs::create_dir_all(&program).unwrap();
        assert!(
            granted_to(&rights_of(&program), "S-1-5-32-545") & DELETE.0 != 0,
            "control: the program folder inherits the grant"
        );
        (profile, local, program)
    }

    #[test]
    fn in_the_profile_a_grant_that_the_program_folder_has_too_is_let_through_and_another_is_not() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-parents-profile");
        let floor = dir.path().to_owned();
        let (profile, local, program) = profile_with_sandbox(&dir, &user);
        let check = |data: &Path, program: &Path| {
            check_parents_below(data, &user, Some(&floor), &profile, program)
        };
        // Another account with rights of its own on a folder the program does not live in.
        let exchange =
            closed_folder_with(&profile.join("Austausch"), "(A;OICI;0x1301bf;;;WD)", &user);
        let deleting = closed_folder_with(&profile.join("Loeschen"), "(A;OICI;0x40;;;WD)", &user);

        assert!(check(&local.join("Zettel Server"), &program).is_ok());
        for refused in [&exchange, &deleting] {
            let error = check(&refused.join("Zettel Server"), &program).unwrap_err();
            assert!(error.contains(&refused.display().to_string()), "{error}");
        }
        // Control: without the folder of the program the sandbox grant is refused too.
        let missing = profile.join("nothing");
        let error = check(&local.join("Zettel Server"), &missing).unwrap_err();
        assert!(error.contains(&local.display().to_string()), "{error}");
    }

    /// A folder in the profile that passes "Modify" on to what is below it only and has no right of its own
    /// worth a look (add subfolders): nothing on it itself gives the account `BU` a way to replace it, but
    /// what is made below it (`sub`) inherits "Modify", and the account may rename or delete that.
    #[test]
    fn in_the_profile_an_inherited_grant_is_refused_unless_the_program_folder_has_it_too() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-parents-inherited");
        let floor = dir.path().to_owned();
        let (profile, _local, sandbox_program) = profile_with_sandbox(&dir, &user);
        let closed_program = closed_folder_with(&profile.join("Zettel"), "", &user);
        let exchange = closed_folder_with(
            &profile.join("Austausch"),
            "(A;OICIIO;0x1301bf;;;BU)(A;;0x4;;;BU)",
            &user,
        );
        let sub = exchange.join("sub");
        fs::create_dir(&sub).unwrap();
        let data = sub.join("Zettel Server");
        let check =
            |program: &Path| check_parents_below(&data, &user, Some(&floor), &profile, program);
        assert!(
            granted_to(&rights_of(&sub), "S-1-5-32-545") & DELETE.0 != 0
                && rights_of(&sub)
                    .entries
                    .iter()
                    .all(|entry| entry.inherited || entry.sid != "S-1-5-32-545"),
            "control: `sub` has the grant only by inheritance"
        );
        assert_eq!(
            granted_to(&rights_of(&exchange), "S-1-5-32-545") & DELETING,
            0,
            "control: the folder it comes from gives nothing to delete itself"
        );

        let refused = check(&closed_program).unwrap_err();

        assert!(refused.contains(&sub.display().to_string()), "{refused}");
        assert!(
            check(&sandbox_program).is_ok(),
            "control: a program folder that gives the account the same rights excuses it"
        );
        assert!(
            check_parents_below(
                &data,
                &user,
                Some(&floor),
                Path::new(NO_PROFILE),
                &closed_program
            )
            .is_err(),
            "control: outside the profile it is refused too"
        );
    }

    /// Gives the folder in the profile to another account, which only an elevated process can do: run by
    /// windows-setup.yml.
    #[test]
    #[ignore = "gives a folder to another owner, which needs an elevated process; run by windows-setup.yml"]
    fn a_parent_of_another_owner_in_the_profile_is_refused_unless_it_may_replace_the_program() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-parents-owner");
        let floor = dir.path().to_owned();
        let profile = parent_with(&dir, "profile", "", &user);
        let foreign = closed_folder_with(&profile.join("Fremd"), "", &user);
        let data = foreign.join("Zettel Server");
        set_owner(&foreign, EVERYONE).unwrap();
        let closed = closed_folder_with(&profile.join("closed"), "", &user);
        let deleting = closed_folder_with(&profile.join("deleting"), "(A;;SD;;;WD)", &user);
        let rights_changing = closed_folder_with(&profile.join("rights"), "(A;;WD;;;WD)", &user);
        let check =
            |program: &Path| check_parents_below(&data, &user, Some(&floor), &profile, program);

        let error = check(&closed).unwrap_err();

        assert!(error.contains("gehört dem Benutzer"), "{error}");
        assert!(error.contains(&foreign.display().to_string()), "{error}");
        for program in [&deleting, &rights_changing] {
            assert!(check(program).is_ok(), "{program:?}: {:?}", check(program));
        }
    }

    #[test]
    fn the_profile_is_read_from_the_system_and_holds_the_default_place_of_the_server() {
        let profile = profile_folder().unwrap();
        let Some(local) = std::env::var_os("LOCALAPPDATA") else {
            return;
        };

        assert!(profile.is_dir(), "{profile:?}");
        assert!(
            is_in_profile(Path::new(&local), &profile),
            "{local:?} {profile:?}"
        );
        assert!(!is_in_profile(Path::new(r"C:\Windows"), &profile));
    }

    #[test]
    fn the_data_folder_itself_is_not_judged_by_its_own_rights() {
        let user = me();
        let dir = super::super::closed_temp_dir("acl-parents-self");
        let floor = dir.path().to_owned();
        let parent = parent_with(&dir, "parent", "", &user);
        let data = parent.join("data");
        fs::create_dir(&data).unwrap();
        grant(
            &data,
            &format!("D:(A;OICI;FA;;;{EVERYONE})(A;OICI;FA;;;{})", user.as_str()),
            UNPROTECTED_DACL_SECURITY_INFORMATION,
            &user,
        );

        assert!(parents_of(&data, &floor, &user).is_ok());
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
        // Named by the place the system reports, which may spell the folders above it in full (no 8.3 names).
        assert!(error.contains("data\\link"), "{error}");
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

    /// The folders above the default data folder of the server (`%LOCALAPPDATA%\Zettel Server`) are the
    /// user's own on a PC as Windows sets it up. Not run on a developer's PC: an account there (a sandbox, say)
    /// may hold "Modify" of its own on `AppData\Local`, which the check lets through only when the folder of the
    /// installed server program has it too; with Zettel not installed it rightly refuses.
    #[test]
    #[ignore = "depends on the explicit grants on the profile of the machine and on an installed Zettel, which a developer's PC may not match; run by windows-setup.yml on a runner"]
    fn the_default_place_of_the_server_data_passes_on_a_runner() {
        let local = std::env::var_os("LOCALAPPDATA").unwrap();
        let data = Path::new(&local).join("Zettel Server");

        let program = Path::new(&local).join("Zettel").join("server");

        let result = check_parents(&data, &me(), &program);

        assert!(result.is_ok(), "{result:?}");
    }
}
