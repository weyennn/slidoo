import { inflateRawSync } from 'node:zlib';
import { UserError } from './errors.mjs';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
// A .docx body is a few MB of XML at most; these cap zip bombs (single & multi-entry).
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;

/**
 * Read selected entries from a zip archive (enough for .docx: stored and
 * deflated entries, no zip64, no encryption).
 * `wanted` is a list of names or a predicate on the name.
 * @returns {Map<string, Buffer>} entries found, keyed by name
 */
export function readZipEntries(buffer, wanted, { label = 'DOCX', maxEntries = Infinity, maxTotalBytes = MAX_TOTAL_BYTES } = {}) {
  const matches = typeof wanted === 'function' ? wanted : ((names) => (name) => names.has(name))(new Set(wanted));
  const limit = typeof wanted === 'function' ? maxEntries : wanted.length;
  const found = new Map();
  let totalBytes = 0;

  let eocd = -1;
  const lowest = Math.max(0, buffer.length - 22 - 0xffff);
  for (let i = buffer.length - 22; i >= lowest; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new UserError(`File ini bukan dokumen ${label} yang valid.`);

  const total = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);

  for (let i = 0; i < total && found.size < limit; i++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;

    if (!matches(name)) continue;
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_SIGNATURE) {
      throw new UserError(`File ${label} rusak dan tidak bisa dibaca.`);
    }
    const dataStart =
      localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    if (dataStart > buffer.length || compressedSize > buffer.length - dataStart) {
      throw new UserError(`File ${label} rusak dan tidak bisa dibaca.`);
    }
    const data = buffer.subarray(dataStart, dataStart + compressedSize);
    let out;
    if (method === 0) {
      if (compressedSize > MAX_ENTRY_BYTES) {
        throw new UserError(`File ${label} terlalu besar untuk dibaca.`);
      }
      out = Buffer.from(data);
    } else if (method === 8) {
      try {
        out = inflateRawSync(data, { maxOutputLength: MAX_ENTRY_BYTES });
      } catch {
        throw new UserError(`File ${label} rusak atau terlalu besar untuk dibaca.`);
      }
    } else {
      throw new UserError(`File ${label} memakai kompresi yang tidak didukung.`);
    }
    totalBytes += out.length;
    if (totalBytes > maxTotalBytes) {
      throw new UserError(`File ${label} terlalu besar untuk dibaca.`);
    }
    found.set(name, out);
  }
  return found;
}
