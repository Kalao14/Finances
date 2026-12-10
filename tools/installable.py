import os, pathlib, subprocess, sys, time, tempfile
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
srv = subprocess.Popen([sys.executable, str(ROOT / "tools/serve.py"), str(ROOT / os.environ.get("SITE_DIR", "docs")), "8766"]); time.sleep(0.8)
try:
    with sync_playwright() as p, tempfile.TemporaryDirectory() as prof:
        ctx = p.chromium.launch_persistent_context(prof, executable_path=os.environ.get("CHROME_PATH") or None, args=["--no-sandbox"], viewport={"width": 390, "height": 844})
        page = ctx.new_page(); page.goto("http://127.0.0.1:8766/")
        page.wait_for_selector("#totX"); page.evaluate("navigator.serviceWorker.ready.then(() => 1)"); page.wait_for_timeout(1500)
        cdp = ctx.new_cdp_session(page)
        print("installability errors:", cdp.send("Page.getInstallabilityErrors").get("installabilityErrors"))
        m = cdp.send("Page.getAppManifest"); print("manifest errors:", m.get("errors"), "| url:", m.get("url"))
        ctx.close()
finally:
    srv.terminate()
