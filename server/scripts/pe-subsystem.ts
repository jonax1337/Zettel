// The subsystem of a Windows executable (PE file): 3 is a console application, 2 a Windows application,
// which opens no console window. The Zettel Server of the Windows installer is the second kind (plan 6.6);
// Node's own executable is the first.
import { closeSync, openSync, readSync, writeSync } from "node:fs";

export const SUBSYSTEM_WINDOWS_GUI = 2;
export const SUBSYSTEM_WINDOWS_CUI = 3;

const DOS_MAGIC = 0x5a4d; // "MZ"
const PE_SIGNATURE = 0x00004550; // "PE\0\0"
const PE32 = 0x10b;
const PE32_PLUS = 0x20b;
const PE_POINTER_OFFSET = 0x3c;
const COFF_HEADER_SIZE = 20;
/** The same place in the optional header of PE32 and PE32+: the fields before it are the same size in both. */
const SUBSYSTEM_IN_OPTIONAL_HEADER = 68;
/** Enough of the file for the DOS stub, the PE signature, the COFF header and the optional header up to the subsystem. */
const HEADER_BYTES = 4096;

/** Where the 16-bit subsystem field lies in the file whose first bytes are `header`; throws when it is no PE file. */
export function subsystemOffset(header: Buffer): number {
  if (header.length < PE_POINTER_OFFSET + 4 || header.readUInt16LE(0) !== DOS_MAGIC) throw new Error("Keine ausführbare Windows-Datei (kein MZ-Kopf).");
  const peOffset = header.readUInt32LE(PE_POINTER_OFFSET);
  const optionalHeader = peOffset + 4 + COFF_HEADER_SIZE;
  if (optionalHeader + SUBSYSTEM_IN_OPTIONAL_HEADER + 2 > header.length || header.readUInt32LE(peOffset) !== PE_SIGNATURE) {
    throw new Error("Keine ausführbare Windows-Datei (kein PE-Kopf).");
  }
  const magic = header.readUInt16LE(optionalHeader);
  if (magic !== PE32 && magic !== PE32_PLUS) throw new Error(`Unbekanntes PE-Format (${magic.toString(16)}).`);
  return optionalHeader + SUBSYSTEM_IN_OPTIONAL_HEADER;
}

function withFile<T>(path: string, mode: string, use: (fd: number) => T): T {
  const fd = openSync(path, mode);
  try {
    return use(fd);
  } finally {
    closeSync(fd);
  }
}

function locate(fd: number): { offset: number; current: number } {
  const header = Buffer.alloc(HEADER_BYTES);
  const read = readSync(fd, header, 0, HEADER_BYTES, 0);
  const offset = subsystemOffset(header.subarray(0, read));
  return { offset, current: header.readUInt16LE(offset) };
}

export function readSubsystem(path: string): number {
  return withFile(path, "r", (fd) => locate(fd).current);
}

/** Changes the subsystem of the file at `path` from `from` to `to`; it must be `from` now, nothing else is touched. */
export function changeSubsystem(path: string, from: number, to: number): void {
  withFile(path, "r+", (fd) => {
    const { offset, current } = locate(fd);
    if (current !== from) throw new Error(`${path} hat das Subsystem ${current}, erwartet wurde ${from}.`);
    const value = Buffer.alloc(2);
    value.writeUInt16LE(to);
    writeSync(fd, value, 0, 2, offset);
  });
}
