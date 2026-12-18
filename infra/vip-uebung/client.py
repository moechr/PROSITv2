"""PROSIT -- Gerät für die VIP-Übung (infra/vip-drill.sh, Befund B1).

Benimmt sich wie ein Handy mit offener Seite: eine dauerhafte HTTP-Verbindung
(keep-alive, wie Chrome) fragt alle 0,5 s nach, eine zweite Schleife baut für
jede Frage eine neue Verbindung auf. Jede Zeile auf stdout:

    <ms seit 1970> <dauer|neu> ok <knoten>
    <ms seit 1970> <dauer|neu> fehler <art>

Die Antwort von traefik/whoami enthält "Hostname: <knoten>".
"""
import http.client
import os
import sys
import threading
import time

VIP = os.environ["VIP"]
PORT = int(os.environ.get("PORT", "443"))
TIMEOUT_S = float(os.environ.get("TIMEOUT_S", "2"))


def jetzt_ms():
    return int(time.time() * 1000)


def sagen(art, text):
    sys.stdout.write(f"{jetzt_ms()} {art} {text}\n")
    sys.stdout.flush()


def fragen(conn):
    conn.request("GET", "/")
    body = conn.getresponse().read().decode(errors="replace")
    for zeile in body.splitlines():
        if zeile.startswith("Hostname:"):
            return zeile.split(":", 1)[1].strip()
    return "unbekannt"


def dauer():
    conn = None
    while True:
        try:
            if conn is None:
                conn = http.client.HTTPConnection(VIP, PORT, timeout=TIMEOUT_S)
            sagen("dauer", "ok " + fragen(conn))
        except Exception as e:  # noqa: BLE001 -- jede Störung zählt
            sagen("dauer", "fehler " + type(e).__name__)
            if conn is not None:
                conn.close()
            conn = None
        time.sleep(0.5)


def neu():
    while True:
        conn = http.client.HTTPConnection(VIP, PORT, timeout=TIMEOUT_S)
        try:
            sagen("neu", "ok " + fragen(conn))
        except Exception as e:  # noqa: BLE001
            sagen("neu", "fehler " + type(e).__name__)
        finally:
            conn.close()
        time.sleep(0.5)


threading.Thread(target=neu, daemon=True).start()
dauer()
