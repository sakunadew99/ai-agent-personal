"""Build Shield's offline adult-site list (apps/mobile/modules/sakuna-shield/android/src/main/assets/adult_domains.gcs).

Source: The Block List Project, porn list (https://github.com/blocklistproject/Lists, Unlicense; the file header says MIT).
Both licences allow bundling. The list is data, never instructions: lines are parsed as "0.0.0.0 domain" and nothing else.

Usage (no network inside this script; download first):
    curl -sSL -o porn.txt https://raw.githubusercontent.com/blocklistproject/Lists/master/porn.txt
    python scripts/adult-list/build.py porn.txt apps/mobile/modules/sakuna-shield/android/src/main/assets/adult_domains.gcs

Format: a Golomb-Rice coded set of 64-bit SHA-256 prefixes (reduced modulo M = n << K). About 21.5 bits per domain, with
a false-match chance of about 1 in a million per lookup. Shield checks the address-bar host and its parent domains.
Read by AdultList.kt (GcsSet). Layout, big-endian:
    b"SKGCS1" | u32 n | u64 M | u8 K | u32 B (entries per index block) | u32 blocks | blocks x (u64 value, u32 bitpos)
    | u32 nbytes | data
Each entry's delta from the previous value (the first from 0) is coded as q = d >> K one-bits, a zero-bit, then the low K
bits, most significant bit first. Index block b holds the value of entry b*B and the bit position just after its code.
"""
from __future__ import annotations

import hashlib
import re
import struct
import sys

K = 20
BLOCK = 1024
# Mostly dead blog pages on big platforms (Tumblr removed adult content in 2018): a large share of the list for little use.
DROP_UNDER = (".tumblr.com", ".blogspot.com")
VALID = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$")


def h64(domain: str) -> int:
    return int.from_bytes(hashlib.sha256(domain.encode("ascii")).digest()[:8], "big")


def read_domains(path: str) -> list[str]:
    out = set()
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            if not line.strip() or line.startswith("#"):
                continue
            parts = line.split()
            if len(parts) < 2 or parts[0] not in ("0.0.0.0", "127.0.0.1"):
                continue
            d = parts[1].strip().lower().rstrip(".")
            if d.startswith("www."):
                d = d[4:]
            if not VALID.match(d) or d.endswith(DROP_UNDER):
                continue
            out.add(d)
    return sorted(out)


class Bits:
    def __init__(self) -> None:
        self.buf = bytearray()
        self.n = 0

    def put(self, bit: int) -> None:
        if self.n % 8 == 0:
            self.buf.append(0)
        if bit:
            self.buf[-1] |= 0x80 >> (self.n % 8)
        self.n += 1

    def put_value(self, v: int, width: int) -> None:
        for i in range(width - 1, -1, -1):
            self.put((v >> i) & 1)


def build(domains: list[str]) -> bytes:
    m = len(domains) << K
    values = sorted({h64(d) % m for d in domains})
    bits = Bits()
    index = []
    prev = 0
    for i, v in enumerate(values):
        d = v - prev
        for _ in range(d >> K):
            bits.put(1)
        bits.put(0)
        bits.put_value(d & ((1 << K) - 1), K)
        prev = v
        if i % BLOCK == 0:
            index.append((v, bits.n))
    head = b"SKGCS1" + struct.pack(">IQBII", len(values), m, K, BLOCK, len(index))
    idx = b"".join(struct.pack(">QI", v, p) for v, p in index)
    return head + idx + struct.pack(">I", len(bits.buf)) + bytes(bits.buf)


def contains(blob: bytes, domain: str) -> bool:
    """Reference reader (same steps as AdultList.kt), used for the self-check below and the Kotlin test vectors."""
    n, m, k, block, blocks = struct.unpack_from(">IQBII", blob, 6)
    off = 6 + struct.calcsize(">IQBII")
    index = [struct.unpack_from(">QI", blob, off + 12 * i) for i in range(blocks)]
    off += 12 * blocks
    (nbytes,) = struct.unpack_from(">I", blob, off)
    data = blob[off + 4: off + 4 + nbytes]
    target = h64(domain) % m
    lo, hi = 0, blocks - 1
    if not index or index[0][0] > target:
        return False
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if index[mid][0] <= target:
            lo = mid
        else:
            hi = mid - 1
    cur, pos = index[lo]
    if cur == target:
        return True
    for _ in range(lo * block + 1, min(n, (lo + 1) * block)):
        q = 0
        while (data[pos >> 3] >> (7 - (pos & 7))) & 1:
            q += 1
            pos += 1
        pos += 1
        r = 0
        for _ in range(k):
            r = (r << 1) | ((data[pos >> 3] >> (7 - (pos & 7))) & 1)
            pos += 1
        cur += (q << k) | r
        if cur == target:
            return True
        if cur > target:
            return False
    return False


def main() -> None:
    src, dst = sys.argv[1], sys.argv[2]
    domains = read_domains(src)
    blob = build(domains)
    with open(dst, "wb") as f:
        f.write(blob)
    step = max(1, len(domains) // 2000)
    missing = [d for d in domains[::step] if not contains(blob, d)]
    print(f"{len(domains)} domains -> {len(blob) / 1e6:.2f} MB ({len(blob) * 8 / len(domains):.1f} bits each); self-check misses: {len(missing)}")
    if missing:
        sys.exit(1)


if __name__ == "__main__":
    main()
