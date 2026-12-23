#!/usr/bin/env python3
"""실시간 수집 (로컬 테스트용, 파이썬 표준 라이브러리만). 집 PC(게임 PC)에서 live.cmd 로 실행 (관리자 권한).

게임 서버에서 오는 패킷을 바로 읽어, 값이 바뀔 때마다 docs/party/pkt.json · cands.json 을 갱신한다.
pkt.html 은 이 파일을 몇 초마다 다시 읽는다.

- 게임 캐릭터에 들어가기 **전에** 켜 둘 것 (들어가는 순간에 어느 캐릭터인지 알 수 있음).
  이미 들어가 있으면 캐릭터 선택 화면으로 나갔다가 다시 들어가면 된다.
- 받은 패킷은 out/<시각>-live/capture.pcap 에도 저장 (pkt_party.py 로 다시 분석 가능). **git 에 올리지 않음**.

사용:
  py -I -X utf8 scripts/capture/live.py [--ip 192.168.x.x] [--ports 13328] [--no-save]
  py -I -X utf8 scripts/capture/live.py --replay <zip|폴더>    # 저장된 캡처를 실시간처럼 흘려 시험 (관리자 불필요)
"""
import argparse, datetime as dt, json, os, socket, struct, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pkt_party as P  # noqa: E402
from analyze import load_inputs, read_packets, parse_tcp  # noqa: E402

MAX_MSG = 4 << 20


# ───────────── 실시간 TCP 재조립 + 메시지 분리 ─────────────

def try_msg(d, p):
    """→ (body 시작, 끝) / 'need' (더 받아야 함) / 'bad' (어긋남)"""
    v = s = 0; q = p
    while True:
        if q >= len(d): return 'need'
        x = d[q]; q += 1
        v |= (x & 0x7f) << s; s += 7
        if not x & 0x80: break
        if s > 28: return 'bad'
    if v < 6 or v > MAX_MSG: return 'bad'
    end = q + v - 4
    return 'need' if end > len(d) else (q, end)


def synced_at(d, p):
    """p 에서 메시지 3개가 연달아 맞으면 (끝에서 잘린 건 허용) True"""
    r = try_msg(d, p)
    if not isinstance(r, tuple): return False
    for _ in range(2):
        r = try_msg(d, r[1])
        if r == 'need': return True
        if r == 'bad': return False
    return True


class LiveStream:
    """서버→클라 한 방향. 순서가 바뀐 조각은 잠깐 모았다가, 빠진 조각이 안 오면 건너뛰고 다시 맞춘다"""
    GAP_WAIT = 2.0

    def __init__(self):
        self.nxt = None; self.ooo = {}; self.gap_since = None
        self.buf = bytearray(); self.resync = True   # 중간부터 받기 시작하면 메시지 경계를 찾아야 함

    def add(self, seq, pl, syn, now):
        if syn:
            self.nxt = (seq + 1) & 0xffffffff; self.resync = False; self.buf.clear()
            return
        if not pl: return
        if self.nxt is None: self.nxt = seq
        rel = (seq - self.nxt) & 0xffffffff
        if rel >= 0x80000000:                      # 이미 받은 구간과 겹침 → 새 부분만
            over = (self.nxt - seq) & 0xffffffff
            if over >= len(pl): return
            pl = pl[over:]; rel = 0
        if rel:
            self.ooo[seq] = pl
            if self.gap_since is None: self.gap_since = now
        else:
            self._take(pl)
        self._drain(now)

    def _take(self, pl):
        self.buf += pl; self.nxt = (self.nxt + len(pl)) & 0xffffffff

    def _drain(self, now):
        while self.ooo:
            moved = False
            for seq in list(self.ooo):
                rel = (seq - self.nxt) & 0xffffffff
                pl = self.ooo[seq]
                if rel >= 0x80000000:              # 따라잡힘 → 남는 부분만
                    over = (self.nxt - seq) & 0xffffffff
                    del self.ooo[seq]
                    if over < len(pl): self._take(pl[over:]); moved = True
                elif rel == 0:
                    del self.ooo[seq]; self._take(pl); moved = True
            if not moved: break
        if not self.ooo:
            self.gap_since = None
        elif now - self.gap_since > self.GAP_WAIT or len(self.ooo) > 400:
            # 빠진 조각(캡처 누락)이 안 옴 → 가장 가까운 조각부터 다시 시작
            first = min(self.ooo, key=lambda s: (s - self.nxt) & 0xffffffff)
            self.nxt = first; self.buf.clear(); self.resync = True; self.gap_since = now
            self._drain(now)

    def messages(self):
        """완성된 메시지들 → [body] (묶음은 풀어서)"""
        d = self.buf; p = 0; out = []
        if self.resync:
            while p < len(d) and not synced_at(d, p): p += 1
            if p >= len(d):
                if len(d) > 1 << 16: del d[:-4096]   # 경계를 못 찾은 채 너무 쌓이면 버림
                return out
            self.resync = False
        while True:
            r = try_msg(d, p)
            if r == 'need': break
            if r == 'bad':
                self.resync = True; del d[:p + 1]
                return out + self.messages()
            q, end = r; b = bytes(d[q:end]); p = end
            if b[:2] == b'\xff\xff' and len(b) >= 6:
                try:
                    inner = P.lz4_block(b[6:], struct.unpack_from('<I', b, 2)[0])
                except (ValueError, IndexError):
                    continue
                out += [ib for _, ib in P.split(inner)]
            else:
                out.append(b)
        del d[:p]
        return out


# ───────────── 패킷 원본: 원시 소켓 / 저장된 캡처 ─────────────

def local_ip():
    """기본 경로의 내 IP (UDP connect 는 실제로 보내지 않음)"""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('1.1.1.1', 80)); return s.getsockname()[0]
    finally:
        s.close()


def raw_source(ip, ports):
    """(시각, IP 패킷) 을 계속 돌려줌. Windows 원시 소켓 — 관리자 권한 필요.
    받기는 별도 스레드가 쉬지 않고 해서 큐에 쌓고, 해석은 여기서 꺼내 씀
    → 데이터가 몰릴 때(지역 이동·접속) 해석이 느려도 소켓 버퍼가 넘쳐 빠지지 않음."""
    import queue, threading
    s = socket.socket(socket.AF_INET, socket.SOCK_RAW, socket.IPPROTO_IP)
    s.bind((ip, 0))
    s.setsockopt(socket.IPPROTO_IP, socket.IP_HDRINCL, 1)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 64 << 20)
    s.ioctl(socket.SIO_RCVALL, socket.RCVALL_ON)
    s.settimeout(1.0)
    q = queue.SimpleQueue(); stop = threading.Event()

    def reader():
        while not stop.is_set():
            try:
                pkt = s.recv(65535)
            except socket.timeout:
                continue
            except OSError:
                break
            # 게임 포트의 TCP 만 넘김 (나머지는 여기서 버림)
            if len(pkt) < 24 or pkt[9] != 6: continue
            h = (pkt[0] & 15) * 4
            if len(pkt) < h + 4: continue
            sp, dp = struct.unpack_from('>HH', pkt, h)
            if sp in ports or dp in ports:
                q.put((time.time(), pkt))
        q.put(None)

    threading.Thread(target=reader, daemon=True).start()

    def gen():   # 소켓 준비(권한 오류 등)는 위에서 바로 나고, 받은 패킷은 하나도 버리지 않음
        try:
            while True:
                try:
                    x = q.get(timeout=1.0)
                except queue.Empty:
                    yield time.time(), None; continue
                if x is None: return
                yield x
        finally:
            stop.set()
            try: s.ioctl(socket.SIO_RCVALL, socket.RCVALL_OFF)
            except OSError: pass
            s.close()
    return gen()


def replay_source(path, speed):
    pcap, _, _ = load_inputs(path)
    pk = read_packets(pcap)
    if not pk: return
    t0, w0 = pk[0][0], time.time()
    for t, link, fr in pk:
        if speed:
            wait = (t - t0) / speed - (time.time() - w0)
            if wait > 0: time.sleep(min(wait, 1.0))
        r = fr if link in (101, 228) else _eth_to_ip(fr, link)
        if r: yield t, r


def _eth_to_ip(fr, link):
    if link != 1 or len(fr) < 14: return None
    et, q = struct.unpack_from('>H', fr, 12)[0], 14
    while et in (0x8100, 0x88A8) and len(fr) >= q + 4:
        et = struct.unpack_from('>H', fr, q + 2)[0]; q += 4
    return fr[q:] if et == 0x0800 else None


class PcapWriter:
    """classic pcap, linktype 101 (raw IP)"""
    def __init__(self, path):
        self.fp = open(path, 'wb')
        self.fp.write(struct.pack('<IHHiIII', 0xa1b2c3d4, 2, 4, 0, 0, 65535, 101))
        self.last = 0

    def write(self, t, pkt):
        s = int(t); us = int((t - s) * 1e6)
        self.fp.write(struct.pack('<IIII', s, us, len(pkt), len(pkt))); self.fp.write(pkt)
        if t - self.last > 5: self.fp.flush(); self.last = t

    def close(self):
        self.fp.close()


# ───────────── 본체 ─────────────

def hhmm(t):
    return dt.datetime.fromtimestamp(t).strftime('%H:%M:%S')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--ip', help='받을 네트워크의 내 IP (기본: 자동)')
    ap.add_argument('--ports', default='13328', help='게임 서버 포트 (쉼표로 여러 개)')
    ap.add_argument('--out', default=os.path.join(P.ROOT, 'docs', 'party', 'pkt.json'))
    ap.add_argument('--no-save', action='store_true', help='받은 패킷을 파일로 남기지 않음')
    ap.add_argument('--replay', help='저장된 캡처(zip/폴더)를 실시간처럼 흘림 (시험용)')
    ap.add_argument('--speed', type=float, default=0, help='--replay 속도 배수 (0 = 최대한 빨리)')
    ap.add_argument('--every', type=float, default=2.0, help='파일 갱신 최소 간격(초)')
    a = ap.parse_args()
    sys.stdout.reconfigure(line_buffering=True)   # 창/파일 어디로 보내도 바로 보이게
    ports = {int(x) for x in a.ports.split(',') if x.strip()}

    # 이전 값 (이번에 안 들어가는 캐릭터는 그대로 보이게)
    base, names = {}, {}
    try:
        with open(a.out, encoding='utf-8') as fp:
            base = json.load(fp)['p0']['chars']
        for c in base.values():
            if c.get('cid') and not str(c.get('name', '#')).startswith('#'):
                names[(c['cid'], int(c['server']))] = {c['name']: 1}
    except (OSError, ValueError, KeyError):
        pass

    if a.replay:
        src = replay_source(a.replay, a.speed); save = None
        print(f'시험 재생: {a.replay}')
    else:
        ip = a.ip or local_ip()
        try:
            src = raw_source(ip, ports)
        except PermissionError:
            sys.exit('[오류] 관리자 권한이 필요합니다 (live.cmd 로 실행).')
        except OSError as e:
            sys.exit(f'[오류] 패킷 수신을 시작하지 못했습니다 ({ip}): {e}')
        save = None
        if not a.no_save:
            d = os.path.join(P.HERE, 'out', dt.datetime.now().strftime('%Y%m%d-%H%M%S') + '-live')
            os.makedirs(d, exist_ok=True)
            save = PcapWriter(os.path.join(d, 'capture.pcap'))
            with open(os.path.join(d, 'info.txt'), 'w', encoding='utf-8') as fp:
                fp.write(f'실시간 수집 시작: {dt.datetime.now().isoformat()}\nIP {ip} / 포트 {sorted(ports)}\n')
        print(f'실시간 수집 중 — IP {ip}, 서버 포트 {sorted(ports)}' + (f'\n원본 저장: {d}' if save else ''))
        print('게임 캐릭터에 들어가면 값이 잡힙니다. 끝내려면 Ctrl+C (또는 창 닫기).')
    print(f'갱신 파일: {a.out}\n')

    chars = {}
    tr = P.Tracker(chars, names)
    streams = {}
    dirty = False; last_write = 0.0; logged = 0
    n_in = n_out = 0; warned = False; t_start = time.time()
    try:
        for t, pkt in src:
            now = time.time()
            if pkt:
                r = parse_tcp(pkt, 101)
                if r:
                    sip, sp, dip, dp, seq, flags, pl = r
                    if sp in ports or dp in ports:
                        if save: save.write(t, pkt)
                        if sp in ports:   # 서버 → 나
                            n_in += 1
                            key = (sip, sp, dp)
                            st = streams.get(key)
                            if st is None or (flags & 0x02):
                                st = streams[key] = LiveStream()
                            st.add(seq, pl, bool(flags & 0x02), now if not a.replay else t)
                            for b in st.messages():
                                if tr.feed(t, key, b): dirty = True
                            if flags & 0x05:   # FIN/RST → 정리
                                streams.pop(key, None)
                        else:
                            n_out += 1
            if not a.replay and not warned and now - t_start > 20 and n_out > 20 and n_in == 0:
                warned = True
                print('[경고] 보내는 패킷만 보이고 받는 패킷이 안 보입니다. Windows 방화벽이 막는 경우가 있습니다.\n'
                      '       방화벽에서 이 파이썬을 허용하거나, 기존 캡처(capture.cmd)를 쓰세요.')
            for w in list(tr.seen):
                tr.seen.discard(w)
                nm = max(names.get(w, {'#%d' % w[0]: 1}).items(), key=lambda x: x[1])[0]
                print(f'  {hhmm(t)}  캐릭터 입장: {nm} (서버 {w[1]})')
            # 새로 바뀐 값 출력
            while logged < len(P.LOG):
                e = P.LOG[logged]; logged += 1
                known = (P.KNOWN_C if e['kind'] == 'c' else P.KNOWN_I).get(e['id'])
                if known and e['who'] and e['src'] == 'live':
                    nm = max(names.get(e['who'], {'#%d' % e['who'][0]: 1}).items(), key=lambda x: x[1])[0]
                    v = '+'.join(map(str, e['to'])) if e['kind'] == 'c' else f"{e['to']:,}"
                    print(f'  {hhmm(e["t"])}  {nm}  {known} → {v}')
            if len(P.LOG) > 20000:
                del P.LOG[:10000]; logged = max(0, logged - 10000)
            if dirty and now - last_write >= a.every:
                last_write = now
                try:
                    base, _ = P.write_outputs(chars, names, [], a.out, base, pc='LIVE', ver='live')
                    dirty = False
                except OSError as e:   # 파일이 잠겨 있으면 수집은 계속하고 다음 차례에 다시 저장
                    print(f'  {hhmm(now)}  [알림] 파일 저장을 미룸 (잠시 뒤 다시): {e.strerror}')
    except KeyboardInterrupt:
        pass
    finally:
        if save: save.close()
        if dirty:
            try:
                P.write_outputs(chars, names, [], a.out, base, pc='LIVE', ver='live')
            except OSError as e:
                print(f'[알림] 마지막 값을 파일에 저장하지 못했습니다: {e.strerror}')
        print('\n종료.')


if __name__ == '__main__':
    main()
