#!/usr/bin/env python3
"""실시간 수집 + 확인 창 (파이썬 표준 라이브러리만, tkinter). exe 로 묶는 본체.

live.py 와 같은 방식으로 게임 서버 패킷을 읽고, 캐릭터별 값을 창의 표로 바로 보여준다.
- 게임 캐릭터에 들어가기 **전에** 켜 둘 것 (들어가는 순간에 어느 캐릭터인지 알 수 있음).
- 값은 파일(pkt.json)에도 남아서 다음에 켜면 이전 값부터 보인다.

사용:
  a2live.exe                                     (관리자 권한 자동 요청)
  py -I -X utf8 scripts/capture/live_app.py      (스크립트로: 관리자 권한으로 다시 띄움)
  py -I -X utf8 scripts/capture/live_app.py --replay <zip|폴더> [--speed 10]   # 시험 (관리자 불필요)
"""
import argparse, datetime as dt, json, os, queue, sys, threading, time

FROZEN = getattr(sys, 'frozen', False)
if not FROZEN:
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import live as L          # noqa: E402
import pkt_party as P     # noqa: E402

import tkinter as tk      # noqa: E402
from tkinter import ttk, messagebox  # noqa: E402

TITLE = '아이온2 실시간 수집'
KST = dt.timezone(dt.timedelta(hours=9))
HOUR, DAY = 3600, 86400


def data_dir():
    """exe: exe 옆 a2live_data 폴더. 스크립트: 레포의 docs/party (pkt.html 이 같이 읽음)"""
    if FROZEN:
        return os.path.join(os.path.dirname(os.path.abspath(sys.executable)), 'a2live_data')
    return os.path.join(P.ROOT, 'docs', 'party')


def is_admin():
    try:
        import ctypes
        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def relaunch_as_admin():
    """스크립트로 실행했을 때 관리자 권한으로 다시 띄움 (exe 는 처음부터 관리자 권한을 요청함)"""
    import ctypes, subprocess
    exe = sys.executable
    w = os.path.join(os.path.dirname(exe), 'pythonw.exe')
    if os.path.exists(w): exe = w
    args = subprocess.list2cmdline(['-I', '-X', 'utf8', os.path.abspath(__file__)] + sys.argv[1:])
    return ctypes.windll.shell32.ShellExecuteW(None, 'runas', exe, args, None, 1) > 32


# ───────────── 값 → 화면 글자 (사이트 캐릭터 관리 페이지와 같은 규칙) ─────────────

def tsec(iso):
    try:
        return dt.datetime.fromisoformat(iso).timestamp()
    except (TypeError, ValueError):
        return None


def period_start(dow, hour, now=None):
    """가장 최근의 (요일 dow: 일=0 … 토=6, KST hour 시) 경계 → epoch 초"""
    d = dt.datetime.fromtimestamp(now or time.time(), KST)
    diff = ((d.weekday() + 1) % 7 - dow) % 7
    if diff == 0 and d.hour < hour: diff = 7
    s = d.replace(hour=hour, minute=0, second=0, microsecond=0) - dt.timedelta(days=diff)
    return s.timestamp()


def corridor_start():
    return max(period_start(3, 21), period_start(6, 21))   # 수·토 21시


def N(v):
    return '–' if v is None else f'{v:,}'


def regen(v, mx, step, tick):
    """감지값 + 자연 충전 추정 (오드: KST 02시부터 3시간마다 15, 악몽: 05시마다 2)"""
    if not v or v.get('base') is None: return '–'
    base, t = v['base'], tsec(v.get('at'))
    if t is not None and base < mx:
        base = min(mx, base + max(0, tick(time.time()) - tick(t)) * step)
    return f"{base}(+{v.get('bonus') or 0})"


def ode_tick(s): return int((s + 7 * HOUR) // (3 * HOUR))
def nm_tick(s): return int((s + 4 * HOUR) // DAY)


def weekly(v, txt):
    """수 05시 초기화 값: 이번 주에 본 값이 아니면 ? (들어가면 다시 잡힘)"""
    if not v: return '–'
    t = tsec(v.get('at'))
    return txt(v) if t is not None and t >= period_start(3, 5) else '?'


def corridor(c, k):
    cr = c.get('crk')
    if not cr or cr.get(k) is None: return '–'
    had = (tsec(cr.get(k + 'Had')) or 0) >= corridor_start()
    v = cr[k]
    return '✓' if had and v == 0 else str(v) if had else '–'


def wk_used(w):
    if not w or w.get('used') is None: return '–'
    r = tsec(w.get('resets'))
    return f"{0 if r is not None and time.time() >= r else w['used']}/4"


def last_seen(c):
    ts = []
    for k in ('ode', 'nm', 'aw', 'dd', 'shugo', 'crk', 'kn', 'gs'):
        if isinstance(c.get(k), dict): ts.append(tsec(c[k].get('at')))
    for v in (c.get('sc') or {}).values(): ts.append(tsec(v.get('at')))
    for v in (c.get('wk') or {}).values(): ts.append(tsec(v.get('at')))
    ts = [t for t in ts if t]
    if not ts: return ''
    d = dt.datetime.fromtimestamp(max(ts))
    return d.strftime('%H:%M') if d.date() == dt.date.today() else d.strftime('%m/%d %H:%M')


def sanct(c, cid):
    return weekly((c.get('sc') or {}).get('t%d' % cid), lambda e: '✓' if e.get('rem') == 0 else str(e.get('rem')))


COLS = [   # (머리글, 폭, 값)
    ('캐릭터', 110, lambda c: c.get('name', '')),
    ('오드', 78, lambda c: regen(c.get('ode'), 840, 15, ode_tick)),
    ('악몽', 56, lambda c: regen(c.get('nm'), 14, 2, nm_tick)),
    ('각성전', 56, lambda c: weekly(c.get('aw'), lambda v: f"{v['base']}(+{v.get('bonus') or 0})")),
    ('일일', 50, lambda c: weekly(c.get('dd'), lambda v: f"{v['base']}(+{v.get('bonus') or 0})")),
    ('슈고', 44, lambda c: N((c.get('shugo') or {}).get('base'))),
    ('회랑하', 50, lambda c: corridor(c, 'lo')),
    ('회랑중', 50, lambda c: corridor(c, 'mid')),
    ('루드라', 50, lambda c: sanct(c, P.C_RUDRA)),
    ('침식', 44, lambda c: sanct(c, P.C_EROSION)),
    ('무스펠', 50, lambda c: sanct(c, P.C_MUSPEL)),
    ('비탄', 44, lambda c: sanct(c, P.C_GRIEF)),
    ('키나', 96, lambda c: N((c.get('kn') or {}).get('kina'))),
    ('각인키나', 86, lambda c: N((c.get('kn') or {}).get('engraved'))),
    ('강화석', 60, lambda c: N((c.get('kn') or {}).get('stone'))),
    ('어비스', 70, lambda c: N((c.get('kn') or {}).get('abyss'))),
    ('상점', 44, lambda c: wk_used((c.get('wk') or {}).get('shop'))),
    ('제작', 44, lambda c: wk_used((c.get('wk') or {}).get('craft'))),
    ('확인', 82, last_seen),
]
HELP = ('오드·악몽: 마지막 값 + 자연 충전 추정 · 각성전·일일·성역: 수요일 05시 초기화 뒤 아직 못 봤으면 ? · '
        '회랑: 이번 회차(수·토 21시)에 다 쓰면 ✓, 입장 기록 없으면 – · 성역 ✓ = 이번 주 끝')


# ───────────── 수집 스레드 ─────────────

class Worker(threading.Thread):
    def __init__(self, a, out, q):
        super().__init__(daemon=True)
        self.a, self.out, self.q = a, out, q
        self.stop = threading.Event()
        self.want_save = a.save
        self.save = None; self.save_dir = None

    def log(self, s):
        self.q.put(('log', s))

    def run(self):
        a = self.a
        ports = {int(x) for x in a.ports.split(',') if x.strip()}
        if a.replay:
            src = L.replay_source(a.replay, a.speed); ip = None
            self.q.put(('status', f'시험 재생: {os.path.basename(a.replay)}'))
        else:
            ip = a.ip or L.local_ip()
            msg = L.allow_firewall(sys.executable, clean=FROZEN)
            if msg: self.log(msg)
            try:
                src = L.raw_source(ip, ports)
            except PermissionError:
                self.q.put(('error', '관리자 권한이 필요합니다.\n프로그램을 마우스 오른쪽 → "관리자 권한으로 실행" 해 주세요.')); return
            except OSError as e:
                self.q.put(('error', f'패킷 수신을 시작하지 못했습니다 ({ip}).\n{e}')); return
            self.q.put(('status', f'수집 중 · IP {ip} · 게임 캐릭터에 들어가면 값이 잡힙니다'))
        col = L.Collector(ports, self.out, replay=bool(a.replay), every=1.0, log=self.log)
        self.q.put(('chars', dict(col.base)))
        shown, t_stat = col.changed, 0
        try:
            for t, pkt in src:
                if self.stop.is_set(): break
                if not a.replay and bool(self.want_save) != bool(self.save):   # 원본 저장 켜고 끄기
                    if self.save:
                        self.save.close(); self.save = None; col.save = None
                        self.log(f'  원본 저장 끔: {self.save_dir}')
                    else:
                        try:
                            self.save, self.save_dir = L.open_save(ip, ports, os.path.join(os.path.dirname(self.out), 'out'))
                            col.save = self.save
                            self.log(f'  원본 저장 중: {self.save_dir}')
                        except OSError as e:
                            self.want_save = False; self.log(f'[알림] 원본 저장을 시작하지 못했습니다: {e}')
                            self.q.put(('nosave', None))
                col.feed(t, pkt)
                if col.changed != shown:
                    shown = col.changed; self.q.put(('chars', dict(col.base)))
                now = time.time()
                if now - t_stat >= 1:
                    t_stat = now; self.q.put(('count', (col.n_in, col.n_out)))
        except Exception as e:   # 해석 중 예기치 못한 오류 → 창에 알리고 멈춤 (값은 저장)
            self.log(f'[오류] {type(e).__name__}: {e}')
        finally:
            if self.save: self.save.close()
            col.flush()
            self.q.put(('chars', dict(col.base)))
            self.q.put(('count', (col.n_in, col.n_out)))
            self.q.put(('done', bool(a.replay)))


# ───────────── 창 ─────────────

class App:
    def __init__(self, a):
        self.a = a
        self.dir = data_dir()
        os.makedirs(self.dir, exist_ok=True)
        self.out = a.out or os.path.join(self.dir, 'pkt.json')
        self.cfg_path = os.path.join(self.dir, 'a2live_settings.json')
        try:
            with open(self.cfg_path, encoding='utf-8') as fp: self.cfg = json.load(fp)
        except (OSError, ValueError):
            self.cfg = {}
        if a.save is None: a.save = self.cfg.get('save', not FROZEN)

        self.root = r = tk.Tk()
        r.title(TITLE)
        r.geometry(self.cfg.get('geometry', '1240x420'))
        r.minsize(700, 260)
        fam = 'Malgun Gothic' if sys.platform == 'win32' else 'WenQuanYi Zen Hei'
        for f in ('TkDefaultFont', 'TkTextFont', 'TkHeadingFont'):
            try:
                import tkinter.font as tkf
                tkf.nametofont(f).configure(family=fam, size=9)
            except tk.TclError:
                pass
        st = ttk.Style(r)
        st.configure('Treeview', rowheight=24)
        st.configure('Treeview.Heading', font=(fam, 9, 'bold'))

        top = ttk.Frame(r, padding=(8, 6, 8, 2)); top.pack(fill='x')
        self.status = ttk.Label(top, text='시작하는 중…'); self.status.pack(side='left')
        self.v_top = tk.BooleanVar(value=self.cfg.get('topmost', False))
        self.v_save = tk.BooleanVar(value=bool(a.save))
        ttk.Checkbutton(top, text='항상 위', variable=self.v_top, command=self.on_top).pack(side='right')
        if not a.replay:
            ttk.Checkbutton(top, text='원본 저장', variable=self.v_save, command=self.on_save).pack(side='right', padx=8)
        self.count = ttk.Label(top, text='', foreground='#777'); self.count.pack(side='right', padx=8)

        mid = ttk.Frame(r, padding=(8, 2)); mid.pack(fill='both', expand=True)
        cols = [c[0] for c in COLS]
        self.tv = tv = ttk.Treeview(mid, columns=cols, show='headings', height=6)
        for name, w, _ in COLS:
            tv.heading(name, text=name)
            tv.column(name, width=w, minwidth=36, anchor='w' if name == '캐릭터' else 'e', stretch=name == '캐릭터')
        sx = ttk.Scrollbar(mid, orient='horizontal', command=tv.xview)
        sy = ttk.Scrollbar(mid, orient='vertical', command=tv.yview)
        tv.configure(xscrollcommand=sx.set, yscrollcommand=sy.set)
        tv.grid(row=0, column=0, sticky='nsew'); sy.grid(row=0, column=1, sticky='ns'); sx.grid(row=1, column=0, sticky='ew')
        mid.rowconfigure(0, weight=1); mid.columnconfigure(0, weight=1)
        ttk.Label(r, text=HELP, foreground='#777', padding=(8, 0), wraplength=1200).pack(fill='x')

        bot = ttk.Frame(r, padding=(8, 4, 8, 8)); bot.pack(fill='both')
        self.logbox = tk.Text(bot, height=6, wrap='none', relief='flat', background='#f6f6f6', font=(fam, 9))
        self.logbox.pack(fill='both', expand=True)
        self.logbox.configure(state='disabled')
        ttk.Label(bot, text=f'값 저장 위치: {self.out}', foreground='#999').pack(anchor='w', pady=(4, 0))

        self.chars = {}
        self.q = queue.Queue()
        self.on_top()
        self.worker = Worker(a, self.out, self.q)
        self.worker.start()
        r.protocol('WM_DELETE_WINDOW', self.close)
        r.after(200, self.poll)
        r.after(30000, self.tick)

    # 설정
    def save_cfg(self):
        self.cfg.update(topmost=self.v_top.get(), save=self.v_save.get(), geometry=self.root.geometry())
        try:
            with open(self.cfg_path, 'w', encoding='utf-8') as fp: json.dump(self.cfg, fp, ensure_ascii=False)
        except OSError:
            pass

    def on_top(self):
        self.root.attributes('-topmost', self.v_top.get())

    def on_save(self):
        self.worker.want_save = self.v_save.get()

    # 화면 갱신
    def add_log(self, s):
        b = self.logbox
        b.configure(state='normal')
        b.insert('end', s.strip('\n') + '\n')
        n = int(b.index('end-1c').split('.')[0])
        if n > 300: b.delete('1.0', f'{n - 300}.0')
        b.see('end'); b.configure(state='disabled')

    def render(self):
        tv = self.tv
        rows = sorted(self.chars.items(), key=lambda kv: (str(kv[1].get('server')), -(kv[1].get('cp') or 0), kv[1].get('name', '')))
        keep = set()
        for k, c in rows:
            vals = [f(c) for _, _, f in COLS]
            keep.add(k)
            if tv.exists(k): tv.item(k, values=vals)
            else: tv.insert('', 'end', iid=k, values=vals)
        for k in tv.get_children():
            if k not in keep: tv.delete(k)
        for i, (k, _) in enumerate(rows):   # 순서 맞추기
            tv.move(k, '', i)

    def poll(self):
        try:
            while True:
                kind, v = self.q.get_nowait()
                if kind == 'log': self.add_log(v)
                elif kind == 'chars': self.chars = v; self.render()
                elif kind == 'status': self.status.configure(text=v)
                elif kind == 'count': self.count.configure(text=f'받은 패킷 {v[0]:,}')
                elif kind == 'nosave': self.v_save.set(False)
                elif kind == 'error':
                    self.status.configure(text='멈춤 (오류)', foreground='#c00')
                    self.add_log('[오류] ' + v)
                    messagebox.showerror(TITLE, v, parent=self.root)
                elif kind == 'done':
                    self.status.configure(text='시험 재생 끝' if v else '멈춤')
        except queue.Empty:
            pass
        self.root.after(200, self.poll)

    def tick(self):   # 충전 추정·초기화는 시간이 지나면 바뀜
        self.render()
        self.root.after(30000, self.tick)

    def close(self):
        self.save_cfg()
        self.worker.stop.set()
        self.worker.join(timeout=3)   # 마지막 값 저장
        self.root.destroy()

    def run(self):
        self.root.mainloop()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--ip', help='받을 네트워크의 내 IP (기본: 자동)')
    ap.add_argument('--ports', default='13328', help='게임 서버 포트 (쉼표로 여러 개)')
    ap.add_argument('--out', help='값 저장 파일 (기본: exe 옆 a2live_data/pkt.json, 스크립트는 docs/party/pkt.json)')
    ap.add_argument('--save', action='store_true', default=None, help='받은 패킷 원본을 파일로 남김')
    ap.add_argument('--no-save', dest='save', action='store_false', help='원본을 남기지 않음')
    ap.add_argument('--replay', help='저장된 캡처(zip/폴더)를 실시간처럼 흘림 (시험용)')
    ap.add_argument('--speed', type=float, default=0, help='--replay 속도 배수 (0 = 최대한 빨리)')
    a = ap.parse_args()
    if sys.platform == 'win32':
        try:
            import ctypes
            ctypes.windll.shcore.SetProcessDpiAwareness(1)   # 고해상도 화면에서 글자 흐림 방지
        except Exception:
            pass
        if not a.replay and not FROZEN and not is_admin():
            if relaunch_as_admin(): return
    App(a).run()


if __name__ == '__main__':
    main()
