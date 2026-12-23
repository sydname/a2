#!/usr/bin/env python3
"""캡처(zip/폴더) → 캐릭터 관리 페이지 형식 JSON (로컬 테스트용, 파이썬 표준 라이브러리만).

사용:
  py -I -X utf8 scripts/capture/pkt_party.py                       # out/ 의 캡처 전부
  py -I -X utf8 scripts/capture/pkt_party.py <zip|폴더> [...] [--out docs/party/pkt.json] [-v]

캡처를 시간순으로 읽어 캐릭터별 마지막 값만 남긴다.
결과 파일은 docs/party/pkt.html 이 읽는다 (git 에 올리지 않음).
"""
import argparse, bisect, datetime as dt, glob, json, os, re, struct, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from analyze import load_inputs, read_packets, build_flows  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))

# ───────────── 값 정의 (직접 관찰로 확인한 것만) ─────────────
C_ODE = 60000001      # 오드 (기본 + 충전)
C_NM = 4              # 악몽 (기본 + 추가)
C_SHUGO = 1           # 슈고 열쇠
C_CR_LO = 208         # 하층 회랑 열쇠 (남은 입장 횟수)
C_CR_MID = 209        # 중층 회랑 열쇠
C_GRIEF = 90000008    # 성역 비탄의설원 남은 횟수
C_EROSION = 90000004  # 성역 침식의정화소 남은 횟수 (클리어 때 1→0 확인)
C_RUDRA = 90000002    # 성역 루드라 (클리어 때 1→0 확인)
C_MUSPEL = 90000006   # 성역 무스펠 (클리어 때 1→0 확인)
SANCT = (C_RUDRA, C_EROSION, C_MUSPEL, C_GRIEF)
C_AWAKEN = 80000001   # 각성전 입장권 (기본 + 추가)
C_DAILY = 101         # 일일던전 (서버당, 기본 + 추가)
I_KINA = 0x3770333F       # 일반 키나
I_ENGRAVED = 0x37703321   # 각인 키나
I_STONE = 0x37703337      # 강화석
I_ABYSS = 0x37703323      # 어비스 포인트
I_SEASON = 0x37703349     # 시즌주화 (사용자 추정, 캐릭터별)
I_NMCOIN = 0x37703331     # 악몽주화 (악몽 1회 +35,200, 캐릭터별)
I_GINSENG = 0x3770332B    # 산삼 재료 — 가방(작은 묶음)과 서버 공용 창고(큰 묶음)에 같은 번호로 따로 있음
SHOP_WEEKLY = 0x29B93662  # 주간 상점 상품 (구매 수, 최대 4) — 상점을 열거나 살 때만 옴
CRAFT_WEEKLY = 0x01E95971 # 주간 제작 (횟수, 최대 4) — 제작할 때만 옴

# ───────────── 메시지 분리 ─────────────

def varint(b, p):
    v = s = 0
    while True:
        x = b[p]; p += 1
        v |= (x & 0x7f) << s; s += 7
        if not x & 0x80:
            return v, p


def lz4_block(src, rawlen):
    out = bytearray(); p = 0
    while p < len(src):
        tok = src[p]; p += 1
        lit = tok >> 4
        if lit == 15:
            while True:
                x = src[p]; p += 1; lit += x
                if x != 255: break
        out += src[p:p + lit]; p += lit
        if p >= len(src): break
        off = src[p] | src[p + 1] << 8; p += 2
        ml = tok & 15
        if ml == 15:
            while True:
                x = src[p]; p += 1; ml += x
                if x != 255: break
        ml += 4
        if off == 0 or off > len(out): raise ValueError('lz4 offset')
        for _ in range(ml): out.append(out[-off])
    if len(out) != rawlen: raise ValueError('lz4 size')
    return bytes(out)


def _next(d, p):
    L, q = varint(d, p)
    end = q + L - 4
    if L < 6 or end > len(d): raise ValueError
    return q, end


def _ok_run(d, p, n=8):
    try:
        for _ in range(n):
            if p >= len(d): return True
            _, p = _next(d, p)
        return True
    except (ValueError, IndexError):
        return False


def split(d):
    """[(offset, body)] — 깨진 구간(캡처 누락)은 건너뛰고 다시 맞춤"""
    p = 0; out = []
    while p < len(d):
        try:
            q, end = _next(d, p); out.append((p, d[q:end])); p = end
        except (ValueError, IndexError):
            s = p + 1
            while s < len(d) and not _ok_run(d, s): s += 1
            p = s
    return out


def flow_messages(st):
    """서버→클라 스트림 → [(epoch, body)] (묶음 메시지는 풀어서)"""
    offs = [s[0] for s in st.segs]
    out = []
    for p, b in split(st.data):
        t = st.segs[max(bisect.bisect_right(offs, p) - 1, 0)][1] if offs else 0
        if b[:2] == b'\xff\xff' and len(b) >= 6:
            try:
                inner = lz4_block(b[6:], struct.unpack_from('<I', b, 2)[0])
            except (ValueError, IndexError):
                continue
            out += [(t, ib) for _, ib in split(inner)]
        else:
            out.append((t, b))
    return out

# ───────────── 해석 ─────────────

def counter(b, p):
    mask = b[p]; cid = struct.unpack_from('<I', b, p + 1)[0]; p += 5
    e = {'base': 0, 'bonus': 0}
    if mask & 1: e['t1'] = struct.unpack_from('<Q', b, p)[0]; p += 8
    if mask & 2: e['t2'] = struct.unpack_from('<Q', b, p)[0]; p += 8
    if mask & 4: e['base'], p = varint(b, p)
    if mask & 8: e['bonus'], p = varint(b, p)
    return cid, e, p


def item_count(b, iid):
    i = b.find(struct.pack('<I', iid))
    if i < 0 or i + 12 > len(b): return None
    return struct.unpack_from('<Q', b, i + 4)[0]


CUR_RX = re.compile(rb'(?=[\x00-\xff]\x33\x70\x37)', re.S)   # 0x377033xx (키나·강화석·어비스 등이 이 범위)
NAME_RX = re.compile(rb'[\x02-\x18][\xea-\xed]')


def harvest_names(b, names):
    """<u32 캐릭터번호><u16 0><u16 서버>[u32] <u8 길이><이름> 형태에서 이름 수집"""
    for m in NAME_RX.finditer(b):
        j = m.start(); n = b[j]
        try:
            s = b[j + 1:j + 1 + n].decode('utf-8')
        except UnicodeDecodeError:
            continue
        if not re.fullmatch(r'[가-힣A-Za-z0-9]{1,12}', s): continue
        for k in (j - 8, j - 12):
            if k < 0: continue
            cid, z, srv = struct.unpack_from('<IHH', b, k)
            if z == 0 and 1000 < srv < 3000 and cid:
                d = names.setdefault((cid, srv), {})
                d[s] = d.get(s, 0) + 1


def iso(t):
    return dt.datetime.fromtimestamp(t, dt.timezone.utc).isoformat(timespec='milliseconds')


LOG = []   # 값 변화 기록 → 후보 페이지 (cands.json)


class Char:
    def __init__(self, cid, srv):
        self.cid, self.srv = cid, srv
        self.cnt = {}; self.cnt_at = {}
        self.had = {}   # 카운터 → 1 이상으로 마지막에 본 시각 (회랑: 다 씀 / 아직 못 받음 구분)
        self.inv = {}; self.inv_at = {}
        self.cur = {}; self.cur_at = {}   # 재화류 아이템 전체 (0x377033xx) — 후보용
        self.wk = {}   # shop/craft → (used, at, resets)
        self.gs = {}; self.gs_at = None   # 산삼 재료 묶음별 개수 {묶음 번호: 개수}

    def _note(self, kind, iid, old, new, t, src, prev_t):
        LOG.append({'t': t, 'who': (self.cid, self.srv) if self.cid else None, 'kind': kind, 'id': iid,
                    'from': old, 'to': new, 'src': src, 'prev': prev_t})

    def set_counter(self, cid, e, t, src='live'):
        old = self.cnt.get(cid)
        new = [e['base'], e['bonus']]
        if old is not None and [old['base'], old['bonus']] != new:
            self._note('c', cid, [old['base'], old['bonus']], new, t, src, self.cnt_at[cid])
        elif old is None and src == 'live':
            self._note('c', cid, None, new, t, src, None)
        self.cnt[cid] = e; self.cnt_at[cid] = t
        if e['base'] + e['bonus'] > 0: self.had[cid] = t

    def set_item(self, iid, v, t):
        self.inv[iid] = v; self.inv_at[iid] = t

    def set_cur(self, iid, v, t, src):
        old = self.cur.get(iid)
        if old != v and (old is not None or src == 'live'):
            self._note('i', iid, old, v, t, src, self.cur_at.get(iid))
        self.cur[iid] = v; self.cur_at[iid] = t


def process(path, chars, names, verbose, memos=None):
    pcap, events, _ = load_inputs(path)
    if memos is not None:
        memos += [{'t': t, 'memo': m} for t, m in events]
    flows = build_flows(read_packets(pcap))
    stream = []
    for i, f in enumerate(flows):
        ms = flow_messages(f['s2c'])
        if sum(1 for _, b in ms if b[:2] == b'\x00\x36') < 3:
            continue   # 게임 서버 흐름이 아님 (주기 신호 없음)
        stream += [(t, i, b) for t, b in ms]
    stream.sort(key=lambda x: x[0])
    tr = Tracker(chars, names)
    for t, fi, b in stream:
        tr.feed(t, fi, b)
    if verbose:
        print(f'  {os.path.basename(path)}: 흐름 {len(flows)}, 메시지 {len(stream):,}, 캐릭터 {len(tr.seen)}')


WANT = (b'\x0b\x61', b'\x0c\x61', b'\x11\x56', b'\x1b\x56', b'\x8e\x56', b'\x8b\x8d')


class Tracker:
    """메시지를 시간순으로 받아 캐릭터별 값에 반영 (캡처 파일·실시간 공용). feed() 가 True 면 값이 바뀌었을 수 있음"""
    def __init__(self, chars, names):
        self.chars, self.names = chars, names
        self.cur = {}    # flow → (cid, srv)
        self.anon = {}   # flow → 캐릭터 모르는 구간용 임시 기록
        self.pend = {}   # flow → [(t, body)] 캐릭터 확정 전 메시지
        self.seen = set()

    def feed(self, t, fi, b):
        op = b[:2]
        if len(b) > 12: harvest_names(b, self.names)
        if op == b'\xbe\x90':          # 캐릭터 입장 시작 → 다음 43e3 까지 보류
            self.cur[fi] = None; self.pend[fi] = []
            return False
        if op == b'\x43\xe3' and len(b) >= 11:   # 입장: 내 캐릭터 번호
            cid, z, srv = struct.unpack_from('<IHH', b, 3)
            self.cur[fi] = (cid, srv)
            ch = self.chars.setdefault((cid, srv), Char(cid, srv)); self.seen.add((cid, srv))
            for pt, pb in self.pend.pop(fi, []):
                apply(ch, pt, pb)
            return True
        if op not in WANT:
            return False
        if op == b'\x0b\x61':          # 전체 카운터 목록 = 접속 직후 → 누구인지 43e3 로 확인될 때까지 보류
            # (be90 은 패치로 번호가 바뀔 수 있음. 직전 캐릭터에 섞이는 것보다 비워 두는 편이 나음)
            self.cur[fi] = None; self.pend[fi] = []
        if fi in self.pend:
            self.pend[fi].append((t, b)); return False
        who = self.cur.get(fi)
        if who is None:
            # 캡처를 게임 접속 뒤에 켜서 캐릭터를 모름 → 값은 버리고 변화만 '캐릭터 모름' 으로 기록
            apply(self.anon.setdefault(fi, Char(None, None)), t, b)
            return False
        apply(self.chars[who], t, b)
        return True


def apply(ch, t, b):
    op = b[:2]
    try:
        if op == b'\x0b\x61':       # 접속 시 카운터 전체
            n, p = varint(b, 2)
            for _ in range(n):
                cid, e, p = counter(b, p); ch.set_counter(cid, e, t, 'login')
        elif op == b'\x0c\x61':     # 카운터 하나 변경
            cid, e, _ = counter(b, 3); ch.set_counter(cid, e, t)
        elif op in (b'\x11\x56', b'\x1b\x56'):   # 인벤토리 전체 / 변경
            full = op == b'\x11\x56'
            seen_here = set()
            for iid in (I_KINA, I_ENGRAVED, I_STONE, I_ABYSS, I_SEASON, I_NMCOIN):
                v = item_count(b, iid)
                if v is None and full: v = 0   # 전체 목록에 없으면 0개
                if v is not None: ch.set_item(iid, v, t)
            stacks(ch, b, full, t)
            for m in CUR_RX.finditer(b):   # 재화류 아이템 전부 (후보용)
                if m.start() + 12 > len(b): continue
                iid = struct.unpack_from('<I', b, m.start())[0]
                v = struct.unpack_from('<Q', b, m.start() + 4)[0]
                if v < 1 << 40 and iid not in seen_here:
                    seen_here.add(iid); ch.set_cur(iid, v, t, 'login' if full else 'live')
        elif op == b'\x8e\x56':     # 상점 구매 수 목록: <u32 상품><u32 구매 수><u64 초기화 ms>
            i = b.find(struct.pack('<I', SHOP_WEEKLY))
            if i >= 0:
                used, rs = struct.unpack_from('<IQ', b, i + 4)
                ch.wk['shop'] = (used, t, rs / 1000)
        elif op == b'\x8b\x8d':     # 제작 횟수: <u32 레시피> 50 05 <u32 레시피><u32 횟수>
            k = struct.pack('<I', CRAFT_WEEKLY)
            i = b.find(k)
            if i >= 0 and b[i + 6:i + 10] == k:
                ch.wk['craft'] = (struct.unpack_from('<I', b, i + 10)[0], t, next_reset(t))
    except (IndexError, struct.error):
        pass


def stacks(ch, b, full, t):
    """산삼 재료: 항목 = <u8 변경><u8><u32 묶음 번호><u8><u16 칸><u8><u32 아이템><u64 개수>. 개수 0 = 묶음 없어짐"""
    k = struct.pack('<I', I_GINSENG)
    got = {}
    i = b.find(k)
    while i >= 8:
        if i + 12 <= len(b):
            got[struct.unpack_from('<I', b, i - 8)[0]] = struct.unpack_from('<Q', b, i + 4)[0]
        i = b.find(k, i + 1)
    if full:
        ch.gs = {}
    elif not got:
        return
    for u, n in got.items():
        if n: ch.gs[u] = n
        else: ch.gs.pop(u, None)
    ch.gs_at = t


def next_reset(t):
    """t 이후 첫 수요일 05:00 KST (주간 초기화)"""
    kst = dt.timezone(dt.timedelta(hours=9))
    d = dt.datetime.fromtimestamp(t, kst)
    r = d.replace(hour=5, minute=0, second=0, microsecond=0) + dt.timedelta(days=(2 - d.weekday()) % 7)
    if r <= d: r += dt.timedelta(days=7)
    return r.timestamp()


JOBS = ['검성', '수호성', '궁성', '살성', '마도성', '치유성', '정령성', '호법성', '권성']


def official():
    """docs/data/all.json (공식 홈페이지 수집) → {(charKey, 서버): (이름, 직업, 아이템레벨, 전투력, 시각)}"""
    res = {}
    try:
        with open(os.path.join(ROOT, 'docs', 'data', 'all.json'), encoding='utf-8') as fp:
            arr = json.load(fp)['characters']
    except (OSError, ValueError, KeyError):
        return res
    for x in arr:
        pr = x.get('profile') or {}
        m = re.search(r'charKey=(\d+)', pr.get('profileImage') or '')
        if m:
            res[(int(m.group(1)), x.get('serverId'))] = (pr.get('name'), pr.get('className'), pr.get('itemLevel'),
                                                       pr.get('combatPower'), x.get('updatedAt'))
    return res


def build(chars, names):
    out = {}
    off = official()
    for (cid, srv), ch in chars.items():
        cands = names.get((cid, srv), {})
        name = max(cands, key=cands.get) if cands else f'#{cid}'
        c = {'name': name, 'server': str(srv), 'cid': cid}
        # 공식 홈페이지 charKey = (서버 << 48) | 캐릭터 번호 — 패킷의 8바이트 값과 같음
        o = next((v for (k, s), v in off.items() if s == srv and k & 0xffffffff == cid), None)
        if o:
            c['job'] = JOBS.index(o[1]) if o[1] in JOBS else None
            c['ilv'], c['cp'], c['pat'] = o[2], o[3], o[4] or ''

        def reg(k):
            if k in ch.cnt:
                e = ch.cnt[k]
                return {'base': e['base'], 'bonus': e['bonus'], 'at': iso(ch.cnt_at[k])}
        if reg(C_ODE): c['ode'] = reg(C_ODE)
        if reg(C_NM): c['nm'] = reg(C_NM)
        if reg(C_SHUGO): c['shugo'] = reg(C_SHUGO)
        if reg(C_AWAKEN): c['aw'] = reg(C_AWAKEN)
        if reg(C_DAILY): c['dd'] = reg(C_DAILY)
        if ch.wk:
            c['wk'] = {k: {'used': u, 'at': iso(a), 'resets': iso(r)} for k, (u, a, r) in ch.wk.items()}
        if C_CR_LO in ch.cnt or C_CR_MID in ch.cnt:
            g = lambda k: (ch.cnt[k]['base'] + ch.cnt[k]['bonus']) if k in ch.cnt else None
            c['crk'] = {'lo': g(C_CR_LO), 'mid': g(C_CR_MID),
                        'at': iso(max(ch.cnt_at.get(C_CR_LO, 0), ch.cnt_at.get(C_CR_MID, 0)))}
            # 초기화(수·토 21시) 뒤에도 회랑에 들어가 열쇠를 받기 전까지 접속 목록은 0 → 열쇠가 있던 시각을 같이 남김
            for k, i in (('loHad', C_CR_LO), ('midHad', C_CR_MID)):
                if i in ch.had: c['crk'][k] = iso(ch.had[i])
        sc = {'t' + str(k): {'rem': ch.cnt[k]['base'], 'at': iso(ch.cnt_at[k])} for k in SANCT if k in ch.cnt}
        if sc: c['sc'] = sc
        if ch.inv:
            c['kn'] = {'kina': ch.inv.get(I_KINA), 'engraved': ch.inv.get(I_ENGRAVED),
                       'at': iso(max(ch.inv_at.get(I_KINA, 0), ch.inv_at.get(I_ENGRAVED, 0))),
                       'stone': ch.inv.get(I_STONE), 'abyss': ch.inv.get(I_ABYSS),
                       'season': ch.inv.get(I_SEASON), 'nmcoin': ch.inv.get(I_NMCOIN)}
        if ch.gs_at is not None:   # 큰 묶음 = 서버 공용 창고, 나머지 = 이 캐릭터 가방
            v = sorted(ch.gs.values())
            c['gs'] = {'store': v[-1] if v else 0, 'bag': sum(v[:-1]), 'at': iso(ch.gs_at)}
        out[f'{srv}_{name}'] = c
    return out


# ───────────── 후보 (이름 없는 값의 변화) ─────────────

KNOWN_C = {C_ODE: '오드', C_NM: '악몽', C_SHUGO: '슈고 열쇠', C_CR_LO: '하층 회랑 열쇠', C_CR_MID: '중층 회랑 열쇠',
           C_GRIEF: '성역 비탄', C_EROSION: '성역 침식', C_RUDRA: '성역 루드라', C_MUSPEL: '성역 무스펠', C_AWAKEN: '각성전', C_DAILY: '일일던전'}
KNOWN_I = {I_KINA: '키나', I_ENGRAVED: '각인키나', I_STONE: '강화석', I_ABYSS: '어비스 포인트', I_SEASON: '시즌주화',
           I_NMCOIN: '악몽주화', I_GINSENG: '산삼 재료 (가방·서버 창고 같은 번호)'}


def hint(e):
    """이름 없는 값에 붙일 추측"""
    h = []
    k, i = e['kind'], e['id']
    if k == 'c':
        if 90000001 <= i <= 90000099: h.append('성역 계열 (90000008 = 비탄)')
        elif 80000001 <= i <= 80000099: h.append('각성전 계열')
        elif 60000001 <= i <= 60000099: h.append('오드 계열')
        elif 200 <= i <= 299: h.append('회랑 열쇠 계열 (208·209)')
        elif 100 <= i <= 199: h.append('일일던전 계열 (101)')
        if e['from'] is not None:
            d = sum(e['to']) - sum(e['from'])
            if d == -1: h.append('1회 사용 → 입장권/횟수')
            elif d < 0: h.append(f'{-d} 감소')
            elif d > 0: h.append(f'{d} 증가 (충전/초기화?)')
    else:
        if e['from'] is not None:
            d = e['to'] - e['from']
            h.append(('+' if d > 0 else '') + f'{d:,}')
    return h


def build_cands(names, chars_out, memos):
    who_name = {}
    for c in chars_out.values():
        who_name[(c['cid'], int(c['server']))] = c['name']
    evs = []
    for e in sorted(LOG, key=lambda x: x['t']):
        known = (KNOWN_C if e['kind'] == 'c' else KNOWN_I).get(e['id'])
        evs.append({'t': iso(e['t']), 'ts': e['t'], 'who': who_name.get(e['who'], '캐릭터 모름') if e['who'] else '캐릭터 모름',
                    'kind': e['kind'], 'id': e['id'], 'hex': f"0x{e['id']:08X}" if e['kind'] == 'i' else '',
                    'from': e['from'], 'to': e['to'], 'src': e['src'], 'prev': iso(e['prev']) if e['prev'] else '',
                    'known': known or '', 'hint': [] if known else hint(e)})
    # 같은 순간(3초 안)에 바뀐 다른 값 → 함께 표시 (확인된 값 옆에서 바뀐 미확인 값이 단서)
    for e in evs:
        if e['src'] != 'live': continue
        w = []
        for x in evs:
            if (x['kind'], x['id']) == (e['kind'], e['id']) or x['src'] != 'live' or x['who'] != e['who'] or abs(x['ts'] - e['ts']) > 3:
                continue
            n = x['known'] or (f"카운터 {x['id']}" if x['kind'] == 'c' else x['hex'])
            if n not in w: w.append(n)
        e['with'] = w
    # 이름 없는 값 요약
    summ = {}
    for e in evs:
        if e['known']: continue
        key = (e['kind'], e['id'])
        s = summ.setdefault(key, {'kind': e['kind'], 'id': e['id'], 'hex': e['hex'], 'n': 0, 'live': 0, 'who': {}, 'hint': hint(e)[:1]})
        s['n'] += 1; s['live'] += e['src'] == 'live'
        s['who'][e['who']] = e['to']
    memo = [{'t': iso(m['t']), 'ts': m['t'], 'memo': m['memo']} for m in memos]
    for e in evs: del e['ts']
    return {'events': evs, 'unknown': sorted(summ.values(), key=lambda x: (-x['live'], -x['n'])),
            'memos': sorted(memo, key=lambda m: m['ts'])}


def write_json(path, obj):
    """임시 파일에 쓰고 바꿔치기 → 페이지가 반쯤 쓴 파일을 읽지 않게"""
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as fp:
        json.dump(obj, fp, ensure_ascii=False, indent=1)
    for i in range(20):   # 다른 프로그램(로컬 서버·동기화·백신)이 읽는 순간에는 Windows 가 거부함 → 잠깐 뒤 다시
        try:
            os.replace(tmp, path); return
        except PermissionError:
            if i == 19: raise
            time.sleep(0.05)


def write_outputs(chars, names, memos, out, base=None, pc='LOCAL', ver='pkt'):
    """pkt.json + cands.json 저장. base: 이전 pkt.json 의 chars (이번에 안 본 캐릭터는 그대로 유지)"""
    body = build(chars, names)
    cands = build_cands(names, body, memos)
    write_json(os.path.join(os.path.dirname(out), 'cands.json'), cands)
    merged = dict(base or {})
    for k, c in body.items():   # 같은 캐릭터가 이름 없이(#번호) 남아 있으면 지움
        for k2 in [k2 for k2, c2 in merged.items() if c2.get('cid') == c['cid'] and c2.get('server') == c['server']]:
            old = merged.pop(k2).get('crk') or {}
            for h in ('loHad', 'midHad'):   # 수집기를 다시 켜도 열쇠가 있던 시각은 이어받음
                if 'crk' in c and old.get(h, '') > c['crk'].get(h, ''): c['crk'][h] = old[h]
        merged[k] = c
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec='seconds')
    doc = {'p0': {'name': '패킷 테스트', 'status': {'at': now, 'ok': now, 'code': 'OK', 'chars': len(merged), 'ver': ver, 'pc': pc},
                  'chars': merged}}
    write_json(out, doc)
    return merged, cands


def default_inputs():
    base = os.path.join(HERE, 'out')
    got = {}
    for p in glob.glob(os.path.join(base, 'capture-*.zip')):
        got[re.search(r'(\d{8}-\d{6})', p).group(1)] = p
    for p in glob.glob(os.path.join(base, '*-*')):   # 압축 푼 폴더가 있으면 그쪽 (더 빠름), 실시간 수집 폴더(-live) 포함
        if os.path.isdir(p) and any(os.path.exists(os.path.join(p, f)) for f in ('capture.pcapng', 'capture.pcap')):
            got[re.search(r'(\d{8}-\d{6})', os.path.basename(p)).group(1)] = p
    return [got[k] for k in sorted(got)]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('inputs', nargs='*')
    ap.add_argument('--out', default=os.path.join(ROOT, 'docs', 'party', 'pkt.json'))
    ap.add_argument('-v', '--verbose', action='store_true')
    a = ap.parse_args()
    inputs = a.inputs or default_inputs()
    if not inputs:
        sys.exit('캡처가 없습니다 (scripts/capture/out/)')
    chars, names, memos = {}, {}, []
    for p in inputs:   # 시간순 → 뒤 캡처 값이 덮어씀
        process(p, chars, names, a.verbose, memos)
    body, cands = write_outputs(chars, names, memos, a.out)
    print(f'후보: cands.json  (변화 {len(cands["events"])}건, 이름 없는 값 {len(cands["unknown"])}개)')
    print(f'저장: {a.out}  (캐릭터 {len(body)}명)')
    for k, c in body.items():
        o, n, kn, cr = c.get('ode'), c.get('nm'), c.get('kn', {}), c.get('crk', {})
        print(f"  {c['name']:<6} 오드 {o['base'] if o else '-'}+{o['bonus'] if o else '-'}"
              f"  악몽 {n['base'] if n else '-'}+{n['bonus'] if n else '-'}"
              f"  키나 {kn.get('kina')}  각인 {kn.get('engraved')}  강화석 {kn.get('stone')}  회랑 하{cr.get('lo')}/중{cr.get('mid')}"
              f"  비탄 {c.get('sc', {}).get('t' + str(C_GRIEF), {}).get('rem')}"
              f"  각성 {(c.get('aw') or {}).get('base')}+{(c.get('aw') or {}).get('bonus')}  어비스 {kn.get('abyss')}"
              f"  상점 {c.get('wk', {}).get('shop', {}).get('used')}  제작 {c.get('wk', {}).get('craft', {}).get('used')}")


if __name__ == '__main__':
    main()
