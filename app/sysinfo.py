# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""What Thiran costs this computer, for the numbers at the top of Improve Thiran (owner, 2026-10-16: "more information
like the amount of RAM it uses, minimal graphics"; design: owner mode/design/step39-owner-page.html).

Read from Windows itself, nothing installed and nothing sent:
- memory: the computer's RAM in use (GlobalMemoryStatusEx) and Thiran's own programs' share (their working sets:
  this server, the AI engine it started, and the window with the programs its page runs in);
- the graphics card: its dedicated memory in use and Thiran's share (Windows' "GPU Adapter Memory" and "GPU Process
  Memory" counters, the numbers Task Manager shows), the card's total memory (from its driver's entry in the registry),
  and on NVIDIA cards also its name, temperature and load (nvidia-smi, which comes with the NVIDIA driver).
Read at most every 2 seconds; anything that cannot be read is None."""
import ctypes
import ctypes.wintypes
import os
import subprocess
import threading
import time

import idle  # Thiran's programs (idle.thiran_roots, idle.own_pids) and the counter structures

WINDOWS = os.name == "nt"
DWORD = ctypes.wintypes.DWORD
GB = 1024 ** 3
MIB = 1024 ** 2
DISPLAY_CLASS = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"
EVERY = 2.0  # seconds: a newer reading than this is reused
_CACHE = {"at": 0.0, "data": None}
_LOCK = threading.Lock()


class _MemoryStatus(ctypes.Structure):
    _fields_ = [("dwLength", DWORD), ("dwMemoryLoad", DWORD), ("ullTotalPhys", ctypes.c_ulonglong),
                ("ullAvailPhys", ctypes.c_ulonglong), ("ullTotalPageFile", ctypes.c_ulonglong),
                ("ullAvailPageFile", ctypes.c_ulonglong), ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong), ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]


class _ProcessMemory(ctypes.Structure):
    _fields_ = [("cb", DWORD), ("PageFaultCount", DWORD), ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t), ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t), ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t), ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t)]


class _LargeValue(ctypes.Structure):
    _fields_ = [("CStatus", DWORD), ("largeValue", ctypes.c_longlong)]


class _LargeItem(ctypes.Structure):
    _fields_ = [("szName", ctypes.c_wchar_p), ("FmtValue", _LargeValue)]


def ram():
    """(in use, total) bytes for the whole computer."""
    if not WINDOWS:
        return None, None
    m = _MemoryStatus()
    m.dwLength = ctypes.sizeof(_MemoryStatus)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)):
        return None, None
    return m.ullTotalPhys - m.ullAvailPhys, m.ullTotalPhys


def working_set(pid):
    """A program's memory in RAM (its working set, as Task Manager's "Memory" column), in bytes."""
    k32 = ctypes.windll.kernel32
    handle = k32.OpenProcess(0x1000 | 0x0010, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ
    if not handle:
        handle = k32.OpenProcess(0x1000, False, pid)
    if not handle:
        return 0
    try:
        pm = _ProcessMemory()
        pm.cb = ctypes.sizeof(_ProcessMemory)
        if not k32.K32GetProcessMemoryInfo(ctypes.c_void_p(handle), ctypes.byref(pm), pm.cb):
            return 0
        return pm.WorkingSetSize
    finally:
        k32.CloseHandle(ctypes.c_void_p(handle))


class _Counters:
    """Windows' graphics memory counters (dedicated memory: on the card itself), per program and per card."""

    def __init__(self):
        self.ok = False
        if not WINDOWS:
            return
        try:
            self.pdh = ctypes.windll.pdh
            handle = ctypes.POINTER(ctypes.c_void_p)
            self.pdh.PdhOpenQueryW.argtypes = [ctypes.c_wchar_p, ctypes.c_size_t, handle]
            self.pdh.PdhAddEnglishCounterW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_size_t, handle]
            self.pdh.PdhCollectQueryData.argtypes = [ctypes.c_void_p]
            self.pdh.PdhGetFormattedCounterArrayW.argtypes = [ctypes.c_void_p, DWORD, ctypes.POINTER(DWORD),
                                                              ctypes.POINTER(DWORD), ctypes.c_void_p]
            for fn in (self.pdh.PdhOpenQueryW, self.pdh.PdhAddEnglishCounterW, self.pdh.PdhCollectQueryData,
                       self.pdh.PdhGetFormattedCounterArrayW):
                fn.restype = ctypes.c_long
            self.query = ctypes.c_void_p()
            self.process, self.adapter = ctypes.c_void_p(), ctypes.c_void_p()
            if self.pdh.PdhOpenQueryW(None, 0, ctypes.byref(self.query)) != 0:
                return
            if self.pdh.PdhAddEnglishCounterW(self.query, "\\GPU Process Memory(*)\\Dedicated Usage", 0,
                                              ctypes.byref(self.process)) != 0:
                return
            if self.pdh.PdhAddEnglishCounterW(self.query, "\\GPU Adapter Memory(*)\\Dedicated Usage", 0,
                                              ctypes.byref(self.adapter)) != 0:
                return
            self.ok = True
        except (OSError, AttributeError):
            self.ok = False

    def _array(self, counter):
        size, count = DWORD(0), DWORD(0)
        status = self.pdh.PdhGetFormattedCounterArrayW(counter, 0x400, ctypes.byref(size), ctypes.byref(count), None)
        if status & 0xFFFFFFFF != 0x800007D2 or not size.value:  # PDH_MORE_DATA: the size it needs
            return []
        buf = ctypes.create_string_buffer(size.value)
        if self.pdh.PdhGetFormattedCounterArrayW(counter, 0x400, ctypes.byref(size), ctypes.byref(count), buf) != 0:
            return []
        items = ctypes.cast(buf, ctypes.POINTER(_LargeItem))
        return [(items[i].szName or "", items[i].FmtValue.largeValue) for i in range(count.value)
                if items[i].FmtValue.CStatus in (0, 1)]

    def read(self, own):
        """(dedicated memory in use on the busiest card, Thiran's programs' share of it) in bytes, or (None, None)."""
        if not self.ok or self.pdh.PdhCollectQueryData(self.query) != 0:
            return None, None
        used = max((v for _, v in self._array(self.adapter)), default=None)
        mine = 0
        for name, value in self._array(self.process):
            parts = name.split("_")  # pid_1234_luid_0x0_0xD3A5_phys_0
            try:
                pid = int(parts[parts.index("pid") + 1])
            except (ValueError, IndexError):
                continue
            if pid in own:
                mine += value
        return used, mine


_COUNTERS = None


def card_total():
    """The graphics card's own memory, from its driver's entry (the largest card), in bytes; None when unknown."""
    try:
        import winreg
    except ImportError:
        return None
    best = None
    for i in range(10):
        try:
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, DISPLAY_CLASS + "\\" + f"{i:04d}") as key:
                size = winreg.QueryValueEx(key, "HardwareInformation.qwMemorySize")[0]
                best = max(best or 0, int(size))
        except (OSError, ValueError):
            continue
    return best


def nvidia():
    """{"name", "used", "total", "temp", "load"} from nvidia-smi (bytes, °C, %), or None without an NVIDIA card."""
    try:
        r = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.used,memory.total,temperature.gpu,utilization.gpu",
                            "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=5,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.SubprocessError):
        return None
    line = (r.stdout or "").strip().splitlines()
    if r.returncode != 0 or not line:
        return None
    parts = [p.strip() for p in line[0].split(",")]
    if len(parts) < 5:
        return None

    def num(text):
        try:
            return float(text)
        except ValueError:
            return None
    used, total = num(parts[1]), num(parts[2])
    return {"name": parts[0], "used": used * MIB if used is not None else None,
            "total": total * MIB if total is not None else None, "temp": num(parts[3]), "load": num(parts[4])}


def read():
    """Everything at once (bytes, °C, %); reused for EVERY seconds."""
    global _COUNTERS
    with _LOCK:
        if _CACHE["data"] is not None and time.time() - _CACHE["at"] < EVERY:
            return _CACHE["data"]
        roots, table = idle.thiran_roots() if WINDOWS else ([os.getpid()], {})
        own = idle.own_pids(roots, table) if WINDOWS else {os.getpid()}
        used_ram, total_ram = ram()
        mine_ram = sum(working_set(pid) for pid in own) if WINDOWS else None
        if _COUNTERS is None:
            _COUNTERS = _Counters()
        card_used, card_mine = _COUNTERS.read(own)
        nv = nvidia()
        data = {
            "ram": {"used": used_ram, "total": total_ram, "thiran": mine_ram},
            "card": {"name": nv["name"] if nv else None,
                     "used": nv["used"] if nv and nv["used"] is not None else card_used,
                     "total": nv["total"] if nv and nv["total"] is not None else card_total(),
                     "thiran": card_mine, "temp": nv["temp"] if nv else None, "load": nv["load"] if nv else None},
        }
        _CACHE.update(at=time.time(), data=data)
        return data


if __name__ == "__main__":
    import json
    d = read()
    print(json.dumps({k: {kk: (round(v / GB, 2) if isinstance(v, (int, float)) and v and v > 10000 else v)
                          for kk, v in sub.items()} for k, sub in d.items()}, indent=1))
