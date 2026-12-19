# Copyright 2026 imtonyhere. Licence: Apache 2.0 with conditions (never sold; changed versions renamed), see LICENSE.md.
"""Thiran AI as its own app window (pywebview, owner's choice).

Double-click the "Thiran AI" shortcut (made by create-shortcut.bat): this starts Thiran AI's server without a console
window and opens the app in a window with the Thiran AI icon. Closing the window keeps Thiran AI running by the
clock, with the AI brain unloaded from the graphics card (ByTheClock below); Quit closes it completely (the AI engine
too). Starting it again while it waits there opens that window instead of a second one. If Thiran AI is already
running from start.bat, this only opens a window, which closes as before and leaves it running.
The window has no Windows title bar: Thiran's own top bar is the title bar (WindowButtons below).
Thiran AI's icon sits by the clock (the tray) with Open, the phone address, the access code and Quit.

The server's messages go to data/logs/server.log, the window's storage (the remembered access code, the chat on
screen) to data/window. Needs: python -m pip install pywebview (see requirements.txt).
"""
import ctypes
import ctypes.wintypes
import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

APP = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(APP)
with open(os.path.join(ROOT, "config.json"), encoding="utf-8") as f:
    CONFIG = json.load(f)
URL = f"http://127.0.0.1:{CONFIG['port']}"
ICON = os.path.join(APP, "static", "thiran-ai.ico")
LOGS = os.path.join(ROOT, "data", "logs")
TITLE = CONFIG.get("app_name", "Thiran AI")
MIN_SIZE = (900, 620)  # the window's smallest size at 100% (pywebview multiplies it by the scale once, at the start)

# Started from the shortcut (pythonw), there is no console: messages, also from the window library, go to a log file.
if sys.stdout is None or sys.stderr is None:
    os.makedirs(LOGS, exist_ok=True)
    sys.stdout = sys.stderr = open(os.path.join(LOGS, "window.log"), "w", encoding="utf-8", errors="replace", buffering=1)

# Sharp at every Windows scale, also after the scale is changed and on a second screen with another scale (owner,
# 2026-10-17: "it gets expanded and looks pixelated" at 200%). pywebview only asks Windows for the scale of the moment
# Windows was signed into (SetProcessDPIAware), so after a change Windows stretched the window like a picture.
# Per-monitor v2 must be set before any window exists; pywebview's own call later then changes nothing. A new scale
# moves through WM_DPICHANGED in enable_snapping; the page itself follows by WebView2.
try:
    ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))  # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
except (AttributeError, OSError):
    pass  # Windows 10 before 1703: the scale of the sign-in, as before


def message(text, yes_no=False):
    """A plain Windows message box (works from any thread, also while the window closes)."""
    flags = (0x04 | 0x20) if yes_no else 0x40  # MB_YESNO | MB_ICONQUESTION, or MB_ICONINFORMATION
    return ctypes.windll.user32.MessageBoxW(0, text, TITLE, flags | 0x40000) == 6  # MB_TOPMOST; IDYES = 6


def access_code():
    """The laptop's own access code: the app window unlocks itself, as there is no console window to read it from."""
    try:
        with open(os.path.join(ROOT, "data", "settings.json"), encoding="utf-8") as f:
            return str(json.load(f).get("access_code", ""))
    except (OSError, ValueError):
        return ""


def answering():
    try:
        with urllib.request.urlopen(URL + "/", timeout=1) as r:
            return r.status == 200
    except (OSError, urllib.error.URLError):
        return False


def api(path, body):
    req = urllib.request.Request(URL + path, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "X-Access-Code": access_code()})
    with urllib.request.urlopen(req, timeout=5) as r:
        return json.load(r)


def start_server():
    """Thiran AI's server in the background, without a console window. Returns the process (None if it was running)."""
    if answering():
        return None
    os.makedirs(LOGS, exist_ok=True)
    log = open(os.path.join(LOGS, "server.log"), "w", encoding="utf-8", errors="replace")
    # The Thiran AI download brings "Thiran AI Server.exe" (Python under Thiran AI's name, so Task Manager says
    # "Thiran AI server", not "Python"); a computer set up by hand uses Python's own python.exe.
    here = os.path.dirname(sys.executable)
    python = next((p for p in (os.path.join(here, "Thiran AI Server.exe"), os.path.join(here, "python.exe"))
                   if os.path.exists(p)), sys.executable)
    proc = subprocess.Popen([python, os.path.join(APP, "server.py")],
                            cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW)
    log.close()  # the server keeps its own handle
    for _ in range(60):  # it answers within a second or two; the AI engine keeps loading behind the loading screen
        if answering():
            return proc
        if proc.poll() is not None:
            break
        time.sleep(0.25)
    try:
        with open(os.path.join(LOGS, "server.log"), encoding="utf-8", errors="replace") as f:
            tail = "\n".join(f.read().splitlines()[-6:])
    except OSError:
        tail = ""
    message("Thiran AI could not start.\n\n" + (tail or "No messages were written.") + "\n\nThe full messages are in data\\logs\\server.log.")
    sys.exit(1)


def stop_server(proc):
    """Ask Thiran AI to stop (it stops the AI engine first); if it does not within 10 seconds, end it."""
    try:
        api("/api/quit", {})
        proc.wait(timeout=10)
    except (OSError, urllib.error.URLError, subprocess.TimeoutExpired, ValueError):
        proc.terminate()  # the engine still closes: it is tied to the server process (engine.py)


WINDOW_DATA = os.path.join(ROOT, "data", "window")  # the window's storage
NOTES = os.path.join(ROOT, "data", "desktop.json")  # the window's own note: whether the first-close message was shown


def first_close_shown():
    try:
        with open(NOTES, encoding="utf-8") as f:
            return json.load(f).get("first_close_shown") is True
    except (OSError, ValueError, AttributeError):
        return False


def remember_first_close():
    try:
        with open(NOTES, "w", encoding="utf-8") as f:
            json.dump({"first_close_shown": True}, f)
    except OSError:
        pass  # then the message shows once more


def redraw(window):
    """Without a title bar, the page draws nothing when the window comes back (from the taskbar or the clock) until
    its size changes: hiding and showing the page once makes it draw again."""
    try:
        from System import Action
        page = window.native.browser.webview

        def go():
            page.Visible = False
            page.Visible = True
        window.native.BeginInvoke(Action(go))
    except Exception:  # noqa: BLE001 - at worst the user resizes the window once
        pass


class ByTheClock:
    """Closing the window keeps Thiran AI running by the clock (owner, 2026-10-12, both versions;
    design/previews/step35-tray-first-close.html): the window hides and the server unloads the AI brain from the
    graphics card, so games and other programs stay fast. Open in the icon's menu, or starting Thiran AI again, brings
    the window back and loads the brain again. Quit (the icon's menu, the ≡ menu, the first-close message) closes
    Thiran AI completely. The first time, the page explains this once (firstClose() in app.js)."""

    def __init__(self):
        self.window = None
        self.quitting = False
        self.agreed = False  # the page already asked whether to stop what runs, and the answer was "Quit and stop it"
        self.hidden = False
        self._lock = threading.Lock()  # the server hears "hidden" and "open" in the order they happen

    def hide(self):
        with self._lock:
            if self.hidden:
                return
            self.hidden = True
            self.window.hide()
            self._tell(True)
        threading.Thread(target=self._wait, daemon=True).start()

    def show(self):
        with self._lock:
            was, self.hidden = self.hidden, False
            if was:
                self.window.show()
                self._tell(False)
        on_ui(self.window.native, lambda: bring_back(self.window))
        if was:
            redraw(self.window)

    def quit(self):
        self.quitting = True
        self.window.destroy()

    def _wait(self):
        """While the window waits: tells the server every second (so a second start of Thiran AI finds it) and
        opens when the server says so."""
        while True:
            time.sleep(1)
            with self._lock:
                if not self.hidden:
                    return
                reply = self._tell(True)
            if reply.get("show"):
                self.show()

    @staticmethod
    def _tell(hidden):
        try:
            return api("/api/window", {"hidden": hidden})
        except (OSError, urllib.error.URLError, ValueError):
            return {}
WM_NCLBUTTONDOWN = 0xA1
GRAB = {"move": 2, "l": 10, "r": 11, "t": 12, "tl": 13, "tr": 14, "b": 15, "bl": 16, "br": 17}  # HTCAPTION, HTLEFT, ...


class WindowButtons:
    """What Thiran's top bar calls in this window (app.js): the window has no Windows title bar (owner's choice,
    design/previews/step19-top-bar.html), so the bar's own buttons minimise, maximise and close it, and the bar and
    the window's edges hand moving and resizing to Windows itself, which also gives snapping to the screen's edges."""

    def __init__(self, clock):
        self._window = None
        self._clock = clock

    def _form(self):
        return self._window.native

    def _on_ui(self, fn, result=False):
        """Runs fn on the window's own thread (Windows Forms needs that), and returns its result when asked."""
        from System import Action, Func, Object
        form = self._form()
        if result:
            return form.Invoke(Func[Object](fn))
        form.BeginInvoke(Action(fn))
        return None

    def minimize(self):
        self._window.minimize()

    def is_maximized(self):
        from System.Windows.Forms import FormWindowState
        return bool(self._on_ui(lambda: self._form().WindowState == FormWindowState.Maximized, result=True))

    def toggle_max(self):
        from System.Windows.Forms import FormWindowState

        def go():
            form = self._form()
            if form.WindowState == FormWindowState.Maximized:
                form.WindowState = FormWindowState.Normal
            else:
                fit_maximized(form)
                form.WindowState = FormWindowState.Maximized
            return True
        self._on_ui(go, result=True)
        return self.is_maximized()

    def close(self):
        self._window.destroy()  # the "closing" check below sends Thiran by the clock

    def to_tray(self):
        """The first-close message's "Got it" (also Esc, or a click outside it): by the clock, without the message
        from now on."""
        remember_first_close()
        self._clock.hide()

    def quit(self, agreed=False):
        """Quit Thiran AI (the ≡ menu, the first-close message): closes it completely. agreed: the page already asked
        in its own window (ask() in app.js) whether to stop what runs, and the answer was yes."""
        remember_first_close()
        self._clock.agreed = bool(agreed)
        self._clock.quit()

    def flash(self):
        """Blinks Thiran's taskbar button until the window is brought to the front: an answer has finished while the
        learner works in another window (owner's wish, 2026-10-09). Nothing happens when Thiran is already in front."""
        class FLASHWINFO(ctypes.Structure):
            _fields_ = [("cbSize", ctypes.c_uint), ("hwnd", ctypes.c_void_p), ("dwFlags", ctypes.c_uint),
                        ("uCount", ctypes.c_uint), ("dwTimeout", ctypes.c_uint)]
        user32 = ctypes.windll.user32
        user32.GetForegroundWindow.restype = ctypes.c_void_p
        hwnd = int(self._on_ui(lambda: int(self._form().Handle.ToInt64()), result=True))
        if (user32.GetForegroundWindow() or 0) == hwnd:
            return False
        info = FLASHWINFO(ctypes.sizeof(FLASHWINFO), hwnd, 0x2 | 0xC, 0, 0)  # FLASHW_TRAY | FLASHW_TIMERNOFG
        user32.FlashWindowEx(ctypes.byref(info))
        return True

    def save_file(self, name, text):
        """"Save as" with Windows' own dialog (the window does not do web downloads). Returns where, or "" if cancelled."""
        import webview
        chosen = self._window.create_file_dialog(webview.FileDialog.SAVE, save_filename=name,
                                                 file_types=("Text with Markdown (*.md)", "All files (*.*)"))
        if not chosen:
            return ""
        path = chosen[0] if isinstance(chosen, (tuple, list)) else chosen
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
        return path

    def open_mail(self, url):
        """Feedback (app.js, design/previews/step36-feedback.html): the learner's own email app opens with the report
        written in, and they press Send there; Thiran sends nothing. Only a mailto: address. False: no email app."""
        url = str(url)
        if not url.startswith("mailto:") or len(url) > 30000:
            return False
        try:
            os.startfile(url)
            return True
        except OSError:
            return False

    def open_star(self):
        """The star window (app.js, owner 19 Dec 2026): Thiran's page on GitHub opens in the learner's own browser, where
        they star it themselves; Thiran sends nothing. Only this one fixed address."""
        try:
            os.startfile("https://github.com/imtonyhere/thiran-ai")
            return True
        except OSError:
            return False

    def open_folder(self):
        """The ≡ menu's "Open the Thiran AI folder": data, where chats and reports are kept, in File Explorer."""
        os.startfile(os.path.join(ROOT, "data"))

    def drag(self):
        self._grab("move")

    def resize(self, edge):
        if edge in GRAB:
            self._grab(edge)

    def _grab(self, what):
        """Windows takes over as if the mouse had pressed the title bar (or an edge): moving, snapping, resizing."""
        def go():
            hwnd = ctypes.c_void_p(int(self._form().Handle.ToInt64()))
            ctypes.windll.user32.ReleaseCapture()
            ctypes.windll.user32.SendMessageW(hwnd, WM_NCLBUTTONDOWN, ctypes.c_size_t(GRAB[what]), ctypes.c_ssize_t(0))
        self._on_ui(go)


def lan_addresses():
    """This laptop's addresses on the home network, as server.py prints them: where a phone reaches Thiran AI."""
    ips = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith(("127.", "169.254.")):
                ips.add(ip)
    except OSError:
        pass
    return sorted(ips)


MENU_WIDTH = 232  # the tray menu's width, in the page's pixels (static/tray.html)


def bring_back(window):
    """The Thiran AI window to the front, restored as it was (maximised or not) if it sat in the taskbar."""
    hwnd = ctypes.c_void_p(int(window.native.Handle.ToInt64()))
    if ctypes.windll.user32.IsIconic(hwnd):
        ctypes.windll.user32.ShowWindow(hwnd, 9)  # SW_RESTORE
    ctypes.windll.user32.SetForegroundWindow(hwnd)


def on_ui(form, fn):
    """Runs fn on the windows' own thread (Windows Forms needs that) and waits for it."""
    from System import Action
    if form.InvokeRequired:
        form.Invoke(Action(fn))
    else:
        fn()


class TrayMenu:
    """The menu of Thiran AI's icon by the clock (owner's idea and layout, design/previews/step26-tray-menu.html):
    a small window of its own showing static/tray.html, made once at the start, hidden, and shown above the icon
    when it is clicked, without taking the focus; clicking anywhere else (or Esc) hides it. The page calls these functions. Windows' own tray menu
    cannot slide or fill like the owner's dropdown, so Thiran draws it."""

    def __init__(self, owns_server):
        self._owns_server = owns_server
        self._main = None    # the Thiran AI window
        self._clock = None   # its ByTheClock
        self._menu = None    # this menu's window
        self._height = 150   # the page tells the real one (fit)
        self._hidden_at = 0.0
        self._timer = None   # watches for clicks outside the open menu
        self._primed = False

    # ---- called by the page
    def info(self):
        port = URL.rsplit(":", 1)[1]
        phones = [] if CONFIG.get("host") in ("127.0.0.1", "localhost") else [f"http://{ip}:{port}" for ip in lan_addresses()]
        # Started from start.bat, Thiran AI keeps running in its console: then this only closes the window.
        return {"title": TITLE, "phones": phones, "quit": "Quit " + TITLE if self._owns_server else "Close the window"}

    def code(self):
        return access_code()  # read from data/settings.json only when "Show the access code" is clicked

    def copy(self, text):
        from System.Windows.Forms import Clipboard
        on_ui(self._menu.native, lambda: Clipboard.SetText(str(text)))
        return True

    def open(self):
        self.hide()
        self._clock.show()  # also from the clock, where it loads the AI brain again

    def quit(self):
        self.hide()
        threading.Thread(target=self._clock.quit, daemon=True).start()  # if something runs, the window asks first

    def hide(self):
        on_ui(self._menu.native, self._hide)

    def fit(self, height):
        self._height = max(60, min(600, int(height)))
        hwnd = self._hwnd()
        user32 = ctypes.windll.user32
        if user32.IsWindowVisible(hwnd):  # already open (the page was still loading): keep its bottom edge where it is
            box = ctypes.wintypes.RECT()
            user32.GetWindowRect(hwnd, ctypes.byref(box))
            h = int(self._height * user32.GetDpiForWindow(hwnd) / 96)
            user32.SetWindowPos(hwnd, None, box.left, box.bottom - h, box.right - box.left, h, 0x0014)  # NOACTIVATE, NOZORDER

    # ---- the icon and the window (on the windows' thread)
    def _hwnd(self):
        # Handles go to Windows as pointers: as a plain number, "-1" (on top of everything) arrives garbled
        # and Windows quietly refuses to show the window.
        return ctypes.c_void_p(int(self._menu.native.Handle.ToInt64()))

    def _hide(self):
        hwnd = self._hwnd()
        if ctypes.windll.user32.IsWindowVisible(hwnd):
            ctypes.windll.user32.ShowWindow(hwnd, 0)  # SW_HIDE
            self._hidden_at = time.time()
            threading.Thread(target=lambda: self._menu.run_js("trayReset()"), daemon=True).start()  # opens fresh next time

    @staticmethod
    def _keys_down():
        """Whether a mouse button or Esc is held right now, anywhere on the screen."""
        held = ctypes.windll.user32.GetAsyncKeyState
        return {"mouse": any(held(k) & 0x8000 for k in (1, 2, 4)), "esc": bool(held(0x1B) & 0x8000)}

    def _watch(self, *_):
        """While the menu is open (every 40 ms): a click anywhere outside it, or Esc, closes it. The menu never takes
        the focus (like Windows' own tray menus), so the ^ pop-up of hidden icons stays open under it; that is
        also why it cannot simply close when it loses the focus."""
        hwnd = self._hwnd()
        if not ctypes.windll.user32.IsWindowVisible(hwnd):
            self._timer.Stop()
            return
        down = self._keys_down()
        if down["esc"] or down["mouse"] and not self._mouse_inside(hwnd):
            self._hide()

    @staticmethod
    def _mouse_inside(hwnd):
        mouse, box = ctypes.wintypes.POINT(), ctypes.wintypes.RECT()
        ctypes.windll.user32.GetCursorPos(ctypes.byref(mouse))
        ctypes.windll.user32.GetWindowRect(hwnd, ctypes.byref(box))
        return box.left <= mouse.x < box.right and box.top <= mouse.y < box.bottom

    def _prime(self):
        """Once, when the page has loaded: Windows Forms and the page inside are shown the window (invisibly, and
        handed back the focus), then Windows alone hides it. From then on only Windows shows and hides it, which it
        can do without taking the focus; the page still counts as shown, so it draws (else it would stay blank)."""
        if self._primed:
            return
        self._primed = True
        user32 = ctypes.windll.user32
        hwnd = self._hwnd()
        before = user32.GetForegroundWindow()
        form = self._menu.native
        form.Opacity = 0
        form.Show()
        user32.ShowWindow(hwnd, 0)  # SW_HIDE
        form.Opacity = 1
        self._style(hwnd)  # after the Opacity changes, which reset the window's style
        if before:
            user32.SetForegroundWindow(ctypes.c_void_p(before))

    @staticmethod
    def _style(hwnd):
        user32 = ctypes.windll.user32
        style = user32.GetWindowLongW(hwnd, -20)  # GWL_EXSTYLE: a tool window (no taskbar button or Alt+Tab) that
        user32.SetWindowLongW(hwnd, -20, (style | 0x80 | 0x8000000) & ~0x40000)  # never takes the focus
        for attribute, value in ((33, 2), (34, 0x00444444)):  # rounded corners; the edge in --color-border-strong
            v = ctypes.c_int(value)
            ctypes.windll.dwmapi.DwmSetWindowAttribute(hwnd, attribute, ctypes.byref(v), ctypes.sizeof(v))

    def toggle(self):
        user32 = ctypes.windll.user32
        hwnd = self._hwnd()
        if user32.IsWindowVisible(hwnd):
            self._hide()
            return
        if time.time() - self._hidden_at < 0.3:
            return  # the click on the icon that just closed it (the menu closes as soon as anything else is clicked)
        from System import EventHandler
        from System.Drawing import Point
        from System.Windows.Forms import Screen, Timer
        if self._timer is None:
            self._timer = Timer()
            self._timer.Interval = 40
            self._timer.Tick += EventHandler(self._watch)
        if not self._primed:
            self._prime()
        self._style(hwnd)

        mouse = ctypes.wintypes.POINT()
        user32.GetCursorPos(ctypes.byref(mouse))
        work = Screen.FromPoint(Point(mouse.x, mouse.y)).WorkingArea
        scale = user32.GetDpiForWindow(hwnd) / 96 or 1
        w, h = int(MENU_WIDTH * scale), int(self._height * scale)
        # Above the icon, its right edge near the mouse; kept on the screen and off the taskbar (wherever that is).
        x = max(work.Left + 8, min(mouse.x - w + int(24 * scale), work.Right - w - 8))
        y = max(work.Top + 8, min(mouse.y - h - int(16 * scale), work.Bottom - h - 8))
        # On top of everything (also the ^ pop-up), shown without taking the focus.
        user32.SetWindowPos(hwnd, ctypes.c_void_p(-1), x, y, w, h, 0x0010 | 0x0040)  # HWND_TOPMOST; NOACTIVATE | SHOWWINDOW
        self._timer.Start()


TRAY = {}  # the icon by the clock, kept here until the window closes


def make_tray(menu):
    """Thiran AI's icon by the clock while the window is open; a click (left or right) opens its menu."""
    from System.Drawing import Icon
    from System.Windows.Forms import NotifyIcon
    tray = NotifyIcon()
    tray.Icon = Icon(ICON)
    tray.Text = (TITLE + " is running")[:63]  # Windows allows 63 letters here
    tray.MouseUp += lambda sender, args: menu.toggle()
    tray.Visible = True
    TRAY["icon"] = tray


def drop_tray():
    """The icon goes at once when Thiran AI closes, not when the mouse next passes over it."""
    tray = TRAY.pop("icon", None)
    if tray is not None:
        tray.Visible = False
        tray.Dispose()


# Snapping (owner's test, 9 Oct: "the window does not snap"; owner's "keep it", 12 Oct). Windows arranges only
# windows that say they have a resizable frame and a maximise button; Thiran's window has no Windows frame (its own
# top bar is the title bar). So it gets those styles back while its frame stays invisible: it snaps to the screen's
# edges and corners, Win+arrow keys arrange it, dragging it to the top of the screen shows Windows 11's snap layouts,
# and it takes part in Snap assist. (Resting on Thiran's own maximise button cannot open the layouts the mouse way:
# Windows asks the window under the mouse there, which is the page's browser engine; tried 12 Oct.)
SNAP_STYLES = 0x00C00000 | 0x00040000 | 0x00020000 | 0x00010000 | 0x00080000  # CAPTION THICKFRAME MIN/MAXIMIZEBOX SYSMENU
WM_NCCALCSIZE, WM_STYLECHANGING, WM_NCACTIVATE, WM_DPICHANGED = 0x0083, 0x007C, 0x0086, 0x02E0
# Another start of Thiran AI that needs this one closed completely (for example an update) posts this message to the
# window, also while it waits by the clock: Thiran closes as with Quit.
WM_THIRAN_QUIT = ctypes.windll.user32.RegisterWindowMessageW("Thiran AI: quit completely") if os.name == "nt" else 0
SNAP = {}  # the window procedure (kept alive as long as the window) and "quit": what the quit message calls


class _StyleChange(ctypes.Structure):
    _fields_ = [("styleOld", ctypes.wintypes.DWORD), ("styleNew", ctypes.wintypes.DWORD)]


class _MonitorInfo(ctypes.Structure):
    _fields_ = [("cbSize", ctypes.wintypes.DWORD), ("rcMonitor", ctypes.wintypes.RECT), ("rcWork", ctypes.wintypes.RECT),
                ("dwFlags", ctypes.wintypes.DWORD)]


def enable_snapping(form):
    """On the window's thread: the snapping styles, with a window procedure that keeps the frame invisible (the whole
    window stays the page, maximised it keeps to the screen's work area) and keeps the styles when Windows Forms
    changes the window's style."""
    user32, comctl32 = ctypes.windll.user32, ctypes.windll.comctl32
    lresult = ctypes.c_ssize_t
    proc_type = ctypes.WINFUNCTYPE(lresult, ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_ssize_t,
                                   ctypes.c_size_t, ctypes.c_size_t)
    comctl32.DefSubclassProc.restype = lresult
    comctl32.DefSubclassProc.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_ssize_t]
    comctl32.SetWindowSubclass.argtypes = [ctypes.c_void_p, proc_type, ctypes.c_size_t, ctypes.c_size_t]
    user32.GetWindowLongPtrW.restype = ctypes.c_ssize_t
    user32.GetWindowLongPtrW.argtypes = [ctypes.c_void_p, ctypes.c_int]
    user32.SetWindowLongPtrW.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_ssize_t]
    user32.MonitorFromWindow.restype = ctypes.c_void_p
    user32.MonitorFromWindow.argtypes = [ctypes.c_void_p, ctypes.wintypes.DWORD]
    user32.GetMonitorInfoW.argtypes = [ctypes.c_void_p, ctypes.c_void_p]

    def proc(hwnd, msg, wparam, lparam, _id, _data):
        try:
            if msg == WM_NCCALCSIZE and wparam:
                if user32.IsZoomed(ctypes.c_void_p(hwnd)):
                    # Maximised, Windows puts the (invisible) frame past the screen's edges: the page keeps to the
                    # screen's work area instead, so the top bar and the close button are not cut off.
                    info = _MonitorInfo()
                    info.cbSize = ctypes.sizeof(_MonitorInfo)
                    if user32.GetMonitorInfoW(user32.MonitorFromWindow(ctypes.c_void_p(hwnd), 2), ctypes.byref(info)):
                        ctypes.cast(lparam, ctypes.POINTER(ctypes.wintypes.RECT))[0] = info.rcWork
                return 0  # no frame, no title bar: the page fills the window
            if msg == WM_NCACTIVATE:  # nor a frame drawn when another window takes the focus
                return comctl32.DefSubclassProc(hwnd, msg, wparam, -1)
            if msg == WM_STYLECHANGING and wparam & 0xFFFFFFFF == 0xFFFFFFF0:  # GWL_STYLE
                ctypes.cast(lparam, ctypes.POINTER(_StyleChange)).contents.styleNew |= SNAP_STYLES
            if msg == WM_DPICHANGED:
                # Another Windows scale, or a screen with another scale: Windows suggests the same size at the new
                # scale. The window takes it, kept to the screen (fit_scale); maximised, it takes Windows' rectangle.
                r = ctypes.cast(lparam, ctypes.POINTER(ctypes.wintypes.RECT))[0]
                scale = (wparam & 0xFFFF) / 96  # the new DPI
                if user32.IsZoomed(ctypes.c_void_p(hwnd)):
                    user32.SetWindowPos(ctypes.c_void_p(hwnd), None, r.left, r.top, r.right - r.left, r.bottom - r.top,
                                        0x0004 | 0x0010)  # NOZORDER | NOACTIVATE
                    fit_scale(form, scale)
                else:
                    fit_scale(form, scale, (r.left, r.top, r.right - r.left, r.bottom - r.top))
                fit_maximized(form)
                return 0
            if WM_THIRAN_QUIT and msg == WM_THIRAN_QUIT and SNAP.get("quit"):
                threading.Thread(target=SNAP["quit"], daemon=True).start()
                return 0
        except Exception:  # noqa: BLE001 - Windows' own handling below
            pass
        return comctl32.DefSubclassProc(hwnd, msg, wparam, lparam)

    SNAP["proc"] = proc_type(proc)
    hwnd = ctypes.c_void_p(int(form.Handle.ToInt64()))
    comctl32.SetWindowSubclass(hwnd, SNAP["proc"], 1, 0)
    user32.SetWindowLongPtrW(hwnd, -16, user32.GetWindowLongPtrW(hwnd, -16) | SNAP_STYLES)
    user32.SetWindowPos(hwnd, None, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020)  # FRAMECHANGED, nothing else


def fit_maximized(form):
    """Maximised, a window without a title bar would also cover the taskbar: keep it to the screen's work area."""
    from System.Drawing import Point, Rectangle
    from System.Windows.Forms import Screen
    screen = Screen.FromHandle(form.Handle)
    work, whole = screen.WorkingArea, screen.Bounds
    form.MaximizedBounds = Rectangle(Point(work.X - whole.X, work.Y - whole.Y), work.Size)


def fit_scale(form, scale, bounds=None):
    """On the window's thread: its smallest size and its own size at a Windows scale, kept to the screen's work area. At
    200% a 1920 x 1080 screen leaves 960 x 540: less than the usual 1280 x 840, and less than the smallest 900 x 620.
    bounds: where Windows suggests the window at a new scale (x, y, width, height, in the screen's own pixels).
    Maximised, only the smallest size changes."""
    from System.Drawing import Rectangle, Size
    from System.Windows.Forms import FormWindowState, Screen
    x, y, w, h = bounds or (form.Left, form.Top, form.Width, form.Height)
    work = Screen.FromRectangle(Rectangle(x, y, w, h)).WorkingArea
    form.MinimumSize = Size(min(int(MIN_SIZE[0] * scale), work.Width), min(int(MIN_SIZE[1] * scale), work.Height))
    if form.WindowState != FormWindowState.Normal:
        return
    w, h = min(w, work.Width), min(h, work.Height)
    form.Bounds = Rectangle(max(work.Left, min(x, work.Right - w)), max(work.Top, min(y, work.Bottom - h)), w, h)


def main():
    try:
        import webview  # pywebview
    except ImportError:
        message("The Thiran AI window needs one small add-on, pywebview.\n\nOpen a command prompt in the Thiran AI folder and "
                "run:\n    python -m pip install pywebview\n\nOr start Thiran AI in your browser with start.bat.")
        sys.exit(1)

    # Its own taskbar button with the Thiran AI icon, not Python's.
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("ThiranAI.Desktop")
    if answering():
        try:  # Thiran AI waits by the clock: its own window opens, not a second one
            if api("/api/window", {"show": True}).get("waiting"):
                return
        except (OSError, urllib.error.URLError, ValueError):
            pass  # an older Thiran AI, or started from start.bat: a window of its own, as before
    proc = start_server()
    clock = ByTheClock()
    buttons = WindowButtons(clock)
    window = webview.create_window(TITLE, URL, width=1280, height=840, min_size=MIN_SIZE, background_color="#121212",
                                   frameless=True, easy_drag=False, js_api=buttons,
                                   text_select=True)  # the window library blocks selecting text by default; owner wants to copy lines (Nov 2026)
    buttons._window = clock.window = window
    SNAP["quit"] = clock.quit
    menu = TrayMenu(proc is not None)
    menu._main, menu._clock = window, clock
    menu._menu = webview.create_window(TITLE + " menu", URL + "/tray.html", width=MENU_WIDTH, height=150, frameless=True,
                                       easy_drag=False, resizable=False, on_top=True, hidden=True, focus=False,
                                       background_color="#1A1A1A", js_api=menu)

    def shown():
        try:  # the window's own icon (taskbar and Alt+Tab), rounded corners on Windows 11, maximising above the taskbar
            import clr  # pythonnet, which pywebview uses on Windows
            clr.AddReference("System.Drawing")
            clr.AddReference("System.Windows.Forms")
            from System import Action
            from System.Drawing import Icon
            form = window.native

            def setup():
                form.Icon = Icon(ICON)
                fit_maximized(form)
                fit_scale(form, ctypes.windll.user32.GetDpiForWindow(ctypes.c_void_p(int(form.Handle.ToInt64()))) / 96)
                enable_snapping(form)
                corner = ctypes.c_int(2)  # DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWCP_ROUND = 2
                ctypes.windll.dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(int(form.Handle.ToInt64())), 33,
                                                           ctypes.byref(corner), ctypes.sizeof(corner))
            form.Invoke(Action(setup))
        except Exception:  # noqa: BLE001 - looks only; the app works without them
            pass
        try:
            from System import Action
            window.native.Invoke(Action(lambda: make_tray(menu)))
        except Exception as e:  # noqa: BLE001 - the app works without the tray icon
            print("No tray icon:", e)

    def loaded():
        # First start in this window: unlock with the laptop's own code, through the app's normal unlock form.
        code = access_code()
        if code:
            window.evaluate_js("(() => { const lock = document.querySelector('#lock'); if (lock && !lock.hidden) {"
                               f"document.querySelector('#lockInput').value = {json.dumps(code)};"
                               "document.querySelector('#lockForm').requestSubmit(); } })()")

    def to_clock():
        """The window's ✕ (or Alt+F4): by the clock. The first time, the page explains it once and its "Got it" or
        "Quit Thiran AI" decides (WindowButtons.to_tray, .quit); if the page cannot show the message, it goes anyway."""
        if first_close_shown() or window.evaluate_js("typeof firstClose === 'function' && firstClose()") is not True:
            clock.hide()

    def ask_quit(what):
        """Quit while something runs, and the page has not asked yet (Quit in the tray menu): the window comes back and
        asks in Thiran's own window (askQuitBusy in app.js; owner, 2026-10-17: never Windows' grey box). Its "Quit and
        stop it" quits again with agreed=True. Only when the page cannot ask (still loading) does Windows' box ask."""
        clock.show()
        try:
            asked = window.evaluate_js(f"typeof askQuitBusy === 'function' && askQuitBusy({json.dumps(what)})") is True
        except Exception:  # noqa: BLE001 - the page is not ready: the box below asks
            asked = False
        if not asked and message(f"{what} is running. Closing Thiran AI stops it; what was done so far is kept.\n\n"
                                 "Close Thiran AI anyway?", yes_no=True):
            clock.agreed = True
            clock.quit()

    def closing():
        if proc is None:
            return True  # Thiran AI was already running before this window: leave it running
        shutting_down = ctypes.windll.user32.GetSystemMetrics(0x2000)  # SM_SHUTTINGDOWN: Windows is shutting down
        if not clock.quitting and not shutting_down:
            threading.Thread(target=to_clock, daemon=True).start()
            return False
        if shutting_down:
            return True
        try:  # the night shift, Practise now or Test new rules now
            task = api("/api/tasks", {})
        except (OSError, urllib.error.URLError, ValueError):
            task = {}
        if task.get("running"):
            if not clock.agreed:  # this close waits; the window's answer quits again
                clock.quitting = False
                threading.Thread(target=ask_quit, args=(task.get("label") or "A night shift",), daemon=True).start()
                return False
            try:
                api("/api/tasks", {"stop": True})
            except (OSError, urllib.error.URLError, ValueError):
                pass
        return True

    was_minimized = {"now": False}

    def minimized():
        was_minimized["now"] = True

    def back_from_taskbar():
        if was_minimized["now"]:
            was_minimized["now"] = False
            redraw(window)

    def closed():  # the menu's hidden window goes too, or Thiran AI would keep running without a window
        try:
            on_ui(menu._menu.native, drop_tray)
            menu._menu.destroy()
        except Exception:  # noqa: BLE001 - already gone
            pass

    menu._menu.events.loaded += lambda: on_ui(menu._menu.native, menu._prime)
    window.events.shown += shown
    window.events.loaded += loaded
    window.events.closing += closing
    window.events.minimized += minimized
    window.events.restored += back_from_taskbar
    window.events.maximized += back_from_taskbar
    window.events.closed += closed
    webview.start(private_mode=False, storage_path=WINDOW_DATA)
    drop_tray()
    if proc is not None:
        stop_server(proc)


if __name__ == "__main__":
    main()
