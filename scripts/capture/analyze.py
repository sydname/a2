#!/usr/bin/env python3
"""capture.ps1 로 받은 캡처 분석 (파이썬 표준 라이브러리만).

사용:
  python3 -I scripts/capture/analyze.py summary  <zip 또는 폴더>
  python3 -I scripts/capture/analyze.py dump     <zip|폴더> [--flow N] [--dir s2c|c2s] [--bytes 64] [--limit 40]
  python3 -I scripts/capture/analyze.py framing  <zip|폴더> [--flow N] [--dir s2c]
  python3 -I scripts/capture/analyze.py search   <zip|폴더> <값> [<값> ...] [--width 2,4]
  python3 -I scripts/capture/analyze.py export   <zip|폴더> <출력폴더>

- summary : TCP 흐름(서버별) 목록, 방향별 바이트, 엔트로피(암호화/압축 판단), 첫 바이트들
- dump    : 패킷(세그먼트) 단위로 시각 + 메모 + 앞부분 hex
- framing : 길이 프리픽스 가설(u16/u32, LE/BE, 헤더 포함/제외)을 스트림에 적용해 몇 개 메시지가 연달아 맞는지
- search  : 알려진 숫자(예: 오드 712)를 LE/BE 정수로 스트림에서 찾고, 시각과 가장 가까운 메모를 보여줌
- export  : 흐름/방향별 재조립 스트림(.bin)과 세그먼트 인덱스(.tsv) 저장 → 다른 도구로 분석할 때

zip 은 untrusted 데이터라 압축을 풀지 않고 메모리에서 바로 읽는다.
"""
import argparse, bisect, collections, datetime as dt, io, math, os, struct, sys, zipfile

# ───────────────────────── 입력 ─────────────────────────

def load_inputs(path):
    """(pcapng bytes, events[(epoch, memo)], connections text)"""
    files = {}
    if os.path.isdir(path):
        for n in os.listdir(path):
            p = os.path.join(path, n)
            if os.path.isfile(p):
                files[n] = open(p, 'rb').read()
    else:
        with zipfile.ZipFile(path) as z:
            for n in z.namelist():
                files[os.path.basename(n)] = z.read(n)
    pcap = next((v for k, v in files.items() if k.endswith(('.pcapng', '.pcap'))), None)
    if pcap is None:
        sys.exit('pcapng 파일이 없습니다')
    events = []
    if 'events.tsv' in files:
        for line in files['events.tsv'].decode('utf-8-sig', 'replace').splitlines()[1:]:
            t, _, memo = line.partition('\t')
            try:
                events.append((dt.datetime.fromisoformat(t).timestamp(), memo))
            except ValueError:
                pass
    conns = files.get('connections.tsv', b'').decode('utf-8-sig', 'replace')
    return pcap, events, conns


def read_packets(buf):
    """pcapng/pcap → [(epoch, linktype, frame bytes)]"""
    out = []
    magic = buf[:4]
    if magic in (b'\xd4\xc3\xb2\xa1', b'\xa1\xb2\xc3\xd4', b'\x4d\x3c\xb2\xa1', b'\xa1\xb2\x3c\x4d'):
        e = '<' if magic[0] in (0xd4, 0x4d) else '>'
        nano = magic in (b'\x4d\x3c\xb2\xa1', b'\xa1\xb2\x3c\x4d')
        link = struct.unpack_from(e + 'I', buf, 20)[0]
        p = 24
        while p + 16 <= len(buf):
            s, us, incl, _ = struct.unpack_from(e + 'IIII', buf, p); p += 16
            out.append((s + us / (1e9 if nano else 1e6), link, buf[p:p + incl])); p += incl
        return out
    p, e, ifaces = 0, '<', []
    while p + 12 <= len(buf):
        btype = struct.unpack_from('<I', buf, p)[0]
        if btype == 0x0A0D0D0A:  # Section Header
            bom = buf[p + 8:p + 12]
            e = '<' if bom == b'\x4d\x3c\x2b\x1a' else '>'
            ifaces = []
        btype, blen = struct.unpack_from(e + 'II', buf, p)
        if blen < 12:
            break
        body = buf[p + 8:p + blen - 4]
        if btype == 1:  # IDB
            link = struct.unpack_from(e + 'H', body, 0)[0]
            tsres = 1e-6
            q = 8
            while q + 4 <= len(body):
                code, ln = struct.unpack_from(e + 'HH', body, q); q += 4
                if code == 0:
                    break
                if code == 9 and ln >= 1:
                    v = body[q]
                    tsres = 2 ** -(v & 0x7f) if v & 0x80 else 10 ** -v
                q += (ln + 3) & ~3
            ifaces.append((link, tsres))
        elif btype == 6:  # EPB
            iid, th, tl, cap, _ = struct.unpack_from(e + 'IIIII', body, 0)
            link, res = ifaces[iid] if iid < len(ifaces) else (1, 1e-6)
            out.append((((th << 32) | tl) * res, link, body[20:20 + cap]))
        elif btype == 3:  # SPB
            link, _ = ifaces[0] if ifaces else (1, 1e-6)
            out.append((out[-1][0] if out else 0, link, body[4:]))
        p += blen
    return out


def parse_tcp(frame, link):
    """→ (src, sport, dst, dport, seq, flags, payload) 또는 None"""
    if link == 1:  # Ethernet
        if len(frame) < 14:
            return None
        et, q = struct.unpack_from('>H', frame, 12)[0], 14
        while et in (0x8100, 0x88A8) and len(frame) >= q + 4:
            et = struct.unpack_from('>H', frame, q + 2)[0]; q += 4
        if et != 0x0800:
            return None
        ip = frame[q:]
    elif link in (101, 228):  # raw IPv4
        ip = frame
    else:
        return None
    if len(ip) < 20 or ip[0] >> 4 != 4 or ip[9] != 6:
        return None
    ihl = (ip[0] & 0xf) * 4
    tot = struct.unpack_from('>H', ip, 2)[0] or len(ip)
    src, dst = '.'.join(map(str, ip[12:16])), '.'.join(map(str, ip[16:20]))
    tcp = ip[ihl:tot]
    if len(tcp) < 20:
        return None
    sport, dport, seq = struct.unpack_from('>HHI', tcp, 0)
    off = (tcp[12] >> 4) * 4
    return src, sport, dst, dport, seq, tcp[13], tcp[off:]

# ───────────────────────── TCP 재조립 ─────────────────────────

class Stream:
    """한 방향 바이트 스트림. segs: [(stream offset, epoch, len)]"""
    def __init__(self):
        self.base = None; self.chunks = {}; self.times = {}
        self.data = b''; self.segs = []

    def add(self, t, seq, payload, syn):
        if syn:
            self.base = (seq + 1) & 0xffffffff
            return
        if not payload:
            return
        if self.base is None:
            self.base = seq
        rel = (seq - self.base) & 0xffffffff
        if rel > 0x7fffffff:  # 첫 패킷 이전 데이터(캡처 시작 전) → 버림
            return
        if rel not in self.chunks or len(payload) > len(self.chunks[rel]):
            self.chunks[rel] = payload
            self.times.setdefault(rel, t)

    def finish(self):
        buf = bytearray(); segs = []
        for rel in sorted(self.chunks):
            pl = self.chunks[rel]
            end = len(buf)
            if rel > end:  # 빠진 구간(캡처 누락) → 0 으로 채우고 표시
                segs.append((end, self.times[rel], -(rel - end)))
                buf += b'\0' * (rel - end); end = rel
            if rel + len(pl) <= end:
                continue  # 재전송/중복
            pl = pl[end - rel:]
            segs.append((end, self.times[rel], len(pl)))
            buf += pl
        self.data = bytes(buf); self.segs = segs
        del self.chunks, self.times
        return self

    def time_at(self, off):
        i = bisect.bisect_right([s[0] for s in self.segs], off) - 1
        return self.segs[max(i, 0)][1] if self.segs else 0


def build_flows(pkts):
    """→ [flow]  flow = dict(client, server, c2s: Stream, s2c: Stream, first, last)"""
    flows = {}
    for t, link, fr in pkts:
        r = parse_tcp(fr, link)
        if not r:
            continue
        src, sp, dst, dp, seq, flags, pl = r
        a, b = (src, sp), (dst, dp)
        key = tuple(sorted([a, b]))
        f = flows.get(key)
        if f is None:
            # 서버 판단: SYN 받는 쪽, 아니면 포트가 작은 쪽
            if flags & 0x12 == 0x02:
                client, server = a, b
            elif flags & 0x12 == 0x12:
                client, server = b, a
            else:
                client, server = (a, b) if sp > dp else (b, a)
            f = flows[key] = dict(client=client, server=server, c2s=Stream(), s2c=Stream(), first=t, last=t, pkts=0)
        f['last'] = max(f['last'], t); f['pkts'] += 1
        (f['c2s'] if a == f['client'] else f['s2c']).add(t, seq, pl, bool(flags & 0x02))
    out = sorted(flows.values(), key=lambda f: f['first'])
    for f in out:
        f['c2s'].finish(); f['s2c'].finish()
    return out

# ───────────────────────── 보조 ─────────────────────────

def entropy(b):
    if not b:
        return 0.0
    c = collections.Counter(b); n = len(b)
    return -sum(v / n * math.log2(v / n) for v in c.values())


def ts(t):
    return dt.datetime.fromtimestamp(t).strftime('%H:%M:%S.%f')[:-3]


def nearest_memo(events, t):
    """앞뒤로 가장 가까운 메모. 메모는 보통 행동 '뒤에' 치므로 +면 패킷 이후에 친 메모."""
    memos = [(et, m) for et, m in events if not m.startswith('[')]
    if not memos:
        return ''
    et, m = min(memos, key=lambda e: abs(e[0] - t))
    return f'(메모 {et - t:+.1f}s: {m})'


def hexs(b, n):
    return ' '.join(f'{x:02x}' for x in b[:n]) + (' …' if len(b) > n else '')


def pick(flows, a):
    fl = [(i, f) for i, f in enumerate(flows) if a.flow is None or i == a.flow]
    return [(i, f, d) for i, f in fl for d in (['c2s', 's2c'] if a.dir is None else [a.dir])]

# ───────────────────────── 명령 ─────────────────────────

def cmd_summary(flows, events, conns, a):
    print(f'TCP 흐름 {len(flows)}개\n')
    for i, f in enumerate(flows):
        c, s = f['client'], f['server']
        print(f"[{i}] {c[0]}:{c[1]} ⇄ {s[0]}:{s[1]}  {ts(f['first'])}~{ts(f['last'])}  패킷 {f['pkts']}")
        for d in ('c2s', 's2c'):
            st = f[d]
            gaps = sum(-x[2] for x in st.segs if x[2] < 0)
            print(f"    {d}: {len(st.data):>10,} B  세그먼트 {len(st.segs):>6}  엔트로피 {entropy(st.data[:200000]):.2f}/8"
                  + (f'  ⚠누락 {gaps:,} B' if gaps else ''))
            print(f"         {hexs(st.data, 32)}")
    print('\n엔트로피 7.9 이상 → 암호화 또는 압축 가능성 큼 / 6 이하 → 평문 구조가 보일 가능성 큼')
    if events:
        print('\n메모:')
        for t, m in events:
            print(f'  {ts(t)}  {m}')
    if conns.strip():
        print('\n연결 변화 (connections.tsv):')
        print('\n'.join('  ' + l for l in conns.strip().splitlines()))


def cmd_dump(flows, events, conns, a):
    for i, f, d in pick(flows, a):
        st = f[d]
        print(f'== [{i}] {d}')
        for off, t, ln in st.segs[:a.limit]:
            if ln < 0:
                print(f'  {ts(t)}  @{off:<8}  ⚠ 누락 {-ln} B'); continue
            print(f'  {ts(t)}  @{off:<8} {ln:>5}B  {hexs(st.data[off:off + ln], a.bytes)}  {nearest_memo(events, t)}')


FRAMINGS = [(w, e, inc) for w in (2, 4) for e in '<>' for inc in (True, False)]


def try_framing(data, w, e, inc, start=0, cap=5000):
    fmt = {2: 'H', 4: 'I'}[w]
    p, n = start, 0
    while p + w <= len(data) and n < cap:
        ln = struct.unpack_from(e + fmt, data, p)[0]
        size = ln if inc else ln + w
        if size < w or size > 1 << 20 or p + size > len(data):
            break
        p += size; n += 1
    return n, p


def cmd_framing(flows, events, conns, a):
    for i, f, d in pick(flows, a):
        data = f[d].data
        if len(data) < 64:
            continue
        print(f'== [{i}] {d} ({len(data):,} B)')
        res = []
        for w, e, inc in FRAMINGS:
            for start in range(0, 8):  # 앞에 고정 헤더가 있을 수 있음
                n, p = try_framing(data, w, e, inc, start)
                res.append((n, p, w, e, inc, start))
        res.sort(reverse=True)
        for n, p, w, e, inc, start in res[:5]:
            print(f"  u{w*8}{'LE' if e == '<' else 'BE'} {'헤더포함' if inc else '헤더제외'} 시작+{start}: "
                  f"연속 {n}개 메시지, {p:,}/{len(data):,} B 소화")
    print('\n한 가설이 스트림 대부분을 소화하면 그게 메시지 경계일 가능성이 큼.')


def cmd_search(flows, events, conns, a):
    widths = [int(x) for x in a.width.split(',')]
    for v in a.values:
        v = int(v)
        pats = []
        for w in widths:
            fmt = {1: 'B', 2: 'H', 4: 'I', 8: 'Q'}[w]
            if v < 256 ** w:
                pats += [(f'u{w*8}LE', struct.pack('<' + fmt, v)), (f'u{w*8}BE', struct.pack('>' + fmt, v))]
        print(f'== 값 {v}')
        hits = 0
        for i, f in enumerate(flows):
            for d in ('c2s', 's2c'):
                st = f[d]
                for name, pat in pats:
                    if name.endswith('BE') and pat == pats[0][1]:
                        continue
                    p = st.data.find(pat)
                    while p != -1 and hits < 200:
                        t = st.time_at(p)
                        print(f'  [{i}] {d} @{p:<8} {name:<7} {ts(t)}  …{st.data[max(0,p-8):p].hex()} [{pat.hex()}] {st.data[p+len(pat):p+len(pat)+8].hex()}…  {nearest_memo(events, t)}')
                        hits += 1
                        p = st.data.find(pat, p + 1)
        if not hits:
            print('  없음 (압축/암호화됐거나 다른 형식일 수 있음)')
        elif hits >= 200:
            print('  … 200개에서 중단 (값이 너무 흔함 — 더 큰/특이한 값으로 찾기)')


def cmd_export(flows, events, conns, a):
    os.makedirs(a.out, exist_ok=True)
    for i, f in enumerate(flows):
        for d in ('c2s', 's2c'):
            st = f[d]
            base = os.path.join(a.out, f'flow{i}_{d}')
            open(base + '.bin', 'wb').write(st.data)
            with open(base + '.tsv', 'w', encoding='utf-8') as fp:
                fp.write('offset\ttime\tlen\tmemo\n')
                for off, t, ln in st.segs:
                    fp.write(f'{off}\t{ts(t)}\t{ln}\t{nearest_memo(events, t)}\n')
    print(f'저장: {a.out}')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    for name in ('summary', 'dump', 'framing', 'search', 'export'):
        s = sub.add_parser(name); s.add_argument('input')
        if name in ('dump', 'framing'):
            s.add_argument('--flow', type=int); s.add_argument('--dir', choices=['c2s', 's2c'])
        if name == 'dump':
            s.add_argument('--bytes', type=int, default=48); s.add_argument('--limit', type=int, default=40)
        if name == 'search':
            s.add_argument('values', nargs='+'); s.add_argument('--width', default='2,4')
        if name == 'export':
            s.add_argument('out')
    a = ap.parse_args()
    pcap, events, conns = load_inputs(a.input)
    flows = build_flows(read_packets(pcap))
    globals()['cmd_' + a.cmd](flows, events, conns, a)


if __name__ == '__main__':
    main()
