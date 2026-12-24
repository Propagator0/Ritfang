#!/usr/bin/env python3
"""A robot that uses the real, finished Ritfang: it types, clicks, closes the
window, kills the app, and then reads the files to see what is truly there.

    npm run tauri build
    xvfb-run -a python3 tests/robot.py [folder for screenshots]

Needs WebKitWebDriver (it comes with webkit2gtk-4.1 on Arch), wmctrl and
openbox. It works in a temporary home folder and never touches your own projects.
"""

import base64, fcntl, json, os, pathlib, shutil, signal, subprocess, sys, tempfile, time
import urllib.error, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = ROOT / "target/release/ritfang"
SHOTS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
PORT = 4455
CTRL, SHIFT, ENTER, ESC, DELETE, F2 = "\ue009", "\ue008", "\ue007", "\ue00c", "\ue017", "\ue032"
F9, F10, TAB = "\ue039", "\ue03a", "\ue004"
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
    expect(app.text(".status span"), "8 words")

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
    app.click(".toolbar [title='Show the binder (F9)']")
    app.click("[title='Show the inspector (F10)']")
    expect(app.js(shown), [True, True])

    step("synopsis and notes")
    app.pick("Kafli 1")
    until(lambda: "Tína" in app.text(".page"), "chapter 1")
    app.click("#synopsis")
    app.keys("Tína kynnir sig")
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
    until(lambda: app.js("return document.querySelector('#synopsis').value") == "Tína kynnir sig", "it")

    step("take a snapshot, ruin the text, go back")
    good = document("Kafli 1")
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
    expect(app.text(".toolbar .name"), "Atriði 1")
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
    expect(app.text(".toolbar .name"), "Atriði 3")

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
    until(lambda: app.text(".binder h1") == "Dósin", "it at the top")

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
    app.click(".binder footer .link:nth-child(2)")
    app.click("dialog .row button:nth-child(2)")
    until(lambda: len(list(home.glob(".local/share/*/backups/*/*.zip"))) > 1, "backups")
    app.shot("18-backups")
    app.click("dialog .backups button")
    until(lambda: "backup 20" in app.text(".binder h1"), "the copy")
    expect(app.js("return document.querySelector('.binder').scrollWidth"
                  " <= document.querySelector('.binder').offsetWidth + 3"), True)
    copies = [p for p in FOLDER.parent.iterdir() if p != FOLDER]
    expect(len(copies), 1)
    app.pick("Kafli 1")
    app.keys(F10)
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


manager = subprocess.Popen(["openbox"], env=env, stderr=subprocess.DEVNULL)
driver = subprocess.Popen(
    ["WebKitWebDriver", f"--port={PORT}"], env=env, stderr=subprocess.DEVNULL)
try:
    until(lambda: request("GET", "/status"), "WebKitWebDriver")
    story()
    print("All good.")
finally:
    driver.kill()
    manager.kill()
    shutil.rmtree(home, ignore_errors=True)
