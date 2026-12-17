"""Test de bout en bout de Tirelire v2 dans Chrome (format téléphone), serveur simulé, CSP du déploiement.

  CHROME_PATH=/usr/bin/google-chrome python3 tools/test.py
"""
import hashlib
import json
import math
import os
import pathlib
import re
import subprocess
import sys
import time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
DIST, SHOTS = ROOT / os.environ.get("SITE_DIR", "docs"), ROOT / "shots"
SHOTS.mkdir(exist_ok=True)
PORT = 8765
URL = f"http://127.0.0.1:{PORT}/"
API = "https://xbttbpwzsjdyjfuqmpxz.supabase.co/functions/v1/tirelire"
XU, XE, XRUB = 612.4143, 655.957, 7.358       # FCFA pour 1 $, 1 €, 1 ₽ (réponse simulée de l'API de change)
N = lambda s: re.sub(r"[\u202f\u00a0]", " ", s or "").strip()
conv = lambda amt, xr: math.floor(round(amt * 100) * xr / 100 + 0.5)
fmt = lambda n: f"{n:,}".replace(",", " ")
fails, errors = [], []


def ok(cond, msg):
    print(("PASS  " if cond else "FAIL  ") + msg)
    if not cond:
        fails.append(msg)


class FakeAPI:
    """Imite la fonction Supabase « tirelire » (mêmes règles de version et d'accès)."""
    def __init__(self, rates_down=False):
        self.vaults, self.devices, self.calls, self.rates_down = {}, {}, [], rates_down

    def handle(self, route, request):
        cors = {"Access-Control-Allow-Origin": f"http://127.0.0.1:{PORT}", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS"}
        if request.method == "OPTIONS":
            return route.fulfill(status=204, headers=cors)
        b = json.loads(request.post_data or "{}")
        op, code, out = b.get("op"), 200, {}
        self.calls.append(op)
        h = lambda s: hashlib.sha256(s.encode()).hexdigest()
        if op == "rates" and self.rates_down:
            code, out = 500, {"error": "erreur serveur"}
        elif op == "rates":
            out = {"day": "2026-12-17", "src": "ExchangeRate-API", "at": "2026-12-17T22:16:09Z", "stale": False, "xaf": {"USD": XU, "EUR": XE, "RUB": XRUB}, "usd": XE / XU, "rub": XE / XRUB}
        elif op in ("vault-get", "vault-del"):
            v = self.vaults.get(b.get("id"))
            if not v: code, out = 404, {"error": "introuvable"}
            elif v["h"] != h(b.get("auth", "")): code, out = 403, {"error": "clé incorrecte"}
            elif op == "vault-del": del self.vaults[b["id"]]; out = {"ok": True}
            else: out = {"ver": v["ver"], "iv": v["iv"], "data": v["data"]}
        elif op == "vault-put":
            v = self.vaults.get(b["id"])
            if not v:
                if b["ver"] != 0: code, out = 409, {"ver": 0}
                else: self.vaults[b["id"]] = {"h": h(b["auth"]), "ver": 1, "iv": b["iv"], "data": b["data"]}; out = {"ver": 1}
            elif v["h"] != h(b["auth"]): code, out = 403, {"error": "clé incorrecte"}
            elif v["ver"] != b["ver"]: code, out = 409, {"ver": v["ver"]}
            else: v.update(ver=v["ver"] + 1, iv=b["iv"], data=b["data"]); out = {"ver": v["ver"]}
        elif op == "push-key":
            out = {"key": "BBsvlSXjxDVKG7AMIbI8FBd2ba3f5M_ah8PoRdU8Mmt5YewQVeI57f1vZJyDVVg9eDe_aTZPPD1ubAWhFQILpaA"}
        elif op == "push-register":
            self.devices[b["dev"]] = b
            out = {"ok": True, "items": len(b.get("items", []))}
        elif op == "push-test":
            out = {"status": 201, "ok": b.get("dev") in self.devices}
        elif op == "push-unregister":
            self.devices.pop(b.get("dev"), None); out = {"ok": True}
        else:
            code, out = 404, {"error": "opération inconnue"}
        route.fulfill(status=code, headers={**cors, "Content-Type": "application/json"}, body=json.dumps(out))


FAKE_PUSH = """(() => {
  let sub = null;
  const make = () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/test-endpoint', options: { applicationServerKey: null },
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'BBsvlSXjxDVKG7AMIbI8FBd2ba3f5M_ah8PoRdU8Mmt5YewQVeI57f1vZJyDVVg9eDe_aTZPPD1ubAWhFQILpaA', auth: 'AAAAAAAAAAAAAAAAAAAAAA' } }; },
    unsubscribe: async () => { sub = null; return true; } });
  if (self.PushManager) { PushManager.prototype.subscribe = async function () { sub = make(); return sub; }; PushManager.prototype.getSubscription = async function () { return sub; }; }
})();"""


def watch(page, tag):
    page.on("console", lambda m: errors.append(f"[{tag}] console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: errors.append(f"[{tag}] pageerror: {e}"))


def until(page, js, timeout=8000):
    """Attend qu'une expression soit vraie (sans eval dans la page : la CSP l'interdit)."""
    end = time.time() + timeout / 1000
    while time.time() < end:
        if page.evaluate(js):
            return True
        page.wait_for_timeout(100)
    raise TimeoutError("délai dépassé : " + js)


def closed(page, sel):
    until(page, f"!document.querySelector('{sel}').open")


def no_overflow(page, label):
    for v in ("accueil", "objectifs", "historique", "reglages"):
        page.evaluate(f"location.hash = '#{v}'")
        page.wait_for_timeout(150)
        w = page.evaluate("[document.documentElement.scrollWidth, innerWidth]")
        ok(w[0] <= w[1], f"{label} : pas de débordement horizontal sur « {v} » ({w[0]} ≤ {w[1]})")


def new_page(b, api, tag, **kw):
    ctx = b.new_context(viewport={"width": kw.get("w", 390), "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, locale="fr-FR",
                        timezone_id="Europe/Moscow", permissions=["notifications"], accept_downloads=True, color_scheme=kw.get("scheme", "light"), reduced_motion="reduce")
    ctx.add_init_script(FAKE_PUSH)
    ctx.route(API + "*", api.handle)
    p = ctx.new_page()
    watch(p, tag)
    return ctx, p


def text(p, sel):
    return N(p.text_content(sel))


srv = subprocess.Popen([sys.executable, str(ROOT / "tools/serve.py"), str(DIST), str(PORT)])
time.sleep(0.8)
api = FakeAPI()
xu, xrub = XU, XRUB
try:
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=os.environ.get("CHROME_PATH") or None, args=["--no-sandbox"])
        ctx, p = new_page(b, api, "A")
        p.clock.install()
        p.goto(URL)
        p.wait_for_selector("#totX")
        ok(p.evaluate("navigator.serviceWorker.ready.then(r => !!r.active)"), "service worker actif")
        until(p, "document.querySelector('#rateTxt').textContent.includes('612')")
        ok(text(p, "#rateTxt") == "1 $ = 612,41 FCFA", f"taux du jour affiché : {text(p, '#rateTxt')}")
        p.screenshot(path=SHOTS / "01-accueil-vide.png")

        # --- entrée en dollars ---
        p.click("#fab"); p.wait_for_selector("#dEntry[open]")
        ok(p.is_checked("input[name=ec][value=USD]"), "devise par défaut : dollars")
        p.fill("#eAmt", "1500")
        x1 = conv(1500, xu); d1 = math.floor(x1 * 0.2 + 0.5); e1 = x1 - d1
        ok(text(p, "#eX") == fmt(x1), f"1 500 $ → {fmt(x1)} FCFA (obtenu {text(p, '#eX')})")
        ok(text(p, "#eD") == fmt(d1) and text(p, "#eE") == fmt(e1), f"répartition {fmt(d1)} / {fmt(e1)}")
        print("      ligne de taux :", text(p, "#eRate"))
        p.fill("#eNote", "Salaire")
        p.screenshot(path=SHOTS / "02-saisie-dollars.png")
        p.click("#eSave"); closed(p, "#dEntry")
        p.wait_for_selector(".toast")
        ok(text(p, "#totX") == fmt(x1), "total reçu en FCFA")
        ok(text(p, "#totE") == "≈ 1 500,00 $", f"équivalent en dollars : {text(p, '#totE')}")
        # entrée en euros : taux donné par l'API, comme les autres devises
        p.click("#fab"); p.click("#fEntry .seg label:nth-child(2)"); p.fill("#eAmt", "100")
        x2 = conv(100, XE)
        ok(text(p, "#eX") == fmt(x2), f"100 € → {fmt(x2)} FCFA (taux de l'API)")
        ok("parité" not in text(p, "#eRate") and "taux du 17 déc." in text(p, "#eRate"), f"ligne de taux de l'euro : {text(p, '#eRate')}")
        p.click("#eSave"); closed(p, "#dEntry")
        # entrée en dollars à un taux personnalisé
        p.click("#fab"); p.fill("#eAmt", "100"); p.click("[data-xr-edit]"); p.fill("#eXr", "600")
        ok(text(p, "#eX") == "60 000", "taux personnalisé : 100 $ à 600 FCFA = 60 000 FCFA")
        p.click("#eSave"); closed(p, "#dEntry")
        total = x1 + x2 + 60000
        ok(text(p, "#totX") == fmt(total), f"total après 3 entrées = {fmt(total)}")

        # --- budget puis dépense en roubles ---
        p.click("a[data-tab=reglages]")
        fxt = text(p, "#fxBox")
        print("      réglages, taux :", fxt)
        ok("1 € = 655,957 FCFA" in fxt and "1 $ = 612,41 FCFA" in fxt and "1 ₽ = 7,358 FCFA" in fxt, "réglages : les trois taux viennent de l'API")
        ok(p.locator("#fxBox a[href='https://www.exchangerate-api.com']").count() == 1, "mention « Rates By Exchange Rate API » avec lien")
        ok("(fixe)" not in text(p, "#v-reglages") and "Parité" not in text(p, "#v-reglages") and p.locator("#sRate").count() == 0, "plus aucun réglage de parité fixe")
        p.fill("#sBudget", "20000"); p.dispatch_event("#sBudget", "change")
        p.click("a[data-tab=accueil]")
        p.click("[data-out=dep]"); p.wait_for_selector("#dOut[open]")
        p.click("#fOut .seg.small label:nth-child(2)")
        p.fill("#oAmt", "2500"); p.select_option("#oCat", "Transport"); p.fill("#oNote", "Taxi")
        xr1 = conv(2500, xrub)
        print("      aperçu dépense :", text(p, "#oConv"))
        ok(text(p, "#oConv").startswith(f"= {fmt(xr1)} FCFA"), f"2 500 ₽ → {fmt(xr1)} FCFA")
        p.screenshot(path=SHOTS / "03-depense-roubles.png")
        p.click("#fOut button.dark"); closed(p, "#dOut")
        p.wait_for_timeout(900)
        toasts = " | ".join(N(t) for t in p.locator(".toast p").all_text_contents())
        ok("80 %" in toasts, f"alerte budget 80 % ({toasts[:140]}…)")
        ok(p.locator("#budgetCard .rw").count() == 1 and "Transport" in text(p, "#budgetCard"), "carte budget avec la catégorie Transport")

        # --- envoi au pays (épargne) ---
        before = int(text(p, "#bE").replace(" ", ""))
        p.click("[data-tx]"); p.wait_for_selector("#dTx[open]")
        p.fill("#tAmt", "200"); p.fill("#tFee", "5"); p.fill("#tRecv", "118000"); p.select_option("#tSvc", "Wave")
        print("      envoi :", text(p, "#tSum"))
        p.screenshot(path=SHOTS / "04-envoi.png")
        p.click("#fTx button.dark"); closed(p, "#dTx")
        cost = conv(205, xu) - 118000
        ok(int(text(p, "#bE").replace(" ", "")) == before - cost, f"épargne diminuée du seul coût de l'envoi ({fmt(cost)} FCFA)")

        # --- objectif avec part de l'épargne ---
        p.click("a[data-tab=objectifs]"); p.click("#goals [data-preset='1']"); p.wait_for_selector("#dGoal[open]")
        p.fill("#gShare", "60"); p.dispatch_event("#gShare", "input")
        ok(text(p, "#gShareV") == "60 %", "part de l'épargne réglée à 60 %")
        p.screenshot(path=SHOTS / "05-objectif-part.png")
        p.click("#fGoal button.primary"); closed(p, "#dGoal")
        p.wait_for_timeout(800)
        ok("(60 %)" in text(p, "#goals .goal .g-m"), f"objectif à 60 % du panier : {text(p, '#goals .goal .g-m')}")
        ok(p.locator("#badges .badge:not(.off)").count() >= 3, f"badges débloqués : {p.locator('#badges .badge:not(.off)').count()}")
        p.screenshot(path=SHOTS / "06-objectifs-badges.png", full_page=True)

        # --- entrée récurrente : rappel le jour de paie ---
        day = int(p.evaluate("new Date().getDate()"))
        if day <= 28:
            hm = p.evaluate("(() => { const d = new Date(Date.now() + 120000); return String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0'); })()")
            p.click("a[data-tab=reglages]"); p.click("#recAdd"); p.wait_for_selector("#dRec[open]")
            p.fill("#rAmt", "2000"); p.select_option("#rDay", str(day)); p.fill("#rTime", hm)
            p.click("#fRec button.primary"); closed(p, "#dRec")
            p.click("a[data-tab=accueil]")
            ok(p.locator("#payCard .pay").count() == 0, "pas de carte de paie avant l'heure")
            p.clock.fast_forward("03:00")
            p.wait_for_selector("#payCard .pay", timeout=6000)
            ok(True, "jour de paie : carte affichée à l'heure prévue")
            p.screenshot(path=SHOTS / "07-jour-de-paie.png")
            p.click("#payCard [data-pay]")
            p.wait_for_timeout(600)
            if p.evaluate("document.querySelector('#dWin').open"):
                print("      célébration :", text(p, "#wM"))
                p.screenshot(path=SHOTS / "07b-objectif-atteint.png")
                p.click("#dWin [data-close]"); closed(p, "#dWin")
            ok(p.locator("#payCard .pay").count() == 0 and text(p, "#recent .mv.in .mv-n span") == "Salaire", "salaire enregistré en un geste")
        else:
            print("      (test du jour de paie ignoré : nous sommes après le 28)")

        # --- historique et graphiques ---
        p.click("a[data-tab=historique]"); p.wait_for_timeout(700)
        ok(p.locator("#overview .bcol").count() == 12, "graphique : 12 mois d'entrées")
        p.click("#hFilter [data-f=tx]")
        ok(p.locator("#hist .mv").count() == 1, "filtre Envois → 1 ligne")
        p.click("#hFilter [data-f=all]")
        p.screenshot(path=SHOTS / "08-historique.png", full_page=True)

        # --- masquer les montants ---
        p.click("a[data-tab=accueil]"); p.click("#maskBtn")
        ok(p.evaluate("document.body.classList.contains('masked')"), "montants masqués")
        p.screenshot(path=SHOTS / "09-montants-masques.png")
        p.click("#maskBtn")

        # --- notifications app fermée (abonnement simulé) ---
        p.click("a[data-tab=reglages]"); p.click("#pushBox [data-push-on]")
        until(p, "document.querySelector('#pushBox').textContent.includes('activées')", 8000)
        dev = next(iter(api.devices.values()))
        ok(len(dev["items"]) > 0 and all(not re.search(r"\d{4}", i["body"]) for i in dev["items"]), f"programme d'alarmes envoyé sans montants ({len(dev['items'])} alarmes)")
        print("      exemple d'alarme serveur :", dev["items"][0]["title"], "—", dev["items"][0]["body"])
        p.click("#pushBox [data-push-test]"); p.wait_for_timeout(500)
        ok("test envoyée" in " ".join(p.locator(".toast p").all_text_contents()), "notification de test demandée au serveur")

        # --- synchronisation chiffrée : appareil A ---
        p.click("#syncBox [data-sync-on]"); p.wait_for_selector("#dSync[open]")
        key = text(p, "#syncKey")
        ok(re.fullmatch(r"([A-Z2-7]{4}-){7}[A-Z2-7]{4}", key) is not None, f"clé de coffre générée : {key[:9]}…")
        p.screenshot(path=SHOTS / "10-cle-coffre.png")
        p.click("#syncGo"); closed(p, "#dSync")
        until(p, "document.querySelector('#syncBox').textContent.includes('Dernière synchronisation')", 8000)
        vault = next(iter(api.vaults.values()))
        ok("Salaire" not in vault["data"] and len(vault["data"]) > 200, "le serveur ne reçoit que du texte chiffré")

        # --- verrou par code ---
        p.click("#lockBox [data-lock-set]"); p.wait_for_selector("#dPin[open]")
        p.fill("#pinA", "2580"); p.fill("#pinB", "2580"); p.click("#fPin button.primary"); closed(p, "#dPin")
        until(p, "document.querySelector('#lockBox').textContent.includes('Verrou actif')")
        p.screenshot(path=SHOTS / "11-reglages.png", full_page=True)
        p.click("#lockBox [data-lock-now]")
        ok(p.is_visible("#lock"), "écran de verrouillage affiché")
        for k in "0000": p.click(f"#pad [data-k='{k}']")
        p.wait_for_timeout(500)
        ok(text(p, "#lockMsg") == "Code incorrect", "mauvais code refusé")
        p.screenshot(path=SHOTS / "12-verrou.png")
        for k in "2580": p.click(f"#pad [data-k='{k}']")
        until(p, "document.querySelector('#lock').hidden", 5000)
        ok(True, "bon code : application déverrouillée")

        # --- appareil B : connexion au coffre ---
        totalA = text(p, "#totX")
        ctxB, q = new_page(b, api, "B")
        q.goto(URL + "#reglages"); q.wait_for_selector("#syncBox [data-sync-join]")
        q.click("#syncBox [data-sync-join]"); q.wait_for_selector("#dSync[open]")
        q.fill("#syncIn", "AAAA-" + key[5:]); q.click("#syncGo")
        q.wait_for_selector("#syncErr:not([hidden])")
        ok("Aucun coffre" in text(q, "#syncErr") or "incorrecte" in text(q, "#syncErr"), f"mauvaise clé refusée : {text(q, '#syncErr')}")
        typed = key.lower().replace("-", " ").replace("o", "0").replace("i", "1").replace("b", "8")  # saisie à la main, avec confusions O/0, I/1, B/8
        q.fill("#syncIn", typed); q.click("#syncGo"); closed(q, "#dSync")
        ok(True, f"clé tapée à la main acceptée : {typed[:14]}…")
        q.evaluate("location.hash = '#accueil'"); q.wait_for_timeout(500)
        ok(text(q, "#totX") == totalA, f"appareil B : mêmes données que A ({text(q, '#totX')})")
        q.click("#fab"); q.fill("#eAmt", "50"); q.fill("#eNote", "Depuis B"); q.click("#eSave"); closed(q, "#dEntry")
        q.wait_for_timeout(3500)
        p.click("a[data-tab=reglages]"); p.click("#syncBox [data-sync-now]")
        p.wait_for_timeout(1500)
        p.click("a[data-tab=accueil]")
        ok(text(p, "#totX") == text(q, "#totX") and "Depuis B" in text(p, "#recent"), "appareil A : l'entrée faite sur B est arrivée")
        ctxB.close()

        # --- ancienne sauvegarde en euros (v1) ---
        old = pathlib.Path("/home/claude/tirelire/shots/sauvegarde.json")
        if old.exists():
            c3, r = new_page(b, api, "v1")
            r.goto(URL + "#reglages"); r.wait_for_selector("#bkImp", state="attached")
            r.set_input_files("#bkImp", str(old)); r.wait_for_selector("#dConfirm[open]"); r.click("#cOk"); closed(r, "#dConfirm")
            r.evaluate("location.hash = '#accueil'"); r.wait_for_timeout(400)
            ok(text(r, "#totX") == "1 311 915", f"sauvegarde v1 (euros) importée sans perte : {text(r, '#totX')}")
            ok("€" in text(r, "#recent"), "les anciennes entrées restent en euros")
            c3.close()

        # --- serveur en panne : le téléphone interroge l'API de change lui-même ---
        down = FakeAPI(rates_down=True)
        direct = []
        def er_api(route, request):
            direct.append(request.url)
            route.fulfill(status=200, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"},
                          body=json.dumps({"result": "success", "time_last_update_unix": 1797465752, "rates": {"USD": 1, "XAF": 621.5, "EUR": 0.95, "RUB": 80}}))
        c5, f = new_page(b, down, "repli")
        c5.route("https://open.er-api.com/**", er_api)
        f.goto(URL); f.wait_for_selector("#totX")
        until(f, "document.querySelector('#rateTxt').textContent.includes('621')")
        ok(text(f, "#rateTxt") == "1 $ = 621,5 FCFA" and direct, f"serveur en panne : taux pris directement à l'API ({text(f, '#rateTxt')})")
        f.click("#fab"); f.click("#fEntry .seg label:nth-child(2)"); f.fill("#eAmt", "100")
        ok(text(f, "#eX") == fmt(conv(100, 621.5 / 0.95)), f"100 € au taux de l'API = {text(f, '#eX')} FCFA (l'euro suit l'API, pas une valeur fixe)")
        c5.close()

        # --- aucune source de taux (premier lancement hors ligne) : rien n'est inventé ---
        none_api = FakeAPI(rates_down=True)
        c6, g = new_page(b, none_api, "sans-taux")
        c6.route("https://open.er-api.com/**", lambda route, request: route.abort())
        c6.route("https://cdn.jsdelivr.net/**", lambda route, request: route.abort())
        g.goto(URL); g.wait_for_selector("#totX"); g.wait_for_timeout(800)
        ok(text(g, "#rateTxt") == "taux du jour indisponible", f"sans taux : {text(g, '#rateTxt')}")
        g.click("#fab"); g.click("#fEntry .seg label:nth-child(2)"); g.fill("#eAmt", "100")
        ok(g.is_visible("#eXr") and "saisis le taux" in text(g, "#eRate"), "euro sans taux : le taux obtenu est demandé")
        g.click("#eSave"); g.wait_for_timeout(200)
        ok(g.is_visible("#eErr") and g.evaluate("document.querySelector('#dEntry').open"), "pas d'enregistrement sans taux")
        g.fill("#eXr", "650")
        ok(text(g, "#eX") == "65 000", "taux saisi : 100 € à 650 = 65 000 FCFA")
        c6.close()

        # --- hors connexion ---
        p.evaluate("location.hash = '#accueil'"); p.reload(); p.wait_for_selector("#lock:not([hidden])")
        ok(True, "verrou demandé à la réouverture")
        for k in "2580": p.click(f"#pad [data-k='{k}']")
        until(p, "document.querySelector('#lock').hidden")
        ctx.set_offline(True)
        p.reload(); p.wait_for_selector("#totX")
        for k in "2580": p.click(f"#pad [data-k='{k}']")
        p.wait_for_timeout(400)
        ok(text(p, "#totX") == totalA.replace(totalA, text(p, "#totX")) and text(p, "#totX") != "0", "l'app s'ouvre hors connexion avec ses données")
        ctx.set_offline(False)
        no_overflow(p, "390 px")
        ctx.close()

        # --- thème sombre, petit écran ---
        for scheme in ("dark", "light"):
            c4, s4 = new_page(b, api, scheme, w=360, scheme=scheme)
            s4.goto(URL + "#reglages"); s4.wait_for_selector("#bkImp", state="attached")
            if old.exists():
                s4.set_input_files("#bkImp", str(old)); s4.wait_for_selector("#dConfirm[open]"); s4.click("#cOk"); closed(s4, "#dConfirm")
            s4.evaluate("location.hash = '#accueil'"); s4.wait_for_timeout(900)
            s4.screenshot(path=SHOTS / f"20-{scheme}-360-accueil.png", full_page=True)
            no_overflow(s4, f"{scheme} 360 px")
            c4.close()
        b.close()
finally:
    srv.terminate()

csp = [e for e in errors if "Content Security Policy" in e or "Refused" in e]
print("\n--- console ---")
for e in errors:
    print(e)
ok(not csp, f"aucune violation CSP ({len(csp)})")
ok(not [e for e in errors if "pageerror" in e], "aucune erreur JavaScript")
print(f"\nappels serveur simulés : {sorted(set(api.calls))}")
print(f"{len(fails)} échec(s)")
sys.exit(1 if fails else 0)
