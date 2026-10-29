#!/usr/bin/env python3
"""PROSIT -- HTTP-Teil des Netzboots (infra/pxe, siehe docs/pxe.md).

Liefert /srv/prosit-pxe/http aus: Kernel, Initrd und ISO für den Installer,
die Autoinstall-Daten je Maschine, den Paketspiegel und die Snaps.

Dazu genau eine schreibende Adresse: GET /fertig/<mac>. Die ruft der
Installer am Ende auf (late.sh). Danach ist der Installationseintrag dieser
MAC im GRUB-Menü weg, und das Gerät startet beim nächsten Netzboot von der
Platte statt sich erneut zu installieren. Auf die Boot-Reihenfolge im
UEFI allein ist dafür kein Verlass.
"""
import http.server
import os
import re
import sys

WURZEL = os.environ.get("PXE_HTTP_WURZEL", "/srv/prosit-pxe/http")
PORT = int(os.environ.get("PXE_PORT", "8088"))
MAC = re.compile(r"^[0-9a-f]{2}(:[0-9a-f]{2}){5}$")


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=WURZEL, **kwargs)

    def do_GET(self):
        if self.path.startswith("/fertig/"):
            mac = self.path[len("/fertig/"):].lower()
            if not MAC.match(mac):
                self.send_error(400, "keine MAC-Adresse")
                return
            cfg = os.path.join(WURZEL, "maschinen", mac + ".cfg")
            if os.path.exists(cfg):
                os.replace(cfg, cfg + ".erledigt")
                self.log_message("Installation fertig: %s", mac)
            self.send_response(204)
            self.end_headers()
            return
        super().do_GET()


if __name__ == "__main__":
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    with http.server.ThreadingHTTPServer(("", PORT), Handler) as server:
        print(f"PXE-HTTP auf :{PORT}, Wurzel {WURZEL}", file=sys.stderr, flush=True)
        server.serve_forever()
