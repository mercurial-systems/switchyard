"""Rename glyph names in a TrueType font's post table, same length, and fix the checksums.
usage: python3 -I font-glyph-rename.py <font.ttf> <old> <new>
Used once on the vendored Ionicons font (its face glyphs were named after the upstream brand word)."""
import struct, sys

path, old, new = sys.argv[1], sys.argv[2].encode(), sys.argv[3].encode()
assert len(old) == len(new), "names must keep their length so no offset moves"
data = bytearray(open(path, "rb").read())
count = struct.unpack(">H", data[4:6])[0]
tables = {}
for i in range(count):
    entry = 12 + 16 * i
    tag, _, offset, length = struct.unpack(">4sIII", data[entry:entry + 16])
    tables[tag] = (entry, offset, length)

def checksum(blob):
    blob = bytes(blob) + b"\0" * (-len(blob) % 4)
    return sum(struct.unpack(">%dI" % (len(blob) // 4), blob)) & 0xFFFFFFFF

entry, offset, length = tables[b"post"]
segment = bytes(data[offset:offset + length])
hits = segment.count(old)
data[offset:offset + length] = segment.replace(old, new)
struct.pack_into(">I", data, entry + 4, checksum(data[offset:offset + length]))
_, head, _ = tables[b"head"]
struct.pack_into(">I", data, head + 8, 0)
struct.pack_into(">I", data, head + 8, (0xB1B0AFBA - checksum(data)) & 0xFFFFFFFF)
open(path, "wb").write(data)
print(f"renamed {hits} glyph name(s) in {path}")
