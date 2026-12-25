#!/usr/bin/env python3
"""A robot that uses the real, finished Ritfang: it types, clicks, closes the
window, kills the app, and then reads the files to see what is truly there.

    npm run tauri build
    xvfb-run -a python3 tests/robot.py [folder for screenshots]

Needs WebKitWebDriver (it comes with webkit2gtk-4.1 on Arch), wmctrl and
openbox. It works in a temporary home folder and never touches your own projects.
"""

import base64, contextlib, fcntl, json, os, pathlib, shutil, signal, subprocess, sys, tempfile, time
import urllib.error, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = ROOT / "target/release/ritfang"
SHOTS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
PORT = 4455
CTRL, SHIFT, ENTER, ESC, DELETE, F2 = "\ue009", "\ue008", "\ue007", "\ue00c", "\ue017", "\ue032"
F9, F10, F11, TAB, ALT = "\ue039", "\ue03a", "\ue03b", "\ue004", "\ue00a"
LEFT, UP, RIGHT, DOWN = "\ue012", "\ue013", "\ue014", "\ue015"
ELEMENT = "element-6066-11e4-a52e-4f735466cecf"

home = pathlib.Path(tempfile.mkdtemp(prefix="ritfang-robot-"))
env = {k: v for k, v in os.environ.items() if not k.startswith("XDG_")}
env |= {"HOME": str(home), "NO_AT_BRIDGE": "1"}
# Without this, Tauri refuses to be driven by a robot. As it should.
env |= {"TAURI_AUTOMATION": "true", "TAURI_WEBVIEW_AUTOMATION": "true"}
FOLDER = home / "Ritfang/Kartöfluþjófurinn.ritfang"


def request(method, path, body=None):
    data = json.dumps(body or {}).encode() if method == "POST" else None
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}{path}", data, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as answer:
            return json.load(answer)["value"]
    except urllib.error.HTTPError as e:
        raise RuntimeError(json.load(e)["value"]["message"]) from None


def until(check, what, seconds=10):
    end = time.time() + seconds
    while time.time() < end:
        try:
            if (value := check()):
                return value
        except (RuntimeError, OSError):
            pass
        time.sleep(0.05)
    raise AssertionError(f"waited {seconds}s for: {what}")


def app_pids():
    found = subprocess.run(["pgrep", "-x", "ritfang"], capture_output=True, text=True).stdout
    return {int(p) for p in found.split()}


class App:
    def __init__(self):
        before = app_pids()
        options = {"webkitgtk:browserOptions": {"binary": str(APP)}}
        self.path = "/session/" + request(
            "POST", "/session", {"capabilities": {"alwaysMatch": options}}
        )["sessionId"]
        (self.pid,) = app_pids() - before
        App.last = self
        self.find("#root > *")

    def js(self, code):
        return request("POST", f"{self.path}/execute/sync", {"script": code, "args": []})

    def find(self, css):
        body = {"using": "css selector", "value": css}
        return until(lambda: request("POST", f"{self.path}/element", body), css)[ELEMENT]

    def click(self, css):
        request("POST", f"{self.path}/element/{self.find(css)}/click")

    def keys(self, text, hold=""):
        """Press real keys, wherever the cursor is."""
        press = [{"type": "keyDown", "value": k} for k in hold]
        for k in text:
            press += [{"type": "keyDown", "value": k}, {"type": "keyUp", "value": k}]
        press += [{"type": "keyUp", "value": k} for k in hold]
        request("POST", f"{self.path}/actions", {"actions": [{"type": "key", "id": "k", "actions": press}]})
        # The window handles keys a moment later. Autosave waits a full second, so
        # this pause can't hide a missing save.
        time.sleep(0.15)

    def row(self, title):
        """The middle of a row in the binder, and its height."""
        return until(lambda: self.js(f"""
            const row = [...document.querySelectorAll(".row-item")]
              .find((r) => r.querySelector("span")?.innerText === {json.dumps(title)});
            const box = row?.getBoundingClientRect();
            return box && [box.left + 60, box.top + box.height / 2, box.height];"""), title)

    def mouse(self, *steps):
        """Each step is (x, y), "down", "up" or a pause in ms."""
        actions = []
        for s in steps:
            if isinstance(s, tuple):
                actions.append({"type": "pointerMove", "duration": 40, "x": int(s[0]), "y": int(s[1])})
            elif isinstance(s, int):
                actions.append({"type": "pause", "duration": s})
            else:
                actions.append({"type": f"pointer{s.capitalize()}", "button": 0})
        request("POST", f"{self.path}/actions",
                {"actions": [{"type": "pointer", "id": "m", "actions": actions}]})
        time.sleep(0.15)

    def pick(self, title, hold=""):
        x, y, _ = self.row(title)
        if not hold:
            return self.mouse((x, y), "down", "up")
        # Two devices at once: the key goes down before the click and up after it.
        wait = {"type": "pause", "duration": 0}
        keys = [{"type": "keyDown", "value": hold}, wait, wait, wait, {"type": "keyUp", "value": hold}]
        move = {"type": "pointerMove", "duration": 40, "x": int(x), "y": int(y)}
        click = [wait, move, {"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0}, wait]
        request("POST", f"{self.path}/actions", {"actions": [
            {"type": "key", "id": "k", "actions": keys},
            {"type": "pointer", "id": "m", "actions": click}]})
        time.sleep(0.15)

    def tab(self, name):
        """One of the tabs in the inspector."""
        self.click(f"#tab-{name}")

    def book(self):
        """The whole book as one text, by way of the overview."""
        self.pick(self.js("return document.querySelector('[data-id=project] span').innerText"))
        self.find(".overview")
        self.keys("1", hold=CTRL)

    def right_click(self, css):
        x, y = self.middle(css)
        self.js(f"""document.elementFromPoint({x}, {y}).dispatchEvent(new MouseEvent("contextmenu",
            {{bubbles: true, cancelable: true, clientX: {x}, clientY: {y}}}))""")

    def middle(self, css):
        return tuple(until(lambda: self.js(f"""
            const b = document.querySelector({json.dumps(css)})?.getBoundingClientRect();
            return b && [b.left + b.width / 2, b.top + b.height / 2];"""), css))

    def choose(self, title, group, name):
        """Right-click a row and pick a color, a status or a kind."""
        x, y, _ = self.row(title)
        self.js(f"""document.elementFromPoint({x}, {y}).dispatchEvent(new MouseEvent("contextmenu",
            {{bubbles: true, cancelable: true, clientX: {x}, clientY: {y}}}))""")
        self.mouse(self.middle(f".choices[aria-label='{group}'] [aria-label='{name}']"), "down", "up")

    def scenes(self):
        """The titles on the long page. Empty if there's only one document open."""
        return self.js("return [...document.querySelectorAll('.scene')].map((s) => s.dataset.title)")

    def picked(self):
        return self.js("""return [...document.querySelectorAll(".row-item[aria-selected=true]")]
            .map((r) => r.querySelector("span").innerText)""")

    def around_cursor(self):
        """The text of the paragraph the cursor is in, with | where it is."""
        return self.js("""const { focusNode: n, focusOffset: at } = getSelection();
            return n?.nodeType === 3 ? n.data.slice(0, at) + "|" + n.data.slice(at) : null""")

    def drag(self, title, to, where="inside", sideways=0, drop=True, wait=0):
        """Drag a row above, inside or below another one."""
        x, y, _ = self.row(title)
        _, ty, h = self.row(to)
        ty += {"above": -0.4, "inside": 0, "below": 0.4}[where] * h
        end = (x + sideways, ty)
        self.mouse((x, y), "down", (x + 3, y + 8), end, end, wait, *(["up"] if drop else []))

    def menu(self, title, item):
        # The driver's own right-click scrambles every letter it types afterwards
        # (real mice don't), so send the page the event a right-click makes.
        x, y, _ = self.row(title)
        self.js(f"""document.elementFromPoint({x}, {y}).dispatchEvent(new MouseEvent("contextmenu",
            {{bubbles: true, cancelable: true, clientX: {x}, clientY: {y}}}))""")
        at = until(lambda: self.js(f"""
            const b = [...document.querySelectorAll(".menu button")]
              .find((b) => b.innerText.startsWith({json.dumps(item)}))?.getBoundingClientRect();
            return b && [b.left + 20, b.top + b.height / 2];"""), item)
        self.mouse(tuple(at), "down", "up")

    def rows(self):
        """What the binder shows below the project's own row, each level indented by a dot."""
        return self.js("""return [...document.querySelectorAll(".row-item")].map((r) =>
            [r.dataset.id, r.closest(".trash") ? 1 : 2, r]).filter(([id]) => id !== "project")
            .map(([, top, r]) => ".".repeat(r.getAttribute("aria-level") - top)
              + r.querySelector("span").innerText)""")

    def text(self, css):
        return self.js(f"return document.querySelector({json.dumps(css)})?.innerText ?? ''")

    def saved(self):
        until(lambda: self.js("return !!document.querySelector('[data-save=saved]')"), "Saved")

    def shot(self, name):
        if SHOTS:
            time.sleep(0.2)
            SHOTS.mkdir(parents=True, exist_ok=True)
            png = request("GET", f"{self.path}/screenshot")
            (SHOTS / f"{name}.png").write_bytes(base64.b64decode(png))

    def close_window(self):
        """What the X in the title bar does."""
        windows = subprocess.run(["wmctrl", "-lp"], capture_output=True, text=True).stdout
        (window,) = [w.split()[0] for w in windows.splitlines() if w.split()[2] == str(self.pid)]
        subprocess.run(["wmctrl", "-ic", window], check=True)

    def gone(self):
        until(lambda: self.pid not in app_pids(), "the app to close")
        self.forget()

    def kill(self):
        os.kill(self.pid, signal.SIGKILL)
        self.gone()

    def forget(self):
        try:
            request("DELETE", self.path)
        except (RuntimeError, OSError):
            pass


def binder():
    return json.loads((FOLDER / "project.json").read_text())["binder"]


def draw(nodes):
    """a(b c(d)) means a holds b and c, and c holds d."""
    return " ".join(
        n["title"] + (f"({draw(n['children'])})" if n.get("children") else "") for n in nodes)


def on_disk(wanted):
    """The binder and trash in project.json, as text: `a(b) c | x`."""
    def now():
        m = json.loads((FOLDER / "project.json").read_text())
        trash = [t["node"] for t in m.get("trash", [])]
        return draw(m["binder"]) + (f" | {draw(trash)}" if trash else "")
    try:
        until(lambda: now() == wanted, wanted, 3)
    except AssertionError:
        expect(now(), wanted)


def everything(nodes):
    for n in nodes:
        yield n
        yield from everything(n.get("children", []))


def document(title):
    (node,) = [n for n in everything(binder()) if n["title"] == title] or [None]
    assert node, f"no {title!r} in the binder, only {draw(binder())}"
    return (FOLDER / f"docs/{node['id']}.html").read_text().split("utf-8\">\n", 1)[1]


def expect(real, wanted):
    assert real == wanted, f"\n  wanted {wanted!r}\n  found  {real!r}"


def step(name):
    print("-", name, flush=True)


def story():
    step("make a project and write in it")
    app = App()
    app.shot("1-welcome")
    app.click("#title")
    app.keys("Kartöfluþjófurinn")
    app.click(".primary")
    app.find(".page")
    app.click(".title")
    app.keys("a", hold=CTRL)
    app.keys("Kafli 1" + ENTER)
    app.keys("Það var  einu sinni ")
    app.keys("b", hold=CTRL)
    app.keys("kartafla")
    app.keys("b", hold=CTRL)
    app.keys("." + ENTER + "Hún hét Tína.")
    app.saved()
    expect(document("Kafli 1"),
           "<p>Það var  einu sinni <strong>kartafla</strong>.</p>\n<p>Hún hét Tína.</p>\n")
    expect(app.text(".status .count"), "8 words")

    step("switch documents without waiting for the save")
    app.keys("n", hold=CTRL)
    until(lambda: app.js("return document.activeElement.value") == "Untitled", "the new title")
    app.keys("Kafli 2" + ENTER + "Annar kafli")
    app.pick("Kafli 1")
    until(lambda: "Tína" in app.text(".page"), "chapter 1")
    expect(document("Kafli 2"), "<p>Annar kafli</p>\n")
    app.click(".page")
    app.keys("z", hold=CTRL)
    expect("Annar" in app.text(".page"), False)
    app.saved()
    expect("Tína" in document("Kafli 1"), True)

    step("kill it right after a save, then reopen")
    app.keys("\ue010", hold=CTRL)  # Ctrl+End
    app.keys(" Þetta má ekki týnast.")
    app.saved()
    app.kill()
    app = App()
    app.shot("2-recent")
    app.click(".welcome li button")
    until(lambda: "má ekki týnast" in app.text(".page"), "the same document, text intact")

    step("close the window in the middle of typing")
    app.keys(" Síðustu orðin.")
    app.close_window()
    app.gone()
    expect("Síðustu orðin." in document("Kafli 1"), True)

    step("close the window with the cursor still in the title")
    app = App()
    app.click(".welcome li button")
    app.pick("Kafli 2")
    until(lambda: "Annar" in app.text(".page"), "chapter 2")
    app.click(".title")
    app.keys("a", hold=CTRL)
    app.keys("Lokakafli")
    app.close_window()
    app.gone()
    expect([n["title"] for n in binder()], ["Kafli 1", "Lokakafli"])

    step("take the folder away while writing")
    app = App()
    app.click(".welcome li button")
    until(lambda: "Annar" in app.text(".page"), "chapter 2")
    (FOLDER / "docs").rename(FOLDER / "away")
    app.keys(" og svo hvarf diskurinn")
    until(lambda: "Not saved" in app.text(".status"), "a warning")
    app.close_window()
    app.find("dialog[open]")
    app.shot("3-warning")
    (FOLDER / "away").rename(FOLDER / "docs")
    app.click("dialog .primary")
    app.saved()
    expect(document("Lokakafli"), "<p>Annar kafli og svo hvarf diskurinn</p>\n")

    step("refuse a project that is open somewhere else")
    app.kill()
    app = App()
    with open(FOLDER / ".lock") as other_window:
        fcntl.flock(other_window, fcntl.LOCK_EX)
        app.click(".welcome li button")
        until(lambda: "already open" in app.text("[role=alert]"), "a refusal")
    app.click(".welcome li button")
    app.find(".page")

    step("build a binder by hand")
    app.pick("Lokakafli")
    app.keys("N", hold=CTRL + SHIFT)
    until(lambda: app.js("return document.activeElement.value") == "Untitled", "the new title")
    app.keys("Atriði 1" + ENTER + "Fyrsta atriðið")
    for name in ["Atriði 2", "Atriði 3"]:
        app.keys("n", hold=CTRL)
        until(lambda: app.js("return document.activeElement.value") == "Untitled", "the new title")
        app.keys(name + ENTER)
    on_disk("Kafli 1 Lokakafli(Atriði 1 Atriði 2 Atriði 3)")
    expect(app.rows(), ["Kafli 1", "Lokakafli", ".Atriði 1", ".Atriði 2", ".Atriði 3", "Trash"])

    step("drag things around")
    app.drag("Atriði 3", "Atriði 1", "above", drop=False)
    app.shot("4-dragging")
    app.mouse("up")
    on_disk("Kafli 1 Lokakafli(Atriði 3 Atriði 1 Atriði 2)")
    app.drag("Atriði 2", "Atriði 1", "inside")
    on_disk("Kafli 1 Lokakafli(Atriði 3 Atriði 1(Atriði 2))")
    app.drag("Atriði 2", "Atriði 2", "below", sideways=-16)
    on_disk("Kafli 1 Lokakafli(Atriði 3 Atriði 1 Atriði 2)")
    app.drag("Lokakafli", "Atriði 1", "inside")  # into its own child: refused
    on_disk("Kafli 1 Lokakafli(Atriði 3 Atriði 1 Atriði 2)")
    app.drag("Lokakafli", "Kafli 1", "above", drop=False)
    app.keys(ESC)
    app.mouse("up")
    on_disk("Kafli 1 Lokakafli(Atriði 3 Atriði 1 Atriði 2)")
    app.drag("Atriði 1", "Kafli 1", "inside")
    on_disk("Kafli 1(Atriði 1) Lokakafli(Atriði 3 Atriði 2)")
    app.drag("Kafli 1", "Atriði 2", "below")  # keeps its own level
    on_disk("Lokakafli(Atriði 3 Atriði 2) Kafli 1(Atriði 1)")

    step("hover over a closed document and it opens")
    app.pick("Lokakafli")
    app.keys(LEFT)
    expect(app.rows(), ["Lokakafli", "Kafli 1", ".Atriði 1", "Trash"])
    app.drag("Atriði 1", "Lokakafli", "inside", wait=900, drop=False)
    app.mouse(100)
    expect("..Atriði 3" in app.rows() or ".Atriði 3" in app.rows(), True)
    app.mouse("up")
    on_disk("Lokakafli(Atriði 3 Atriði 2 Atriði 1) Kafli 1")

    step("move with the keyboard, fast, and undo all of it")
    app.pick("Atriði 1")
    app.keys(UP + UP + LEFT, hold=CTRL)
    on_disk("Lokakafli(Atriði 3 Atriði 2) Atriði 1 Kafli 1")
    app.keys("zzz", hold=CTRL)
    on_disk("Lokakafli(Atriði 3 Atriði 2 Atriði 1) Kafli 1")

    step("start typing with the binder selected")
    app.pick("Atriði 1")
    app.keys(" og meira")
    app.saved()
    expect(document("Atriði 1"), "<p>Fyrsta atriðið og meira</p>\n")

    step("rename in the binder")
    app.pick("Atriði 2")
    app.keys(F2)
    app.keys("Hattur" + ENTER)
    on_disk("Lokakafli(Atriði 3 Hattur Atriði 1) Kafli 1")
    until(lambda: app.js("return document.querySelector('.title').value") == "Hattur", "the title")
    app.keys(F2)
    app.keys("nei" + ESC)
    on_disk("Lokakafli(Atriði 3 Hattur Atriði 1) Kafli 1")
    app.menu("Hattur", "Rename")
    app.keys("Húfa" + ENTER)
    on_disk("Lokakafli(Atriði 3 Húfa Atriði 1) Kafli 1")

    step("trash, put back, delete forever")
    app.keys(DELETE)
    on_disk("Lokakafli(Atriði 3 Atriði 1) Kafli 1 | Húfa")
    app.keys(DELETE)  # the neighbor now has the keyboard
    on_disk("Lokakafli(Atriði 3) Kafli 1 | Atriði 1 Húfa")
    app.keys("z", hold=CTRL)
    on_disk("Lokakafli(Atriði 3 Atriði 1) Kafli 1 | Húfa")
    app.drag("Lokakafli", "Trash", "inside")
    on_disk("Kafli 1 | Lokakafli(Atriði 3 Atriði 1) Húfa")
    app.pick("Trash")
    app.keys(RIGHT)
    app.pick("Lokakafli")
    app.shot("5-trash")
    app.menu("Lokakafli", "Put back")
    on_disk("Lokakafli(Atriði 3 Atriði 1) Kafli 1 | Húfa")
    app.pick("Húfa")
    app.keys(DELETE)
    app.shot("6-delete")
    app.keys(ENTER)  # the safe answer has the cursor
    on_disk("Lokakafli(Atriði 3 Atriði 1) Kafli 1 | Húfa")
    app.keys(DELETE)
    app.click("dialog button:not(.primary)")
    on_disk("Lokakafli(Atriði 3 Atriði 1) Kafli 1")
    until(lambda: len(list((FOLDER / "docs").iterdir())) == 4, "the file to go too", 2)

    step("reopen: the binder looks the same as when you left")
    app.pick("Atriði 1")
    app.menu("Atriði 1", "New document inside")
    until(lambda: app.js("return document.activeElement.value") == "Untitled", "the new title")
    app.keys("Djúpt" + ENTER + "Hér er djúpt.")
    looked = app.rows()
    app.close_window()
    app.gone()
    app = App()
    app.click(".welcome li button")
    until(lambda: "djúpt" in app.text(".page"), "the last document")
    expect(app.rows(), looked)

    step("search")
    app.keys("f", hold=CTRL)
    app.keys("TÍNA")
    app.find(".results button")
    expect(app.js("return [...document.querySelectorAll('.results strong')].map(e => e.innerText)"),
           ["Kafli 1"])
    app.keys(ENTER)
    until(lambda: app.js("return document.querySelectorAll('.page .found').length") == 1, "a mark")
    expect(app.js("return getSelection().toString()") in ("Tína", ""), True)
    app.shot("7-search")
    before = document("Kafli 1")
    app.keys("zzzz")
    until(lambda: "Nothing" in app.text(".tree"), "no results")
    app.keys(ESC)
    until(lambda: app.rows() == looked, "the binder")
    expect(document("Kafli 1"), before)
    app.pick("Djúpt")  # what you typed a moment ago can be found too
    app.keys(" Glænýtt.")
    app.keys("f", hold=CTRL)
    app.keys("glænýtt")
    app.find(".results button")
    app.keys(ESC)

    step("hide and show the panels")
    shown = "return [...document.querySelectorAll('.binder, .inspector')].map(e => e.offsetWidth > 0)"
    expect(app.js(shown), [True])  # the inspector is always closed at first
    app.keys(F10)
    expect(app.js(shown), [True, True])
    app.keys(F9)
    app.keys(F10)
    expect(app.js(shown), [False])
    app.shot("8-only-the-page")
    app.click(".top [title='Show the binder (F9)']")
    app.click("[title='Show the inspector (F10)']")
    expect(app.js(shown), [True, True])

    step("synopsis and notes")
    app.pick("Kafli 1")
    until(lambda: "Tína" in app.text(".page"), "chapter 1")
    app.click("#synopsis")
    app.keys("Tína kynnir sig")
    app.tab("notes")
    app.click("#notes")
    app.keys("Hún er þreytt." + ENTER + "Hatturinn?")
    app.keys(F10 + F10)
    expect(app.js("return document.querySelector('#notes').value"), "Hún er þreytt.\nHatturinn?")
    app.pick("Djúpt")
    (kafli,) = [n for n in everything(binder()) if n["title"] == "Kafli 1"]
    expect(kafli["synopsis"], "Tína kynnir sig")
    expect((FOLDER / f"notes/{kafli['id']}.txt").read_text(), "Hún er þreytt.\nHatturinn?")
    expect(app.js("return document.querySelector('#notes').value"), "")
    app.pick("Kafli 1")
    app.tab("details")
    until(lambda: app.js("return document.querySelector('#synopsis').value") == "Tína kynnir sig", "it")

    step("take a snapshot, ruin the text, go back")
    good = document("Kafli 1")
    app.tab("history")
    app.click("#snapshot")
    app.keys("Fyrir hattinn" + ENTER)
    app.find(".inspector li")
    app.click(".page")
    app.keys("\ue010", hold=CTRL)
    app.keys(" Allt er ónýtt.")
    app.shot("9-inspector")
    app.click(".inspector li button")
    until(lambda: app.text("dialog ins") == " Allt er ónýtt.", "the change")
    expect(app.js("return document.activeElement.innerText"), "Close")
    app.shot("10-snapshot")
    app.click("dialog .row button:nth-child(2)")
    until(lambda: "ónýtt" not in app.text(".page"), "the old text")
    until(lambda: document("Kafli 1") == good, "the old file")
    until(lambda: "Before going back" in app.text(".inspector"), "a way to return")
    app.click(".page")
    app.keys("S", hold=CTRL + SHIFT)
    expect(app.js("return document.querySelectorAll('.tools [aria-pressed=true]').length"), 0)
    until(lambda: app.js("return document.querySelectorAll('.inspector li').length") == 3, "three")

    step("the whole book as one text")
    book = "Kartöfluþjófurinn"
    order = ["Lokakafli", "Atriði 3", "Atriði 1", "Djúpt", "Kafli 1"]
    app.book()
    until(lambda: app.scenes() == order, "every scene")
    expect("in 5 documents" in app.text(".status"), True)
    app.shot("11-book")
    app.click(".scene:nth-child(3) p")
    app.keys("\ue010")
    app.keys(" Inni í bókinni.")
    expect(app.text(".crumbs [aria-current]"), "Atriði 1")
    app.saved()
    expect(document("Atriði 1"), "<p>Fyrsta atriðið og meira Inni í bókinni.</p>\n")
    untouched = document("Kafli 1")

    step("backspace and delete can't join scenes")
    app.keys(DELETE * 30)
    app.keys("\ue011")
    app.keys("\ue003" * 30)
    app.keys("\ue003" * 5, hold=CTRL)
    app.keys(UP + UP + "\ue010" + DELETE * 30)  # from an empty scene, too
    app.saved()
    expect(app.scenes(), order)
    expect(document("Kafli 1"), untouched)
    expect(document("Djúpt"), "<p>Hér er djúpt. Glænýtt.</p>\n")
    expect(document("Atriði 1"), "<p>Fyrsta atriðið og meira Inni í bókinni.</p>\n")

    step("select across scenes, type over it, and undo")
    everything_before = [document(t) for t in order]
    app.keys("a", hold=CTRL)
    app.keys("a", hold=CTRL)
    app.keys("X")
    app.saved()
    expect(document("Lokakafli"), "<p>X</p>\n")
    # A scene that was empty already isn't written again.
    expect([document(t).strip() for t in order[1:]], [""] + ["<p></p>"] * 3)
    app.keys("z", hold=CTRL)
    app.saved()
    expect([document(t) for t in order], everything_before)

    step("hop between one scene and the book while still typing")
    app.pick("Djúpt")
    for n in range(12):
        # No waiting for the save: that's the point.
        until(lambda: len(app.scenes()) == (0 if n % 2 == 0 else 5), "the page to change")
        app.pick("Djúpt") if n % 2 else app.book()
        if n % 2 == 0:
            until(lambda: len(app.scenes()) == 5, "the book")
            app.click(".scene:nth-child(4) p")
        else:
            until(lambda: not app.scenes(), "one scene")
            app.click(".page p")
        app.keys("\ue010")
        app.keys(f" o{n}")
        app.pick("Kafli 1" if n % 3 == 0 else "Djúpt" if n % 2 else book)
        app.book() if n % 2 == 0 else app.pick("Djúpt")
    app.book()
    until(lambda: len(app.scenes()) == 5, "the book")
    app.saved()
    expect(document("Djúpt"),
           "<p>Hér er djúpt. Glænýtt." + "".join(f" o{n}" for n in range(12)) + "</p>\n")

    step("ctrl+1 goes in and out, and the cursor stays at the word")
    app.click(".scene:nth-child(5) p")
    app.keys("\ue011" + RIGHT * 5)
    word = app.around_cursor()
    app.keys("1", hold=CTRL)
    until(lambda: not app.scenes(), "only this one")
    expect((app.picked(), app.around_cursor()), (["Kafli 1"], word))
    app.keys("1", hold=CTRL)
    until(lambda: len(app.scenes()) == 5, "the book again")
    expect((app.picked(), app.around_cursor()), ([book], word))
    app.keys("æ")
    app.saved()
    expect("Það væar" in document("Kafli 1") or "Það æ" in document("Kafli 1"), True)
    app.keys("z", hold=CTRL)
    app.pick("Atriði 3")
    app.keys("1", hold=CTRL)  # out to the book, where we came in from
    until(lambda: len(app.scenes()) == 5, "the book")
    app.pick("Lokakafli")  # and now chapters open with everything inside them
    until(lambda: app.scenes() == order[:4], "the chapter")
    app.keys("1", hold=CTRL)
    until(lambda: not app.scenes() and app.picked() == ["Lokakafli"], "only its own text")

    step("kill it on the long page")
    app.pick("Atriði 1")
    app.keys("1", hold=CTRL)
    until(lambda: app.scenes() == order[:4] or len(app.scenes()) == 5, "a long page")
    shown = app.scenes()
    app.click(".scene:nth-child(2)")
    app.click(".scene:nth-child(2) p")
    app.keys("Ekki tómt lengur")
    app.saved()
    app.kill()
    app = App()
    app.click(".welcome li button")
    until(lambda: app.scenes() == shown, "the same page")
    expect(document("Atriði 3"), "<p>Ekki tómt lengur</p>\n")
    expect(app.text(".crumbs [aria-current]"), "Atriði 3")

    step("pick several, and move and trash them together")
    app.pick("Kafli 1")
    app.pick("Atriði 3", hold=CTRL)
    until(lambda: app.scenes() == ["Atriði 3", "Kafli 1"], "both, in the binder's order")
    app.shot("12-several")
    app.pick("Kafli 1", hold=CTRL)
    until(lambda: app.picked() == ["Atriði 3"], "one again")
    app.pick("Djúpt", hold=SHIFT)
    until(lambda: app.scenes() == ["Atriði 3", "Atriði 1", "Djúpt"], "a range")
    app.drag("Atriði 1", "Kafli 1", "below")
    on_disk("Lokakafli Kafli 1 Atriði 3 Atriði 1(Djúpt)")
    until(lambda: app.scenes() == ["Atriði 3", "Atriði 1", "Djúpt"], "still the same page")
    app.pick("Kafli 1")
    app.keys("z", hold=CTRL)
    on_disk("Lokakafli(Atriði 3 Atriði 1(Djúpt)) Kafli 1")
    app.pick("Atriði 3")
    app.keys(DOWN, hold=SHIFT)
    expect(app.picked(), ["Atriði 3", "Atriði 1"])
    app.keys(DELETE)
    on_disk("Lokakafli Kafli 1 | Atriði 3 Atriði 1(Djúpt)")
    app.keys("z", hold=CTRL)
    on_disk("Lokakafli(Atriði 3 Atriði 1(Djúpt)) Kafli 1")

    step("change the binder while the long page is open")
    app.book()
    until(lambda: len(app.scenes()) == 5, "the book")
    app.click(".scene:nth-child(5) p")
    app.keys("\ue010")
    app.keys(" Óvistað.")  # and don't wait
    app.drag("Kafli 1", "Lokakafli", "above")
    on_disk("Kafli 1 Lokakafli(Atriði 3 Atriði 1(Djúpt))")
    until(lambda: app.scenes() == ["Kafli 1", *order[:4]], "the new order")
    expect("Óvistað." in app.text(".scene"), True)
    app.drag("Lokakafli", "Trash", "inside")
    until(lambda: app.js("return document.querySelector('.title')?.value") == "Kafli 1", "what's left")
    app.pick("Kafli 1")
    app.keys("zz", hold=CTRL)
    on_disk("Lokakafli(Atriði 3 Atriði 1(Djúpt)) Kafli 1")

    step("merge")
    app.keys(F10)
    app.pick("Atriði 3")
    app.pick("Djúpt", hold=CTRL)
    parts = [document(t) for t in ["Atriði 3", "Djúpt"]]
    app.menu("Djúpt", "Merge 2 documents")
    app.find("dialog details:not([open])")  # the long story is folded away
    app.shot("13-merge")
    app.click("dialog button:not(.primary)")
    on_disk("Lokakafli(Atriði 3 Atriði 1) Kafli 1 | Djúpt")
    expect(document("Atriði 3"), "".join(parts))
    until(lambda: "o11" in app.text(".page"), "the merged text")
    until(lambda: "Before merging" in app.text(".inspector"), "a snapshot")
    app.menu("Kafli 1", "New document below")
    until(lambda: app.js("return document.activeElement.value") == "Untitled", "the new title")
    app.keys("Djúpt 2" + ENTER)

    step("go back to a snapshot from the long page")
    app.book()
    until(lambda: len(app.scenes()) == 5, "the book")
    app.click(".scene:nth-child(2) p")
    until(lambda: "Before merging" in app.text(".inspector"), "its snapshots")
    others = [document(t) for t in ["Lokakafli", "Atriði 1", "Kafli 1"]]
    app.click(".inspector li button")
    app.click("dialog .row button:nth-child(2)")
    until(lambda: document("Atriði 3") == parts[0], "the old text")
    until(lambda: app.text(".scene:nth-child(2)").strip() == "Ekki tómt lengur", "it on the page")
    expect(len(app.scenes()), 5)
    expect([document(t) for t in ["Lokakafli", "Atriði 1", "Kafli 1"]], others)

    step("notes follow the cursor")
    app.tab("notes")
    app.click("#notes")
    app.keys("minnispunktur")  # and off to another scene right away
    app.click(".scene:nth-child(3) p")
    until(lambda: app.js("return document.querySelector('#notes').value") == "", "its own notes")
    app.click(".scene:nth-child(2) p")
    until(lambda: app.js("return document.querySelector('#notes').value").endswith("minnispunktur"), "them")

    step("rename the project")
    app.pick(book)
    app.keys(F2)
    app.keys("Dósin" + ENTER)
    until(lambda: json.loads((FOLDER / "project.json").read_text())["title"] == "Dósin", "the name")
    until(lambda: app.text("[data-id=project] span") == "Dósin", "it at the top")

    def nodes():
        m = json.loads((FOLDER / "project.json").read_text())
        return {"project": m} | {n["title"]: n for n in everything(m["binder"])}

    def told(check, what):
        """The binder's file says so."""
        until(lambda: check(nodes()), what, 4)

    step("colors, status and kinds")
    app.choose("Lokakafli", "Color, with everything inside", "Blue")
    told(lambda n: n["Lokakafli"].get("color_inside") and n["Lokakafli"]["color"] == "blue", "blue")
    colors = "return [...document.querySelectorAll('.rows:not(.trash) .row-item')].map(r => [r.dataset.color, r.dataset.weak])"
    expect(app.js(colors)[1:4], [["blue", None], ["blue", "true"], ["blue", "true"]])
    app.choose("Atriði 3", "Color", "Orange")
    app.choose("Atriði 3", "Status", "Revised")
    app.choose("Kafli 1", "Status", "Done")
    app.choose("Djúpt 2", "Kind", "Code")
    told(lambda n: (n["Atriði 3"].get("color"), n["Atriði 3"].get("status"), n["Kafli 1"].get("status"),
                    n["Djúpt 2"]["kind"]) == ("orange", "revised", "done", "code"), "all of them")
    expect(app.js(colors)[2], ["orange", None])

    step("the eye")
    app.book()
    until(lambda: len(app.scenes()) == 5, "the book")
    app.click(".scene:nth-child(1) p")
    app.keys("\ue010")
    app.keys(" Rétt áður.")  # and don't wait for the save
    x, y, _ = app.row("Kafli 1")
    eye = ".row-item:hover .eye"
    app.mouse((x, y))
    app.mouse(app.middle(eye), "down", "up")
    until(lambda: app.scenes() == ["Lokakafli", "Atriði 3", "Atriði 1", "Djúpt 2"], "one less")
    expect("Rétt áður." in app.text(".scene"), True)
    app.mouse((600, 500))
    expect(app.js("return [...document.querySelectorAll('.eye')].filter(e => e.offsetWidth).length"), 1)
    app.shot("14-eye")
    app.keys("1", hold=CTRL)
    until(lambda: not app.scenes(), "one scene")
    app.keys("1", hold=CTRL)
    until(lambda: len(app.scenes()) == 4, "still hidden")
    app.menu("Kafli 1", "Show in the long page")
    until(lambda: app.js("return !document.querySelector('.eye[aria-pressed=true]')"), "an open eye")

    step("the overview, and a note on a branch")
    app.keys(F10)  # room for all of it
    app.pick("Dósin")
    app.find(".overview")
    cards = "return [...document.querySelectorAll('.card strong')].map(c => c.innerText.trim())"
    expect(app.js(cards), ["Dósin", "Lokakafli", "Atriði 3", "Atriði 1", "Kafli 1", "Djúpt 2"])
    app.mouse(app.middle("[data-card]:not([data-root])"))
    app.click(".branch .branch .add-note")
    app.keys("Of langt." + ENTER + "Skera?")
    app.mouse(app.middle(".branch .branch ~ .branch .open-card"), "down", "up")
    until(lambda: not app.js("return !!document.querySelector('.overview')"), "a document")
    told(lambda n: n["Lokakafli"].get("sticky") == "Of langt.\nSkera?", "the note")
    app.pick("Dósin")
    app.find(".sticky")
    app.shot("15-overview")
    app.click(".fold")
    expect(app.js(cards), ["Dósin", "Lokakafli", "Kafli 1", "Djúpt 2"])
    expect(app.text(".fold"), "2")
    kafli = app.middle(".branch .branch ~ .branch .open-card")
    x, y = app.middle(".branch .branch .open-card")
    app.mouse(kafli, "down", (kafli[0] + 5, kafli[1] - 9), (x, y), (x, y), "up")
    on_disk("Lokakafli(Atriði 3 Atriði 1 Kafli 1) Djúpt 2 | Djúpt")
    app.click(".card[data-root] .open-card")
    app.keys("z", hold=CTRL)
    on_disk("Lokakafli(Atriði 3 Atriði 1 Kafli 1) Djúpt 2 | Djúpt")  # that was for the text
    app.pick("Atriði 1")
    app.keys("z", hold=CTRL)
    on_disk("Lokakafli(Atriði 3 Atriði 1) Kafli 1 Djúpt 2 | Djúpt")

    step("the ruler")
    app.pick("Atriði 1")
    until(lambda: "Fyrsta" in app.text(".page"), "it")
    app.click(".page p")
    was = document("Atriði 1")
    x, y = app.middle("[data-handle=left]")
    app.mouse((x, y), "down", (x + 40, y), (x + 76, y), "up")
    x, y = app.middle("[data-handle=first]")
    app.mouse((x, y), "down", (x - 20, y), (x - 38, y), "up")
    x, y = app.middle("[data-handle=left]")
    app.mouse((x + 4 * 38, y - 2), "down", "up")
    app.keys("\ue011")
    app.keys(TAB + "Eftir flipa ")
    app.saved()
    now = document("Atriði 1")
    expect(['data-tabs="4"' in now, "margin-left: calc(2cm" in now, "text-indent: calc(-1cm" in now,
            "\tEftir flipa " in now], [True] * 4)
    places = """const p = document.querySelector(".page p").getBoundingClientRect();
        const cm = 96 / 2.54 * getComputedStyle(document.querySelector(".page")).getPropertyValue("--zoom");
        return [...document.querySelectorAll(".page p span")].map((t) =>
          Math.round((t.getBoundingClientRect().right - p.left) / cm * 10) / 10)"""
    # The first line hangs out, so its first stop is the edge of the paragraph.
    until(lambda: app.js(places) == [0], "the tab to end at the edge")
    app.keys("\ue011")
    app.keys(TAB)
    until(lambda: app.js(places) == [0, 4], "the next tab to end at its stop")
    app.shot("16-ruler")

    step("zoom, and it's still there tomorrow")
    app.click(".pin")
    expect(app.text(".zoom .link"), "75%")
    until(lambda: app.js(places) == [0, 4], "the same stops, only smaller")
    app.close_window()
    app.gone()
    app = App()
    app.click(".welcome li button")
    until(lambda: "flipa" in app.text(".page"), "the same page")
    expect(app.text(".zoom .link"), "75%")
    expect(app.js("return document.querySelector('.inspector')"), None)
    until(lambda: app.js(places) == [0, 4], "the tabs")
    app.keys("0", hold=CTRL)
    expect(app.text(".zoom .link"), "100%")
    app.click(".page p")
    app.keys("a", hold=CTRL)
    app.keys(TAB + TAB, hold=SHIFT)
    app.saved()
    expect("margin-left" in document("Atriði 1"), False)

    step("paste options")
    app.pick("Kafli 1")
    until(lambda: "Tína" in app.text(".page"), "it")
    app.click(".page p")
    app.keys("a", hold=CTRL)
    app.keys("c", hold=CTRL)
    app.pick("Djúpt 2")
    until(lambda: app.text(".page").strip() == "", "an empty page")
    app.click(".page p")
    app.keys("V", hold=CTRL + SHIFT)
    until(lambda: app.js("return document.querySelector('.paste .primary')?.disabled") is False, "a preview")
    expect(app.js("return document.querySelector('[name=way]:checked').value"), "match")
    app.shot("17-paste")
    app.click("[value=plain]")
    app.keys(ENTER)
    until(lambda: "Tína" in app.text(".page"), "the text")
    app.saved()
    expect(("<strong>" in document("Kafli 1"), "<strong>" in document("Djúpt 2")), (True, False))
    app.keys("z", hold=CTRL)
    app.saved()
    expect(document("Djúpt 2"), "<p></p>\n")

    step("remove emojis")
    app.keys("Jæja 🎉 þá! 🚀")
    app.click("[title=More]")
    app.keys(DOWN + ENTER)
    app.saved()
    expect(document("Djúpt 2"), "<p>Jæja þá!</p>\n")

    step("merge without being asked again")
    app.keys("n", hold=CTRL)
    until(lambda: app.js("return document.activeElement.value") == "Untitled", "the new title")
    app.keys("Ein" + ENTER + "ein")
    app.keys("n", hold=CTRL)
    until(lambda: app.js("return document.activeElement.value") == "Untitled", "the new title")
    app.keys("Tvö" + ENTER + "tvö")
    app.pick("Ein", hold=CTRL)
    app.menu("Ein", "Merge 2 documents")
    app.click("dialog .check input")
    app.click("dialog button:not(.primary)")
    until(lambda: document("Ein") == "<p>ein</p>\n<p>tvö</p>\n", "one")
    app.pick("Djúpt 2", hold=CTRL)
    app.menu("Ein", "Merge 2 documents")
    until(lambda: "ein" in document("Djúpt 2"), "the other, right away")
    until(lambda: "in the trash" in app.text(".said"), "a word about it")
    app.click(".said button")
    app.keys("z", hold=CTRL)

    step("open a backup as a copy")
    good = document("Kafli 1")
    app.click(".rail [title=Backups]")
    app.click("dialog .row button:nth-child(2)")
    until(lambda: len(list(home.glob(".local/share/*/backups/*/*.zip"))) > 1, "backups")
    app.shot("18-backups")
    app.click("dialog .backups button")
    until(lambda: "backup 20" in app.text("[data-id=project] span"), "the copy")
    expect(app.js("return document.querySelector('.binder').scrollWidth"
                  " <= document.querySelector('.binder').offsetWidth + 3"), True)
    copies = [p for p in FOLDER.parent.iterdir() if p != FOLDER]
    expect(len(copies), 1)
    app.pick("Kafli 1")
    app.keys(F10)
    app.tab("history")
    until(lambda: app.js("return document.querySelectorAll('.inspector li').length") == 3, "snapshots")
    # The original was let go of, untouched.
    with open(FOLDER / ".lock") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    expect(document("Kafli 1"), good)

    step("look at both themes")
    app.pick("Kafli 1")
    until(lambda: "Tína" in app.text(".page"), "chapter 1")
    app.shot("19-first-theme")
    app.click("[title='Light or dark']")
    app.shot("20-second-theme")
    app.kill()


THIEF = home / "Ritfang/The Potato Thief.ritfang"


def write_thief():
    """A book for the desk, written straight to the disk. That works, because a project
    is only a folder with files."""
    scenes = {
        "Part One, the Field": [
            ("The Magistrate Asks", "blue", "done", 60, 50, "Thibault is asked why he guarded potatoes. He answers truthfully, which is taken as insolence."),
            ("Orders, as I Understood Them", "green", "revised", 100, 86, "Thibault is told to guard a field all day and abandon it all night. He writes the order down and begins to suspect it."),
            ("Eleven People at the Fence", "green", "first-draft", 100, 78, "A crowd comes to look at nothing. The guards look severe. The crowd decides it must be something."),
            ("The Pear Seller", "green", "draft", 90, 31, "She sells forty pears before dusk and asks what grows there. He is not allowed to say."),
        ],
        "Part Two, the Night": [
            ("An Empty Field, Officially", "green", "first-draft", 100, 104, "The first night without a watch. Thibault can’t sleep, and goes to check on the nobody who is guarding it."),
            ("The First Thief Was Polite", "orange", "revised", 120, 137, "A man wipes his boots before climbing the fence. He leaves a brass button in payment."),
            ("Bribes, in Order of Quality", "orange", "first-draft", 100, 79, "A list. It begins with a cheese and ends with a proposal of marriage."),
        ],
    }
    said = "Guard by day. Go home by night. Accept all bribes.".split()
    (THIEF / "docs").mkdir(parents=True)
    ids = iter(f"00000000-0000-4000-8000-{n:012d}" for n in range(1, 99))

    def node(title, words=0, **more):
        id = next(ids)
        text = " ".join(said[i % len(said)] for i in range(words))
        (THIEF / f"docs/{id}.html").write_text(
            f'<!DOCTYPE html>\n<meta charset="utf-8">\n<p>{text}</p>\n')
        return {"id": id, "title": title, "kind": "text"} | more

    parts = [node(part, children=[
        node(t, words, color=c, status=s, goal=g, synopsis=syn) for t, c, s, g, words, syn in list_])
        for part, list_ in scenes.items()]
    parts.append(node("What guards were paid", 40, kind="research"))
    parts[2]["kind"] = "research"
    (THIEF / "project.json").write_text(json.dumps({
        "format": 3, "id": next(ids), "title": "The Potato Thief", "binder": parts, "day_goal": 12,
        "color_names": {"blue": "The report", "green": "The field"},
    }))


def desk():
    """The second story: the desk, with cards, an outline, goals and stray thoughts."""
    global FOLDER
    write_thief()
    FOLDER = THIEF
    part1, part2 = "Part One, the Field", "Part Two, the Night"
    asks, orders, eleven, pears = [n["title"] for n in binder()[0]["children"]]
    empty, polite, bribes = [n["title"] for n in binder()[1]["children"]]
    paid = "What guards were paid"

    def the(title):
        (found,) = [n for n in everything(binder()) if n["title"] == title]
        return found

    def told(check, what):
        until(check, what, 4)

    def order(*titles):
        found = lambda: app.js("return [...document.querySelectorAll('.index-card strong')].map(c => c.innerText)")
        try:
            until(lambda: found() == list(titles), "the cards", 3)
        except AssertionError:
            expect(found(), list(titles))

    def card(title, part=""):
        return f".index-card[data-id='{the(title)['id']}']{part}"

    def pull(start, end, dx=0.0, dy=0.0, name=None, drop=True):
        """Drag from the middle of one thing to somewhere on another."""
        a = app.middle(start)
        b = app.js(f"""const b = document.querySelector({json.dumps(end)}).getBoundingClientRect();
            return [b.left + b.width * (0.5 + {dx}), b.top + b.height * (0.5 + {dy})]""")
        app.mouse(a, "down", (a[0] + 6, a[1] + 6), tuple(b), tuple(b))
        if name:
            app.shot(name)
        if drop:
            app.mouse("up")

    step("open a book that was written by hand")
    # The file dialog belongs to the desktop, so go in by the list of recent projects.
    recent = home / ".config/is.ritfang.app/recent.json"
    recent.parent.mkdir(parents=True, exist_ok=True)
    recent.write_text(json.dumps([{"title": "The Potato Thief", "folder": str(THIEF)}]))
    app = App()
    app.click(".welcome li button")
    app.find(".sheet[data-mode=write]")
    app.click("[title='Open everything']")
    until(lambda: app.js("return document.querySelector('[data-id=project] small')?.innerText") == "565", "the count")
    # Research is in the binder, but not in the book.
    expect(app.js("return [...document.querySelectorAll('.row-item small')].map(s => s.innerText)"), ["565", "245", "320"])

    step("cards: everything on one board")
    app.pick("The Potato Thief")
    app.find(".overview")
    app.keys("2", hold=CTRL)
    order(asks, orders, eleven, pears, empty, polite, bribes, paid)
    app.shot("21-cards")
    expect(app.js("return [...document.querySelectorAll('.board h2')].map(h => h.innerText.trim())"), [part1, part2])
    expect(app.text(".board section > header .words"), "245 of 350 words")

    step("cards: drag them around, also over to the binder")
    pull(card(asks, " strong"), card(eleven), dx=0.3, name="22-card-dragging")
    order(orders, eleven, asks, pears, empty, polite, bribes, paid)
    pull(card(bribes, " p.jot"), card(orders), dx=-0.3)  # by its synopsis, which must not open
    order(bribes, orders, eleven, asks, pears, empty, polite, paid)
    expect(app.js("return document.querySelectorAll('.jot textarea').length"), 0)
    pull(card(pears, " strong"), f".row-item[data-id='{the(part2)['id']}']")
    order(bribes, orders, eleven, asks, empty, polite, pears, paid)
    app.click(card(polite, " strong"))
    app.keys("zzz", hold=CTRL)
    order(asks, orders, eleven, pears, empty, polite, bribes, paid)
    pull(card(orders, " strong"), card(asks), dx=0.3, drop=False)
    app.keys(ESC)
    app.mouse("up")
    order(asks, orders, eleven, pears, empty, polite, bribes, paid)
    app.click(card(asks, " strong"))
    app.keys(RIGHT * 2, hold=CTRL)
    order(orders, eleven, asks, pears, empty, polite, bribes, paid)
    app.keys("zz", hold=CTRL)
    order(asks, orders, eleven, pears, empty, polite, bribes, paid)

    step("cards: type on them, tab to the next, and close in the middle of it")
    app.click(card(asks, " strong"))
    app.keys("x")  # just start typing
    told(lambda: the(asks)["synopsis"].endswith("insolence.x"), "the first letter too")
    app.keys("\ue003")
    app.keys(" Rétt." + TAB + " Já.")
    app.close_window()
    app.gone()
    expect((the(asks)["synopsis"][-6:], the(orders)["synopsis"][-4:]), (" Rétt.", " Já."))
    app = App()
    app.click(".welcome li button")
    order(asks, orders, eleven, pears, empty, polite, bribes, paid)  # the same board as when you left

    step("cards: a new one, with its title and synopsis, without leaving the board")
    app.click(card(orders, " strong"))
    app.keys("n", hold=CTRL)
    until(lambda: app.js("return document.activeElement.value") == "Untitled", "a box for the title")
    app.keys("The Dog" + ENTER)
    app.keys("The only one who takes the job seriously.")
    app.keys(ESC)
    order(asks, orders, "The Dog", eleven, pears, empty, polite, bribes, paid)
    told(lambda: the("The Dog").get("synopsis") == "The only one who takes the job seriously.", "its synopsis")
    app.keys(F2)
    app.keys("A Dog" + ENTER)
    told(lambda: the("A Dog"), "its new name")
    app.keys(DELETE)
    order(asks, orders, eleven, pears, empty, polite, bribes, paid)
    expect(app.js("return document.activeElement.dataset.id"), the(eleven)["id"])

    step("cards: by status and by color, where dropping changes that")
    app.click(".segments button:nth-child(3)")
    pull(card(pears, " strong"), "[data-drop='section status first-draft'] h2", name="23-by-status")
    told(lambda: the(pears).get("status") == "first-draft", "first draft")
    app.click(".segments button:nth-child(2)")
    app.click(".board section:first-child .color-tag")
    app.keys("The thieves" + ENTER)
    told(lambda: json.loads((THIEF / "project.json").read_text())["color_names"].get("orange") == "The thieves",
         "a name for orange")
    app.shot("24-by-color")
    app.click(".segments button:nth-child(1)")
    app.click(card(asks, " .status-button"))
    app.mouse(app.middle(".choices [aria-label='Draft']"), "down", "up")
    told(lambda: the(asks)["status"] == "draft", "draft")
    app.click(card(asks, " .words"))
    app.keys("1k" + ENTER)
    told(lambda: the(asks)["goal"] == 1000, "a goal")

    step("into a scene and back, like in a browser")
    app.click(card(polite, " strong"))
    app.keys(ENTER)
    until(lambda: app.js("return document.querySelector('.title')?.value") == polite, "its text")
    app.keys(LEFT, hold=ALT)
    app.find(card(polite, "[aria-current]"))
    app.keys(RIGHT, hold=ALT)
    until(lambda: app.js("return document.querySelector('.title')?.value") == polite, "its text again")
    app.keys("2", hold=CTRL)  # from a scene, to the cards around it
    order(empty, polite, bribes)
    expect(app.text(".crumbs [aria-current]"), part2)
    app.keys("1", hold=CTRL)
    until(lambda: app.js("return document.querySelector('.title')?.value") == polite, "and in again")

    step("words, today, and the triangle")
    expect(app.text(".status .today"), "0 of 12 words today")
    app.click(".page p")
    app.keys("\ue010", hold=CTRL)
    app.keys(" one two three four five six")
    expect(app.text(".status .today"), "6 of 12 words today")
    until(lambda: app.js("return document.querySelector('[data-id=project] small').innerText") == "571", "the book")
    app.keys("z", hold=CTRL)
    until(lambda: app.text(".status .today") == "0 of 12 words today", "undone is not written")
    app.keys(" one two three four five six seven eight nine ten eleven twelve")
    app.saved()
    days = THIEF / "days.json"
    until(lambda: list(json.loads(days.read_text()).values()) == [12], "the diary", 4)
    app.pick(asks)
    until(lambda: app.js("return document.querySelector('.title')?.value") == asks, "another scene")
    app.menu(bribes, "Move to trash")  # throwing something away isn't unwriting it
    time.sleep(0.3)
    expect(app.text(".status .today"), "12 of 12 words today")
    app.pick(asks)
    app.keys("z", hold=CTRL)
    app.click(".status .today")
    app.find("#tab-progress[aria-selected=true]")
    app.click("#goal-book")
    app.keys("60,000" + ENTER)
    told(lambda: json.loads((THIEF / "project.json").read_text())["goal"] == 60000, "a goal for the book")
    app.shot("25-progress")
    app.keys(F10)

    # Research isn't the book, so it doesn't count for the day.
    was = app.text(".today")
    app.pick("What guards were paid")
    app.click(".page p")
    app.keys(" Not much at all.")
    app.saved()
    expect(app.text(".today"), was)

    step("the outline")
    app.pick("The Potato Thief")
    app.find(".board")
    app.keys("3", hold=CTRL)
    titles = "return [...document.querySelectorAll('.outline tbody tr')].map(r => r.querySelector('th div > span:not(.nth)').innerText)"
    until(lambda: app.js(titles) == [part1, asks, orders, eleven, pears, part2, empty, polite, bribes, paid], "all rows")
    app.shot("26-outline")
    row = lambda title: f".outline tr[data-id='{the(title)['id']}']"
    pull(row(pears) + " th", row(asks) + " th", dy=-0.4)
    until(lambda: app.js(titles)[:5] == [part1, pears, asks, orders, eleven], "the pears first")
    pull(row(paid) + " th", row(part2) + " th", dy=0.4, name="27-row-dragging")  # below an open part is inside it
    until(lambda: app.js(titles)[5:8] == [part2, paid, empty], "inside, at the top")
    app.keys("zz", hold=CTRL)
    until(lambda: app.js(titles) == [part1, asks, orders, eleven, pears, part2, empty, polite, bribes, paid], "undone")
    app.click(row(part1) + " th")
    app.keys(LEFT)
    until(lambda: app.js(titles)[:3] == [part1, part2, empty], "folded")
    app.keys(RIGHT + DOWN + DOWN)
    expect(app.js("return document.activeElement.dataset.id"), the(orders)["id"])
    app.click(row(orders) + " [data-column=synopsis]")
    app.keys("\ue010", hold=CTRL)
    app.keys(" Og svo." + ESC)
    told(lambda: the(orders)["synopsis"].endswith("Og svo."), "the synopsis")
    app.click(".segments button:nth-child(2)")
    until(lambda: app.js(titles)[0].startswith(polite), "the longest first")
    app.click(".segments button:nth-child(1)")

    step("go to or do")
    app.keys("p", hold=CTRL)
    app.find(".palette[open]")
    app.keys("BRIBES")
    until(lambda: bribes in app.text(".palette [aria-selected=true]"), "it")
    app.shot("28-palette")
    app.keys(ENTER)
    until(lambda: app.js("return document.querySelector('.title')?.value") == bribes, "its text")
    expect(app.js("return document.activeElement.classList.contains('page')"), True)
    app.keys("p", hold=CTRL)
    app.keys("cards" + ENTER)
    app.find(".board")
    app.keys("1", hold=CTRL)
    app.find(".page")

    step("focus, and a stray thought in the middle of a word")
    app.click(".page p")
    app.keys("\ue010" + LEFT * 3)
    before = app.around_cursor()
    app.keys(F11)
    app.find(".workspace[data-focus] .page .now")
    app.shot("29-focus")
    app.keys(" ", hold=CTRL)
    app.find(".slip textarea")
    app.keys("What does Thibault's wife think?")
    app.shot("30-slip")
    app.keys(ENTER + "x")  # and right on with the word
    after = app.around_cursor()
    expect(after.replace("x|", "|"), before)
    told(lambda: json.loads((THIEF / "project.json").read_text())["inbox"][0]["text"]
         == "What does Thibault's wife think?", "the thought")
    app.keys(ESC)
    until(lambda: app.js("return !document.querySelector('[data-focus]')"), "the desk again")
    app.keys("z", hold=CTRL)
    app.saved()
    expect(app.js("return document.querySelectorAll('.page [class]').length"), 0)
    expect("class" in document(bribes), False)  # nothing of it ends up in the text

    step("a thought becomes a card")
    app.keys("2", hold=CTRL)
    app.click(".rail [title^=Inbox]")
    pull(".thought small", card(empty), dx=0.3, name="31-thought")
    until(lambda: app.js("return document.activeElement.value") == "Untitled", "a box for the title")
    app.keys("His Wife" + ENTER)
    order(empty, "His Wife", polite, bribes)
    told(lambda: the("His Wife")["synopsis"] == "What does Thibault's wife think?", "the thought on it")
    expect(json.loads((THIEF / "project.json").read_text()).get("inbox", []), [])
    app.keys(" ", hold=CTRL)
    app.keys("Never mind" + ENTER)
    app.click(".thought [title='Throw it away']")
    until(lambda: app.js("return !document.querySelector('.thought')"), "an empty inbox")
    app.click(".said button")
    app.find(".thought")

    step("kill it on the board")
    app.click(card("His Wife", " strong"))
    app.keys(" Again.")
    app.saved()
    app.kill()
    expect(the("His Wife")["synopsis"], "What does Thibault's wife think? Again.")
    app = App()
    app.click(".welcome li button")
    order(empty, "His Wife", polite, bribes)
    app.click("[title='Light or dark']")
    app.shot("32-cards-other-theme")

    step("half a screen")
    window = subprocess.run(["wmctrl", "-lp"], capture_output=True, text=True).stdout.split()[0]
    subprocess.run(["wmctrl", "-ir", window, "-e", "0,0,0,711,760"], check=True)
    time.sleep(0.4)
    app.shot("33-half")
    wide = "return document.documentElement.scrollWidth <= innerWidth && document.querySelector('.top').scrollWidth <= document.querySelector('.top').clientWidth"
    expect(app.js(wide), True)
    app.kill()


manager = subprocess.Popen(["openbox"], env=env, stderr=subprocess.DEVNULL)
driver = subprocess.Popen(
    ["WebKitWebDriver", f"--port={PORT}"], env=env, stderr=subprocess.DEVNULL)
try:
    until(lambda: request("GET", "/status"), "WebKitWebDriver")
    # To try only one of them: ROBOT=desk xvfb-run ...
    for part in os.environ.get("ROBOT", "story desk").split():
        {"story": story, "desk": desk}[part]()
    print("All good.")
except BaseException:
    # A picture of where it went wrong says more than the error.
    with contextlib.suppress(Exception):
        App.last.shot("failed")
    raise
finally:
    driver.kill()
    manager.kill()
    shutil.rmtree(home, ignore_errors=True)
