"""Construit le site de Tirelire (fichiers versionnés par empreinte).

  python3 tools/build.py --out docs      # dossier publié par GitHub Pages
  python3 tools/build.py --zip           # dist/ + tirelire.zip
"""
import argparse
import hashlib
import json
import pathlib
import shutil
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "src"

HEADERS = """/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' https://xbttbpwzsjdyjfuqmpxz.supabase.co https://open.er-api.com https://cdn.jsdelivr.net; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
  Cross-Origin-Opener-Policy: same-origin
  X-Frame-Options: DENY
/
  Cache-Control: no-cache
/index.html
  Cache-Control: no-cache
/sw.js
  Cache-Control: no-cache
/manifest.webmanifest
  Content-Type: application/manifest+json; charset=utf-8
  Cache-Control: no-cache
/fonts/*
  Cache-Control: public, max-age=31536000, immutable
/icons/*
  Cache-Control: public, max-age=604800
"""


def main(out: str = "dist", make_zip: bool = False) -> str:
    DIST = ROOT / out
    h = hashlib.sha256()
    for p in sorted(SRC.rglob("*")):
        if p.is_file():
            h.update(p.relative_to(SRC).as_posix().encode())
            h.update(p.read_bytes())
    version = h.hexdigest()[:10]

    # Domaine personnalisé : GitHub Pages écrit docs/CNAME, on le garde d'une construction à l'autre.
    cname = (DIST / "CNAME").read_text("utf-8") if (DIST / "CNAME").is_file() else None
    shutil.rmtree(DIST, ignore_errors=True)
    shutil.copytree(SRC, DIST)
    if cname:
        (DIST / "CNAME").write_text(cname, "utf-8")
    for name in ("index.html", "sw.js"):
        p = DIST / name
        p.write_text(p.read_text("utf-8").replace("__V__", version), "utf-8")
    for p in DIST.rglob("*"):
        if p.suffix in {".html", ".js", ".css", ".webmanifest"} and "__V__" in p.read_text("utf-8"):
            raise SystemExit(f"__V__ restant dans {p}")
    json.loads((DIST / "manifest.webmanifest").read_text("utf-8"))  # le manifeste doit être du JSON valide
    (DIST / "_headers").write_text(HEADERS, "utf-8")
    (DIST / ".nojekyll").write_text("", "utf-8")          # GitHub Pages : servir les fichiers tels quels
    if make_zip:
        with zipfile.ZipFile(ROOT / "tirelire.zip", "w", zipfile.ZIP_DEFLATED) as z:
            for p in sorted(DIST.rglob("*")):
                if p.is_file():
                    z.write(p, pathlib.Path("tirelire") / p.relative_to(DIST))
    return version


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="dist", help="dossier de sortie (docs pour GitHub Pages)")
    ap.add_argument("--zip", action="store_true", help="créer aussi tirelire.zip")
    a = ap.parse_args()
    print(main(a.out, a.zip))
