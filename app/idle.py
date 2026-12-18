# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Is the laptop resting? (owner, 2026-10-12: "when the laptop is detected idle, not Thiran, cuz he might minimize it
and play a game".) Thiran works in the background only while the whole laptop rests:

- nobody has used the keyboard or mouse for 10 minutes;
- other programs use less than 15% of the graphics card and less than 25% of the processor (Thiran's own
  programs do not count: the server, the AI engine, the window, practice and compiling);
- no video is playing and no game, film or presentation fills the screen;
- for the version people download, the laptop is plugged in (owner's choice: light practice, plugged in only).

Only what Windows already reports is read (ctypes, nothing to install): the time of the last key or mouse input, the
power status, the screen's busy state, each program's processor time and each program's share of the graphics card
(the same numbers Task Manager shows). Nothing is saved or sent.
"""
import ctypes
import ctypes.wintypes
import os
import time

IDLE_INPUT = 600   # seconds without the keyboard or mouse
OTHERS_GPU = 15    # % of the graphics card used by other programs
OTHERS_CPU = 25    # % of the processor used by other programs
VIDEO = 1          # % of a video engine in use by another program: a video is playing

WINDOWS = os.name == "nt"
DWORD = ctypes.wintypes.DWORD
if WINDOWS:
    user32, kernel32, shell32 = ctypes.windll.user32, ctypes.windll.kernel32, ctypes.windll.shell32
    kernel32.OpenProcess.restype = ctypes.c_void_p  # handles are pointers: as plain numbers they could be cut short
    kernel32.OpenProcess.argtypes = [DWORD, ctypes.c_bool, DWORD]
    kernel32.CreateToolhelp32Snapshot.restype = ctypes.c_void_p
    kernel32.CreateToolhelp32Snapshot.argtypes = [DWORD, DWORD]
    kernel32.CloseHandle.argtypes = [ctypes.c_void_p]


# ---------- the keyboard and mouse, the power, the screen ----------

class _LastInput(ctypes.Structure):
    _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", DWORD)]


def input_idle():
    """Seconds since the last key press or mouse move anywhere on the laptop (0 if unknown: counts as in use)."""
    if not WINDOWS:
        return 0.0
    info = _LastInput(ctypes.sizeof(_LastInput), 0)
    if not user32.GetLastInputInfo(ctypes.byref(info)):
        return 0.0
    return ((kernel32.GetTickCount() - info.dwTime) & 0xFFFFFFFF) / 1000  # the tick count wraps after 49 days


class _Power(ctypes.Structure):
    _fields_ = [("ACLineStatus", ctypes.c_ubyte), ("BatteryFlag", ctypes.c_ubyte), ("BatteryLifePercent", ctypes.c_ubyte),
                ("SystemStatusFlag", ctypes.c_ubyte), ("BatteryLifeTime", DWORD), ("BatteryFullLifeTime", DWORD)]


def plugged_in():
    """On mains power (a computer without a battery is always). Unknown counts as on battery."""
    if not WINDOWS:
        return False
    p = _Power()
    if not kernel32.GetSystemPowerStatus(ctypes.byref(p)):
        return False
    return p.ACLineStatus == 1 or p.BatteryFlag == 128  # 128: no system battery


def screen_busy():
    """A game, film or other program fills the screen, or a presentation runs (Windows' own "do not disturb" states).
    A locked screen counts as resting."""
    if not WINDOWS:
        return False
    state = ctypes.c_int(0)
    if shell32.SHQueryUserNotificationState(ctypes.byref(state)) != 0:
        return False
    return state.value in (2, 3, 4, 7)  # BUSY (full screen), RUNNING_D3D_FULL_SCREEN, PRESENTATION_MODE, APP


# ---------- which programs are Thiran's own ----------

class _ProcessEntry(ctypes.Structure):
    _fields_ = [("dwSize", DWORD), ("cntUsage", DWORD), ("th32ProcessID", DWORD), ("th32DefaultHeapID", ctypes.c_size_t),
                ("th32ModuleID", DWORD), ("cntThreads", DWORD), ("th32ParentProcessID", DWORD),
                ("pcPriClassBase", ctypes.c_long), ("dwFlags", DWORD), ("szExeFile", ctypes.c_wchar * 260)]


def processes():
    """{pid: (parent pid, program name)} of every running program."""
    found = {}
    if not WINDOWS:
        return found
    snap = kernel32.CreateToolhelp32Snapshot(0x2, 0)  # TH32CS_SNAPPROCESS
    if not snap or snap == ctypes.c_void_p(-1).value:
        return found
    try:
        entry = _ProcessEntry()
        entry.dwSize = ctypes.sizeof(_ProcessEntry)
        ok = kernel32.Process32FirstW(ctypes.c_void_p(snap), ctypes.byref(entry))
        while ok:
            found[entry.th32ProcessID] = (entry.th32ParentProcessID, entry.szExeFile)
            ok = kernel32.Process32NextW(ctypes.c_void_p(snap), ctypes.byref(entry))
    finally:
        kernel32.CloseHandle(ctypes.c_void_p(snap))
    return found


def own_pids(roots, table=None):
    """The roots and everything they started (and that started in turn): Thiran's own programs."""
    table = processes() if table is None else table
    children = {}
    for pid, (parent, _) in table.items():
        if pid != parent:
            children.setdefault(parent, []).append(pid)
    own, todo = set(), [r for r in roots if r]
    while todo:
        pid = todo.pop()
        if pid not in own:
            own.add(pid)
            todo.extend(children.get(pid, ()))
    return own


def thiran_roots():
    """This server and, when the Thiran AI window started it, the window's program too (its page runs in programs
    of its own). Started from a console, only the server: the console's other programs are not Thiran's."""
    me = os.getpid()
    table = processes()
    parent = table.get(me, (0, ""))[0]
    name = table.get(parent, (0, ""))[1].lower()
    return ([me, parent] if name.startswith(("pythonw", "thiran")) else [me]), table


# ---------- what other programs use ----------

class _FileTime(ctypes.Structure):
    _fields_ = [("low", DWORD), ("high", DWORD)]

    def value(self):
        return (self.high << 32) | self.low


def _system_times():
    idle, kernel, user = _FileTime(), _FileTime(), _FileTime()
    kernel32.GetSystemTimes(ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user))
    return kernel.value() + user.value() - idle.value(), kernel.value() + user.value()  # busy, all (kernel counts idle)


def _process_time(pid):
    handle = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return None
    try:
        c, e, k, u = _FileTime(), _FileTime(), _FileTime(), _FileTime()
        if not kernel32.GetProcessTimes(ctypes.c_void_p(handle), ctypes.byref(c), ctypes.byref(e), ctypes.byref(k), ctypes.byref(u)):
            return None
        return k.value() + u.value()
    finally:
        kernel32.CloseHandle(handle)


class _CounterValue(ctypes.Structure):
    _fields_ = [("CStatus", DWORD), ("doubleValue", ctypes.c_double)]


class _CounterItem(ctypes.Structure):
    _fields_ = [("szName", ctypes.c_wchar_p), ("FmtValue", _CounterValue)]


class _GpuCounter:
    """Windows' "GPU Engine" counters, one per program and engine of each graphics card (Task Manager's numbers)."""

    def __init__(self):
        self.ok = False
        if not WINDOWS:
            return
        try:
            self.pdh = ctypes.windll.pdh
            self.query, self.counter = ctypes.c_void_p(), ctypes.c_void_p()
            pdh, handle = self.pdh, ctypes.POINTER(ctypes.c_void_p)
            pdh.PdhOpenQueryW.argtypes = [ctypes.c_wchar_p, ctypes.c_size_t, handle]
            pdh.PdhAddEnglishCounterW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_size_t, handle]
            pdh.PdhCollectQueryData.argtypes = [ctypes.c_void_p]
            pdh.PdhGetFormattedCounterArrayW.argtypes = [ctypes.c_void_p, DWORD, ctypes.POINTER(DWORD), ctypes.POINTER(DWORD),
                                                         ctypes.c_void_p]
            for fn in (pdh.PdhOpenQueryW, pdh.PdhAddEnglishCounterW, pdh.PdhCollectQueryData, pdh.PdhGetFormattedCounterArrayW):
                fn.restype = ctypes.c_long
            if self.pdh.PdhOpenQueryW(None, 0, ctypes.byref(self.query)) != 0:
                return
            if self.pdh.PdhAddEnglishCounterW(self.query, "\\GPU Engine(*)\\Utilization Percentage", 0,
                                              ctypes.byref(self.counter)) != 0:
                return
            self.pdh.PdhCollectQueryData(self.query)  # the first reading: the next one gives the average since
            self.ok = True
        except (OSError, AttributeError):
            self.ok = False

    def read(self):
        """[(pid, engine, engine type, % in use)] averaged since the previous read, or None when not measurable."""
        if not self.ok or self.pdh.PdhCollectQueryData(self.query) != 0:
            return None
        size, count = DWORD(0), DWORD(0)
        status = self.pdh.PdhGetFormattedCounterArrayW(self.counter, 0x200, ctypes.byref(size), ctypes.byref(count), None)
        if status & 0xFFFFFFFF != 0x800007D2 or not size.value:  # PDH_MORE_DATA: the size it needs
            return [] if status == 0 else None
        buf = ctypes.create_string_buffer(size.value)
        if self.pdh.PdhGetFormattedCounterArrayW(self.counter, 0x200, ctypes.byref(size), ctypes.byref(count), buf) != 0:
            return None
        items = ctypes.cast(buf, ctypes.POINTER(_CounterItem))
        rows = []
        for i in range(count.value):
            item = items[i]
            if item.FmtValue.CStatus not in (0, 1) or not item.szName:  # valid or new data only
                continue
            parts = item.szName.split("_")  # pid_1234_luid_0x0_0xD3A5_phys_0_eng_3_engtype_VideoDecode
            try:
                pid = int(parts[parts.index("pid") + 1])
                engine = "_".join(parts[parts.index("luid"):parts.index("engtype")])
                kind = "_".join(parts[parts.index("engtype") + 1:])
            except (ValueError, IndexError):
                continue
            rows.append((pid, engine, kind, item.FmtValue.doubleValue))
        return rows


class Sampler:
    """What other programs used since the previous sample: the processor (%), the busiest graphics engine (%, None
    when Windows cannot tell) and whether one of them plays a video. The first sample only starts the count."""

    def __init__(self):
        self.gpu = _GpuCounter()
        self.last = None  # (time, system busy, system all, {pid: processor time})

    def sample(self, own):
        busy, everything = _system_times() if WINDOWS else (0, 0)
        times = {pid: t for pid in own if (t := _process_time(pid)) is not None} if WINDOWS else {}
        gpu_rows = self.gpu.read()
        last, self.last = self.last, (time.time(), busy, everything, times)
        if last is None:
            return None
        spent = everything - last[2]
        ours = sum(max(0, t - last[3].get(pid, t)) for pid, t in times.items())  # new programs: from their next sample
        cpu = 100 * max(0, (busy - last[1]) - ours) / spent if spent > 0 else 0.0
        gpu, video = None, False
        if gpu_rows is not None:
            per_engine = {}
            for pid, engine, kind, used in gpu_rows:
                if pid in own:
                    continue
                per_engine[engine] = per_engine.get(engine, 0.0) + used
                video = video or (kind.lower().startswith("videodecode") and used >= VIDEO)
            gpu = max(per_engine.values(), default=0.0)
        return {"cpu": round(min(cpu, 100.0), 1), "gpu": None if gpu is None else round(min(gpu, 100.0), 1),
                "video": video, "seconds": round(time.time() - last[0], 1)}


# ---------- the decision ----------

def facts(sample, need_power):
    """Everything the decision needs, read now (sample: from Sampler.sample)."""
    return {"input_idle": round(input_idle()), "screen_busy": screen_busy(),
            "plugged_in": plugged_in() if need_power else None, "sample": sample}


def decide(f, need_power, working=False):
    """(resting, reasons it is not) from facts(): a pure function, so the rules can be tested. working: Thiran is
    working in the background now; then the processor rule does not apply (its own short compile programs end between
    two samples, so their time would count as other programs'): it only decides when Thiran may start."""
    why = []
    if f["input_idle"] < IDLE_INPUT:
        why.append(f"the keyboard or mouse was used {f['input_idle']} s ago")
    if f["screen_busy"]:
        why.append("something fills the screen (a game, a film or a presentation)")
    if need_power and not f["plugged_in"]:
        why.append("on battery")
    s = f["sample"]
    if s is None:
        why.append("still measuring")
    else:
        if s["gpu"] is not None and s["gpu"] >= OTHERS_GPU:
            why.append(f"other programs use {s['gpu']:.0f}% of the graphics card")
        if s["video"]:
            why.append("a video is playing")
        if s["cpu"] >= OTHERS_CPU and not working:
            why.append(f"other programs use {s['cpu']:.0f}% of the processor")
    return not why, why
