"""
Runs the game in WebKitGTK, which shares its engine with Safari: scripts, layout, fonts, sound and WebGL 2, but no WebGPU.
Checks that it loads, that a real pointer starts it and moves the stick, that the sound engine produces sound, that nothing
throws, and takes a picture of every flight asked for.

Ubuntu: apt install gir1.2-webkit2-4.1 python3-gi python3-gi-cairo xvfb xdotool
Usage:  xvfb-run -s "-screen 0 1280x800x24" python3 tools/dev/webkit.py <outDir> <url> [flight:camera ...]
"""

import json
import os
import subprocess
import sys
import time

os.environ.setdefault("GDK_BACKEND", "x11")
import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, WebKit2  # noqa: E402

AGENT = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) "
    "Version/26.0 Mobile/15E148 Safari/604.1"
)
# before any script of the page: collect what throws, and listen to what goes to the loudspeaker
PRELUDE = """
window.__thrown = [];
addEventListener('error', (e) => __thrown.push(e.message));
addEventListener('unhandledrejection', (e) => __thrown.push(String(e.reason)));
const connect = AudioNode.prototype.connect;
AudioNode.prototype.connect = function (to, ...a) {
  if (to instanceof AudioDestinationNode && !window.__ear) {
    window.__ear = this.context.createAnalyser();
    connect.call(this, __ear);
  }
  return connect.call(this, to, ...a);
};
window.__loudness = async () => {
  const b = new Float32Array(__ear.fftSize);
  let s = 0;
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 60));
    __ear.getFloatTimeDomainData(b);
    s += b.reduce((a, x) => a + x * x, 0) / b.length / 20;
  }
  return 10 * Math.log10(s + 1e-12);
};
"""
FLY = """
const { g, s } = raptor, { ac, ap, input } = s.sim;
g.manual = true;
s.rig.set(%s, true);
g.panels.hint('');
if (ac.agl > 30) {
  input.gearDown = false;
  input.thrL = input.thrR = g.controls.throttle = 0.8;
  ap.engage(ac);
}
for (let i = 0; i < 60; i++) g.step(1 / 30, false);
await raptor.settle(3, 20000);
for (let i = 0; i < 6; i++) {
  g.step(1 / 60, true);
  await new Promise((r) => requestAnimationFrame(r));
}
g.manual = false;
return { alt: Math.round(ac.pos[1]), mach: +ac.mach.toFixed(2), gl: s.e.renderer.getContext().getError() };
"""


class Page:
    def __init__(self, out: str, width: int = 956, height: int = 440):
        self.out, self.t0, self.bad = out, time.time(), []
        os.makedirs(out, exist_ok=True)
        man = WebKit2.UserContentManager()
        top, start = WebKit2.UserContentInjectedFrames.TOP_FRAME, WebKit2.UserScriptInjectionTime.START
        man.add_script(WebKit2.UserScript.new(PRELUDE, top, start, None, None))
        ctx = WebKit2.WebContext.new_ephemeral()
        self.view = WebKit2.WebView(web_context=ctx, user_content_manager=man)
        s = self.view.get_settings()
        s.set_enable_webgl(True)
        s.set_enable_write_console_messages_to_stdout(True)
        s.set_hardware_acceleration_policy(WebKit2.HardwareAccelerationPolicy.ALWAYS)
        s.set_user_agent(AGENT)
        self.view.connect("web-process-terminated", lambda *a: self.check("the page process lives", False))
        win = Gtk.Window()
        win.set_decorated(False)
        win.set_default_size(width, height)
        win.add(self.view)
        win.show_all()

    def log(self, *a):
        print("%.1fs" % (time.time() - self.t0), *a, flush=True)

    def check(self, name: str, good: bool, info: object = ""):
        if not good:
            self.bad.append(name)
        self.log("ok  " if good else "FAIL", name, info)

    def spin(self, done, seconds: float) -> bool:
        end = time.time() + seconds
        while not done():
            if time.time() > end:
                return False
            while Gtk.events_pending():
                Gtk.main_iteration_do(False)
            time.sleep(0.004)
        return True

    def wait(self, seconds: float):
        self.spin(lambda: False, seconds)

    def run(self, body: str, seconds: float = 170):
        """Runs the body of an async function in the page and returns its value."""
        box = {}

        def done(view, result):
            try:
                v = view.call_async_javascript_function_finish(result)
                box["v"] = None if v.is_undefined() else json.loads(v.to_json(0))
            except Exception as e:  # noqa: BLE001
                box["e"] = e

        self.view.call_async_javascript_function(body, -1, None, None, None, None, done)
        if not self.spin(lambda: box, seconds):
            raise TimeoutError(body[:80])
        if "e" in box:
            raise RuntimeError(str(box["e"]))
        return box["v"]

    def until(self, condition: str, seconds: float = 170):
        end = time.time() + seconds
        while not self.run(f"return !!({condition})"):
            if time.time() > end:
                raise TimeoutError(condition)
            self.wait(0.25)

    def shot(self, name: str):
        box = {}
        region, options = WebKit2.SnapshotRegion.VISIBLE, WebKit2.SnapshotOptions.NONE
        self.view.get_snapshot(region, options, None, lambda v, r: box.update(s=v.get_snapshot_finish(r)))
        self.spin(lambda: box, 60)
        box["s"].write_to_png(f"{self.out}/{name}.png")


def pointer(*a):
    subprocess.run(["xdotool", *map(str, a)], check=True)


def main(out: str, url: str, flights: list[str]) -> int:
    p = Page(out)
    p.view.load_uri(url + "?dev")
    p.until("window.raptor && document.getElementById('boot')?.className.match(/ready|failed/)")
    api = p.run("return document.getElementById('boot').classList.contains('ready') && raptor.s.e.info.api")
    p.check("loads", api == "webgl2", api)
    pointer("mousemove", 400, 200, "click", 1)
    p.until("raptor.g.state === 'menu' && document.querySelector('.menu.on')", 30)
    p.wait(3)
    p.shot("menu")
    loud = p.run("return raptor.g.sound.error || await __loudness()")
    p.check("sound in the menu", isinstance(loud, (int, float)) and -60 < loud < -6, loud)
    for i, f in enumerate(flights or ["takeoff:cockpit", "islands:chase", "skyline:chase", "night:cockpit"]):
        name, camera = f.split(":")
        p.run(f"void raptor.g.start('{name}')")
        p.until("raptor.g.state === 'flight'")
        if i == 0:
            x, y = p.run(
                "const r = document.querySelector('.stick').getBoundingClientRect();"
                "return [r.x + r.width / 2, r.y + r.height / 2]"
            )
            held = "const c = raptor.g.controls; return [c.stickHeld, c.stickX, c.stickY]"
            pointer("mousemove", int(x), int(y), "mousedown", 1)
            p.wait(0.5)
            pointer("mousemove", int(x) + 30, int(y) + 14)
            p.wait(1)
            a = p.run(held)
            pointer("mouseup", 1)
            p.wait(1)
            b = p.run(held)
            p.check("the stick follows and springs back", a[0] and a[1] > 0.2 and a[2] > 0.1 and b == [False, 0, 0], [a, b])
        r = p.run(FLY % json.dumps(camera))
        p.check(f, r["gl"] == 0, r)
        p.shot(f"{name}-{camera}")
    thrown = p.run("return window.__thrown")
    p.check("nothing was thrown", not thrown, thrown)
    p.log("FAILED: " + ", ".join(p.bad) if p.bad else "all checks passed")
    return 1 if p.bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2], sys.argv[3:]))
