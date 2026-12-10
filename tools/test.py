"""Test de bout en bout de Tirelire dans Chrome (format téléphone), avec la CSP du déploiement."""
import json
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
N = lambda s: re.sub(r"[  ]", " ", s or "").strip()
fails, errors = [], []


def ok(cond, msg):
    print(("PASS  " if cond else "FAIL  ") + msg)
    if not cond:
        fails.append(msg)


def watch(page, tag):
    page.on("console", lambda m: errors.append(f"[{tag}] console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: errors.append(f"[{tag}] pageerror: {e}"))


def closed(page, sel):
    page.wait_for_function(f"!document.querySelector('{sel}').open")


def no_overflow(page, label):
    for v in ("accueil", "objectifs", "historique", "reglages"):
        page.evaluate(f"location.hash = '#{v}'")
        page.wait_for_timeout(150)
        w = page.evaluate("[document.documentElement.scrollWidth, innerWidth]")
        ok(w[0] <= w[1], f"{label} : pas de débordement horizontal sur « {v} » ({w[0]} ≤ {w[1]})")


srv = subprocess.Popen([sys.executable, str(ROOT / "tools/serve.py"), str(DIST), str(PORT)])
time.sleep(0.8)
try:
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=os.environ.get("CHROME_PATH") or None, args=["--no-sandbox"])
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
                            locale="fr-FR", timezone_id="Europe/Moscow", permissions=["notifications"], accept_downloads=True)
        page = ctx.new_page()
        watch(page, "390")
        page.clock.install()
        page.goto(URL)
        page.wait_for_selector("#totX")
        ok(page.evaluate("navigator.serviceWorker.ready.then(r => !!r.active)"), "service worker actif")
        page.wait_for_timeout(300)
        page.screenshot(path=SHOTS / "01-accueil-vide.png")

        # --- saisie d'une entrée en euros ---
        page.click("#fab")
        page.wait_for_selector("#dEntry[open]")
        for raw, want in (("1 234,56", "809 818"), ("1.234,56", "809 818"), ("1,234.56", "809 818"), ("0,01", "7")):
            page.fill("#eAmt", raw)
            ok(N(page.text_content("#eX")) == want, f"saisie « {raw} » → {want} FCFA (obtenu {N(page.text_content('#eX'))})")
        page.fill("#eAmt", "1500")
        ok(N(page.text_content("#eX")) == "983 936", "1 500 € → 983 936 FCFA en direct")
        ok(N(page.text_content("#eD")) == "196 787" and N(page.text_content("#eE")) == "787 149", "répartition en direct 196 787 / 787 149")
        page.fill("#eNote", "Salaire")
        page.screenshot(path=SHOTS / "02-saisie.png")
        page.click("#eSave")
        closed(page, "#dEntry")
        page.wait_for_selector(".toast")
        print("      encouragement :", N(page.text_content(".toast p")))
        ok(N(page.text_content("#totX")) == "983 936", "total reçu sur l'accueil")
        ok(N(page.text_content("#bD")) == "196 787", "panier dépenses = 196 787")
        ok(N(page.text_content("#bE")) == "787 149", "panier épargne = 787 149")
        page.wait_for_timeout(700)
        page.screenshot(path=SHOTS / "03-accueil-1-entree.png")

        # --- objectif à partir d'un modèle ---
        page.click("a[data-tab=objectifs]")
        page.wait_for_timeout(200)
        page.screenshot(path=SHOTS / "04-objectifs-vide.png")
        page.click("#goals [data-preset='1']")
        page.wait_for_selector("#dGoal[open]")
        ok(page.input_value("#gName") == "Premier million", "modèle « Premier million » prérempli")
        ok(page.input_value("#gFreq") == "weekly", "alarme hebdomadaire proposée par défaut")
        print("      aide montant :", N(page.text_content("#gConv")))
        page.screenshot(path=SHOTS / "05-objectif-form.png")
        page.click("#fGoal button.primary")
        closed(page, "#dGoal")
        page.wait_for_timeout(900)
        pct = N(page.text_content("#goals .goal .g-p"))
        ok(pct.startswith("78"), f"progression de l'objectif = {pct}")
        print("      rappel :", N(page.text_content("#goals .goal .g-r")))
        page.screenshot(path=SHOTS / "06-objectifs.png", full_page=True)

        # --- deuxième entrée : l'objectif est atteint ---
        page.click("#fab")
        page.fill("#eAmt", "500")
        page.fill("#eNote", "Mission freelance")
        page.click("#eSave")
        page.wait_for_selector("#dWin[open]", timeout=4000)
        ok(True, "fenêtre de célébration à 100 %")
        print("      message :", N(page.text_content("#wM")))
        page.wait_for_timeout(500)
        page.screenshot(path=SHOTS / "07-objectif-atteint.png")
        page.click("#dWin [data-close]")
        closed(page, "#dWin")

        # --- dépense en FCFA et retrait en euros ---
        page.click("a[data-tab=accueil]")
        page.click("[data-out=dep]")
        page.wait_for_selector("#dOut[open]")
        page.fill("#oAmt", "50000")
        print("      aperçu sortie :", N(page.text_content("#oConv")))
        page.screenshot(path=SHOTS / "08-depense.png")
        page.click("#fOut button.dark")
        closed(page, "#dOut")
        ok(N(page.text_content("#bD")) == "212 383", f"dépenses après sortie = {N(page.text_content('#bD'))}")
        ok(N(page.text_content("#bE")) == "1 049 532", f"épargne = {N(page.text_content('#bE'))}")
        page.click("[data-out=ep]")
        page.click("#fOut .seg.small label:nth-child(2)")
        page.fill("#oAmt", "10")
        page.click("#fOut button.dark")
        closed(page, "#dOut")
        ok(N(page.text_content("#bE")) == "1 042 972", f"retrait de 10 € (6 560 FCFA) → épargne = {N(page.text_content('#bE'))}")

        # --- modifier, supprimer, annuler ---
        page.click("#recent .mv.in >> nth=0")
        page.wait_for_selector("#dEntry[open]")
        ok(page.input_value("#eAmt") == "500", "entrée préremplie pour modification")
        page.click("#eDel")
        closed(page, "#dEntry")
        ok(N(page.text_content("#totX")) == "983 936", "suppression d'une entrée")
        page.click(".toast button:has-text('Annuler')")
        ok(N(page.text_content("#totX")) == "1 311 915", "annulation de la suppression")
        page.wait_for_timeout(600)
        page.screenshot(path=SHOTS / "09-accueil-complet.png", full_page=True)

        # --- historique ---
        page.click("a[data-tab=historique]")
        page.wait_for_timeout(200)
        page.screenshot(path=SHOTS / "10-historique.png", full_page=True)
        page.fill("#hSearch", "salaire")
        ok(page.locator("#hist .mv").count() == 1, "recherche « salaire » → 1 ligne")
        page.fill("#hSearch", "")
        page.click("#hFilter [data-f=out]")
        ok(page.locator("#hist .mv").count() == 2, "filtre Sorties → 2 lignes")
        page.click("#hFilter [data-f=all]")

        # --- alarme ponctuelle : avance de l'horloge ---
        d, hm = page.evaluate("(() => { const d = new Date(Date.now() + 120000); const p = n => String(n).padStart(2, '0');"
                              " return [d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()), p(d.getHours()) + ':' + p(d.getMinutes())]; })()")
        page.click("a[data-tab=objectifs]")
        page.click("#newGoal")
        page.wait_for_selector("#dGoal[open]")
        page.fill("#gName", "Fonds d’urgence")
        page.fill("#gAmt", "3000000")
        page.select_option("#gFreq", "once")
        page.fill("#gDate", d)
        page.fill("#gTime", hm)
        page.fill("#gWhy", "Être serein en cas d’imprévu")
        page.click("#fGoal button.primary")
        closed(page, "#dGoal")
        page.clock.fast_forward("03:00")
        page.wait_for_selector("#dAlarm[open]", timeout=6000)
        page.wait_for_timeout(700)
        ok(True, "alarme déclenchée à l'heure prévue")
        print("      alarme :", N(page.text_content("#aK")), "|", N(page.text_content("#aP")), "|", N(page.text_content("#aM")))
        page.screenshot(path=SHOTS / "11-alarme.png")
        page.click("#aLater")
        closed(page, "#dAlarm")
        page.clock.fast_forward("11:00")
        page.wait_for_selector("#dAlarm[open]", timeout=6000)
        ok(True, "rappel « Dans 10 min » qui revient")
        page.click("#aOk")
        closed(page, "#dAlarm")

        # --- alarme hebdomadaire → fichier agenda ---
        page.click("#goals [data-edit-goal] >> nth=0")
        page.wait_for_selector("#dGoal[open]")
        page.select_option("#gFreq", "weekly")
        page.select_option("#gWd", "1")
        page.fill("#gTime", "09:00")
        page.click("#fGoal button.primary")
        closed(page, "#dGoal")
        page.click("#goals [data-cal] >> nth=0")
        page.wait_for_selector("#dCal[open]")
        print("      agenda :", N(page.text_content("#calWhen")))
        page.screenshot(path=SHOTS / "12-agenda.png")
        with page.expect_download() as dl:
            page.click("#calIcs")
        ics = pathlib.Path(dl.value.path()).read_bytes().decode("utf-8")
        (SHOTS / "test.ics").write_text(ics, "utf-8")
        lines = ics.split("\r\n")
        ok("BEGIN:VALARM" in ics and "RRULE:FREQ=WEEKLY;BYDAY=MO" in ics, "fichier .ics avec alarme et répétition le lundi")
        ok(all(len(l.encode()) <= 75 for l in lines), "lignes .ics ≤ 75 octets")
        ok(dl.value.suggested_filename.endswith(".ics"), f"nom du fichier : {dl.value.suggested_filename}")
        ok((page.get_attribute("#calG", "href") or "").startswith("https://calendar.google.com/calendar/render?action=TEMPLATE"), "lien Google Agenda")
        page.click("#dCal [data-close]")
        closed(page, "#dCal")
        page.wait_for_timeout(800)
        page.screenshot(path=SHOTS / "13-objectifs-2.png", full_page=True)

        # --- réglages : sauvegarde, CSV, effacement, restauration ---
        page.click("a[data-tab=reglages]")
        page.wait_for_timeout(200)
        page.screenshot(path=SHOTS / "14-reglages.png", full_page=True)
        with page.expect_download() as dl:
            page.click("#bkExp")
        backup = SHOTS / "sauvegarde.json"
        backup.write_bytes(pathlib.Path(dl.value.path()).read_bytes())
        data = json.loads(backup.read_text("utf-8"))
        ok(data.get("app") == "tirelire" and len(data["moves"]) == 4 and len(data["goals"]) == 2, f"sauvegarde JSON : {len(data['moves'])} mouvements, {len(data['goals'])} objectifs")
        with page.expect_download() as dl:
            page.click("#bkCsv")
        csv = pathlib.Path(dl.value.path()).read_bytes().decode("utf-8")
        ok(csv.startswith("﻿date;type;panier") and csv.count("\r\n") == 5, "export CSV (en-tête + 4 lignes)")
        page.click("#wipe")
        page.wait_for_selector("#dConfirm[open]")
        page.click("#cOk")
        closed(page, "#dConfirm")
        page.click("a[data-tab=accueil]")
        ok(N(page.text_content("#totX")) == "0", "tout effacé")
        page.click("a[data-tab=reglages]")
        page.set_input_files("#bkImp", str(backup))
        page.wait_for_selector("#dConfirm[open]")
        print("      restauration :", N(page.text_content("#cM")))
        page.click("#cOk")
        closed(page, "#dConfirm")
        page.click("a[data-tab=accueil]")
        ok(N(page.text_content("#totX")) == "1 311 915", "sauvegarde restaurée")

        # --- réglage de la répartition : seules les nouvelles entrées changent ---
        page.click("a[data-tab=reglages]")
        page.fill("#sPct", "30")
        page.dispatch_event("#sPct", "change")
        page.click("#fab")
        page.fill("#eAmt", "100")
        ok(N(page.text_content("#eD")) == "19 679" and N(page.text_content("#ePD")) == "30", "nouvelle répartition 30 % appliquée à la saisie")
        page.click("#dEntry [data-close]")
        page.fill("#sPct", "20")
        page.dispatch_event("#sPct", "change")

        # --- persistance et hors connexion ---
        page.evaluate("location.hash = '#accueil'")
        page.reload()
        page.wait_for_selector("#totX")
        page.wait_for_timeout(400)
        ok(N(page.text_content("#totX")) == "1 311 915", "données conservées après rechargement")
        ctx.set_offline(True)
        page.reload()
        page.wait_for_selector("#totX")
        page.wait_for_timeout(400)
        ok(N(page.text_content("#totX")) == "1 311 915", "l'app s'ouvre hors connexion avec ses données")
        ctx.set_offline(False)

        # --- installable ? ---
        cdp = ctx.new_cdp_session(page)
        inst = cdp.send("Page.getInstallabilityErrors")
        ok(not inst.get("installabilityErrors"), f"installable (erreurs : {inst.get('installabilityErrors')})")
        man = cdp.send("Page.getAppManifest")
        ok(not man.get("errors"), f"manifeste valide ({man.get('errors')})")

        # --- notification de test (permission accordée) ---
        page.click("a[data-tab=reglages]")
        ok(N(page.text_content("#nState")) == "Notifications activées sur cet appareil.", "état des notifications")
        page.click("#nTest")
        page.wait_for_selector("#dAlarm[open]")
        page.click("#aOk")
        no_overflow(page, "390 px")
        ctx.close()

        # --- thème sombre, petit écran 360 px ---
        for scheme, w in (("dark", 360), ("light", 360)):
            c2 = b.new_context(viewport={"width": w, "height": 780}, device_scale_factor=2, is_mobile=True, has_touch=True,
                               locale="fr-FR", timezone_id="Europe/Moscow", color_scheme=scheme)
            p2 = c2.new_page()
            watch(p2, f"{scheme}-{w}")
            p2.goto(URL)
            p2.wait_for_selector("#totX")
            p2.click("a[data-tab=reglages]")
            p2.set_input_files("#bkImp", str(backup))
            p2.wait_for_selector("#dConfirm[open]")
            p2.click("#cOk")
            closed(p2, "#dConfirm")
            p2.click("a[data-tab=accueil]")
            p2.wait_for_timeout(900)
            p2.screenshot(path=SHOTS / f"20-{scheme}-{w}-accueil.png")
            p2.click("a[data-tab=objectifs]")
            p2.wait_for_timeout(900)
            p2.screenshot(path=SHOTS / f"21-{scheme}-{w}-objectifs.png", full_page=True)
            p2.click("#fab")
            p2.fill("#eAmt", "2500")
            p2.wait_for_timeout(300)
            p2.screenshot(path=SHOTS / f"22-{scheme}-{w}-saisie.png")
            p2.click("#dEntry [data-close]")
            no_overflow(p2, f"{scheme} {w} px")
            c2.close()
        b.close()
finally:
    srv.terminate()

csp = [e for e in errors if "Content Security Policy" in e or "Refused" in e]
print("\n--- console ---")
for e in errors:
    print(e)
ok(not csp, f"aucune violation CSP ({len(csp)})")
ok(not [e for e in errors if "pageerror" in e], "aucune erreur JavaScript")
print(f"\n{len(fails)} échec(s)")
sys.exit(1 if fails else 0)
