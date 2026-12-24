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
CTRL, ENTER = "\ue009", "\ue007"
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


def document(title):
    (node,) = [n for n in binder() if n["title"] == title] or [None]
    assert node, f"no {title!r} in the binder, only {[n['title'] for n in binder()]}"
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
    app.click(".binder li:first-child button")
    until(lambda: "Tína" in app.text(".page"), "chapter 1")
    expect(document("Kafli 2"), "<p>Annar kafli</p>\n")
    app.keys("z", hold=CTRL)
    expect("Annar" in app.text(".page"), False)
    app.saved()
    expect("Tína" in document("Kafli 1"), True)

    step("kill it right after a save, then reopen")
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
    app.click(".binder li:nth-child(2) button")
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

    step("look at both themes")
    app.click(".binder li:first-child button")
    until(lambda: "Tína" in app.text(".page"), "chapter 1")
    app.shot("4-first-theme")
    app.click("[title='Light or dark']")
    app.shot("5-second-theme")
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
