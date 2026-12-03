/**
 * Word 97–2003 is a Compound File with WordDocument and a table stream at
 * the root. An Excel file with an embedded Word object has no such root
 * streams. Read only the bounded allocation and directory tables here.
 */
const END_OF_CHAIN = 0xffff_fffe;
const NO_ENTRY = 0xffff_ffff;
const HEADER_DIFAT_OFFSET = 76;
const HEADER_DIFAT_COUNT = 109;
const DIRECTORY_ENTRY_BYTES = 128;
const STORAGE = 1;
const STREAM = 2;
const ROOT = 5;

interface DirectoryEntry {
  readonly name: string;
  readonly type: number;
  readonly left: number;
  readonly right: number;
  readonly child: number;
}

export interface LegacyWordFacts {
  readonly macroEnabled: boolean;
  readonly embeddedObjects: boolean;
}

function directory(
  bytes: Buffer,
): readonly (DirectoryEntry | undefined)[] | undefined {
  if (bytes.length < 512 || bytes.readUInt16LE(28) !== 0xfffe) return undefined;
  const version = bytes.readUInt16LE(26);
  const shift = bytes.readUInt16LE(30);
  if (!((version === 3 && shift === 9) || (version === 4 && shift === 12)))
    return undefined;
  const sectorBytes = 2 ** shift;
  const sectorCount = Math.floor(bytes.length / sectorBytes) - 1;
  const count = bytes.readUInt32LE(44);
  if (count === 0 || count > sectorCount) return undefined;
  const slots = sectorBytes / 4;
  const fat: number[] = [];
  const fatIds = new Set<number>();
  const sector = (id: number) =>
    id < sectorCount ? (id + 1) * sectorBytes : undefined;
  const collectFat = (start: number, entries: number) => {
    for (let entry = 0; entry < entries && fat.length < count; entry++) {
      const id = bytes.readUInt32LE(start + entry * 4);
      if (id === NO_ENTRY) continue;
      const offset = sector(id);
      if (offset === undefined || fatIds.has(id)) return false;
      fatIds.add(id);
      fat.push(offset);
    }
    return true;
  };
  if (!collectFat(HEADER_DIFAT_OFFSET, HEADER_DIFAT_COUNT)) return undefined;
  const difatIds = new Set<number>();
  let difat = bytes.readUInt32LE(68);
  for (
    let left = bytes.readUInt32LE(72);
    fat.length < count && left > 0;
    left--
  ) {
    const offset = sector(difat);
    if (offset === undefined || difatIds.has(difat) || fatIds.has(difat))
      return undefined;
    difatIds.add(difat);
    if (!collectFat(offset, slots - 1)) return undefined;
    difat = bytes.readUInt32LE(offset + (slots - 1) * 4);
  }
  if (fat.length !== count) return undefined;

  const entries: (DirectoryEntry | undefined)[] = [];
  const visited = new Set<number>();
  let id = bytes.readUInt32LE(48);
  while (id !== END_OF_CHAIN) {
    const offset = sector(id);
    const allocation = fat[Math.floor(id / slots)];
    if (
      offset === undefined ||
      allocation === undefined ||
      visited.has(id) ||
      fatIds.has(id) ||
      difatIds.has(id)
    )
      return undefined;
    visited.add(id);
    for (
      let pos = offset;
      pos < offset + sectorBytes;
      pos += DIRECTORY_ENTRY_BYTES
    ) {
      entries.push(readEntry(bytes, pos));
    }
    id = bytes.readUInt32LE(allocation + (id % slots) * 4);
  }
  return entries;
}

function readEntry(bytes: Buffer, offset: number): DirectoryEntry | undefined {
  const type = bytes[offset + 66];
  if (type !== STORAGE && type !== STREAM && type !== ROOT) return undefined;
  const size = bytes.readUInt16LE(offset + 64);
  if (size < 2 || size > 64 || size % 2 !== 0) return undefined;
  if (bytes.readUInt16LE(offset + size - 2) !== 0) return undefined;
  return {
    name: bytes.toString("utf16le", offset, offset + size - 2).toLowerCase(),
    type,
    left: bytes.readUInt32LE(offset + 68),
    right: bytes.readUInt32LE(offset + 72),
    child: bytes.readUInt32LE(offset + 76),
  };
}

/** Call only after checking the Compound File magic bytes. */
export function legacyWordFacts(bytes: Buffer): LegacyWordFacts | undefined {
  const entries = directory(bytes);
  const root = entries?.[0];
  if (entries === undefined || root?.type !== ROOT) return undefined;
  const pending = [root.child];
  const visited = new Set<number>();
  const streams = new Set<string>();
  const storages = new Set<string>();
  for (const id of pending) {
    if (id === NO_ENTRY) continue;
    const entry = entries[id];
    if (entry === undefined || visited.has(id) || entry.type === ROOT)
      return undefined;
    visited.add(id);
    if (entry.type === STREAM) streams.add(entry.name);
    if (entry.type === STORAGE) storages.add(entry.name);
    pending.push(entry.left, entry.right);
  }
  if (
    !streams.has("worddocument") ||
    !(streams.has("0table") || streams.has("1table"))
  )
    return undefined;
  return {
    embeddedObjects: storages.has("objectpool"),
    macroEnabled: entries.some(
      (entry) =>
        entry?.type === STORAGE &&
        (entry.name === "macros" ||
          entry.name === "vba" ||
          entry.name === "_vba_project_cur"),
    ),
  };
}
