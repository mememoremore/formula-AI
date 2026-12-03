import { Inflate, strFromU8 } from 'fflate'
import { DocumentConversionError } from './formula-document'

export const MAX_DOCX_BYTES = 5 * 1024 * 1024
export const MAX_UNPACKED_BYTES = 40 * 1024 * 1024
export const MAX_DOCX_ENTRIES = 2000
interface ZipEntry {
  name: string
  method: number
  crc: number
  size: number
  compressed: number
  start: number
  end: number
}
const fail = (message: string): never => {
  throw new DocumentConversionError(message)
}
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value >>> 0
})
function crc32(bytes: Uint8Array) {
  let value = 0xffffffff
  for (const byte of bytes) value = (value >>> 8) ^ crcTable[(value ^ byte) & 255]!
  return (value ^ 0xffffffff) >>> 0
}
function partName(name: string) {
  return (
    !!name &&
    name.length <= 512 &&
    !/[\\:]/.test(name) &&
    !Array.from(name).some((char) => char.charCodeAt(0) < 32) &&
    !name.startsWith('/') &&
    !name.split('/').some((segment) => ['..', '.', '__proto__'].includes(segment))
  )
}

function zipEntries(data: Buffer): ZipEntry[] {
  if (data.length < 22 || data.length > MAX_DOCX_BYTES)
    return fail('请选择不超过5MiB的有效DOCX文档。')
  const u16 = (offset: number) => {
    if (offset < 0 || offset + 2 > data.length) return fail('Word压缩包结构不完整。')
    return data.readUInt16LE(offset)
  }
  const u32 = (offset: number) => {
    if (offset < 0 || offset + 4 > data.length) return fail('Word压缩包结构不完整。')
    return data.readUInt32LE(offset)
  }
  let eocd = data.length - 22
  while (
    eocd >= Math.max(0, data.length - 65557) &&
    (u32(eocd) !== 0x06054b50 || eocd + 22 + u16(eocd + 20) !== data.length)
  )
    eocd--
  if (
    eocd < Math.max(0, data.length - 65557) ||
    u32(eocd) !== 0x06054b50 ||
    eocd + 22 + u16(eocd + 20) !== data.length
  )
    return fail('文件不是有效的DOCX压缩包。')
  const count = u16(eocd + 10),
    centralSize = u32(eocd + 12),
    centralStart = u32(eocd + 16)
  if (
    u16(eocd + 4) ||
    u16(eocd + 6) ||
    count !== u16(eocd + 8) ||
    count === 65535 ||
    centralStart + centralSize !== eocd
  )
    return fail('暂不支持分卷、ZIP64或不完整Word压缩包。')
  if (count > MAX_DOCX_ENTRIES) return fail('Word解压后超过2000项限制。')
  const entries: ZipEntry[] = [],
    names = new Set<string>(),
    ranges: [number, number][] = []
  let cursor = centralStart,
    total = 0
  for (let index = 0; index < count; index++) {
    if (u32(cursor) !== 0x02014b50) return fail('Word中央目录无效。')
    const flags = u16(cursor + 8),
      method = u16(cursor + 10),
      crc = u32(cursor + 16),
      compressed = u32(cursor + 20),
      size = u32(cursor + 24)
    const nameSize = u16(cursor + 28),
      extraSize = u16(cursor + 30),
      commentSize = u16(cursor + 32),
      offset = u32(cursor + 42)
    const next = cursor + 46 + nameSize + extraSize + commentSize
    if (
      next > eocd ||
      u16(cursor + 34) ||
      size === 0xffffffff ||
      compressed === 0xffffffff ||
      offset === 0xffffffff ||
      flags & 1 ||
      ![0, 8].includes(method)
    )
      return fail('Word压缩条目无效或使用不支持的加密/压缩方式。')
    const nameBytes = data.subarray(cursor + 46, cursor + 46 + nameSize)
    if (!(flags & 0x800) && nameBytes.some((byte) => byte > 127))
      return fail('Word资源名称使用不支持的编码。')
    const name = strFromU8(nameBytes)
    if (!partName(name) || names.has(name)) return fail('Word包路径重复或无效。')
    names.add(name)
    total += size
    if (total > MAX_UNPACKED_BYTES) return fail('Word解压后超过40MiB限制。')
    if (u32(offset) !== 0x04034b50 || u16(offset + 6) !== flags || u16(offset + 8) !== method)
      return fail('Word本地头与中央目录不一致。')
    const localName = u16(offset + 26),
      localExtra = u16(offset + 28),
      start = offset + 30 + localName + localExtra,
      end = start + compressed
    if (
      end > centralStart ||
      localName !== nameSize ||
      !data.subarray(offset + 30, offset + 30 + localName).equals(nameBytes)
    )
      return fail('Word压缩数据越界或名称不一致。')
    let rangeEnd = end
    if (flags & 8) {
      const descriptor = u32(end) === 0x08074b50 ? end + 4 : end
      if (
        u32(descriptor) !== crc ||
        u32(descriptor + 4) !== compressed ||
        u32(descriptor + 8) !== size
      )
        return fail('Word数据描述符与中央目录不一致。')
      rangeEnd = descriptor + 12
      if (rangeEnd > centralStart) return fail('Word数据描述符越界。')
    } else if (
      u32(offset + 14) !== crc ||
      u32(offset + 18) !== compressed ||
      u32(offset + 22) !== size
    )
      return fail('Word本地头与中央目录大小或CRC不一致。')
    if (method === 0 && compressed !== size) return fail('Word未压缩条目大小不一致。')
    ranges.push([offset, rangeEnd])
    entries.push({ name, method, crc, size, compressed, start, end })
    cursor = next
  }
  if (cursor !== eocd) return fail('Word中央目录长度不一致。')
  ranges.sort((a, b) => a[0] - b[0])
  if (
    ranges[0]?.[0] !== 0 ||
    ranges.some((range, index) => index > 0 && range[0] < ranges[index - 1]![1])
  )
    return fail('Word压缩条目重叠或含不支持的前置数据。')
  return entries
}

/** Inspect headers before allocating; actual inflation is metered in 1KiB compressed chunks. */
export function readDocxZip(input: Uint8Array): Record<string, Uint8Array> {
  const data = Buffer.from(input.buffer, input.byteOffset, input.byteLength),
    entries = zipEntries(data)
  const files: Record<string, Uint8Array> = Object.create(null) as Record<string, Uint8Array>
  let total = 0
  for (const entry of entries) {
    let bytes: Buffer
    if (entry.method === 0) bytes = Buffer.from(data.subarray(entry.start, entry.end))
    else {
      const chunks: Buffer[] = []
      let size = 0
      const inflate = new Inflate((chunk) => {
        size += chunk.length
        if (size > entry.size || total + size > MAX_UNPACKED_BYTES)
          fail('Word实际解压大小超过声明或40MiB限制。')
        chunks.push(Buffer.from(chunk))
      })
      try {
        if (entry.start === entry.end) inflate.push(new Uint8Array(), true)
        for (let position = entry.start; position < entry.end; position += 1024)
          inflate.push(
            data.subarray(position, Math.min(position + 1024, entry.end)),
            position + 1024 >= entry.end,
          )
      } catch (cause) {
        if (cause instanceof DocumentConversionError) throw cause
        return fail('Word压缩数据损坏。')
      }
      bytes = Buffer.concat(chunks, size)
    }
    if (bytes.length !== entry.size || crc32(bytes) !== entry.crc)
      return fail('Word实际解压大小或CRC与声明不一致。')
    total += bytes.length
    if (total > MAX_UNPACKED_BYTES) return fail('Word实际解压大小超过40MiB限制。')
    files[entry.name] = bytes
  }
  return files
}
