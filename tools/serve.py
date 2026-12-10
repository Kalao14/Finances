"""Petit serveur local qui sert dist/ en appliquant le fichier _headers (comme Netlify), pour tester la CSP."""
import functools
import http.server
import pathlib
import sys

DIST = pathlib.Path(sys.argv[1]).resolve()
PORT = int(sys.argv[2])


def parse_headers(text):
    rules, cur = [], None
    for line in text.splitlines():
        if not line.strip():
            continue
        if not line.startswith((" ", "\t")):
            cur = (line.strip(), [])
            rules.append(cur)
        elif cur:
            k, v = line.strip().split(":", 1)
            cur[1].append((k.strip(), v.strip()))
    return rules


RULES = parse_headers((DIST / "_headers").read_text("utf-8"))


def match(pattern, path):
    if pattern.endswith("/*"):
        return path.startswith(pattern[:-1]) or pattern == "/*"
    return path == pattern


class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".webmanifest": "application/manifest+json", ".js": "text/javascript", ".woff2": "font/woff2", ".svg": "image/svg+xml"}

    def end_headers(self):
        path = self.path.split("?", 1)[0]
        seen = {}
        for pat, hs in RULES:
            if match(pat, path):
                for k, v in hs:
                    seen[k] = v
        for k, v in seen.items():
            if k.lower() != "content-type":
                self.send_header(k, v)
        super().end_headers()

    def log_message(self, *a):
        pass


http.server.ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(H, directory=str(DIST))).serve_forever()
