#!/usr/bin/env python3
"""Kleiner HTTP-Proxy auf dem Notebook, damit prosit-a einmal ins Internet kommt.

Im Festnetz hat nur das Notebook Internet. Für spiegel-bauen.sh:

    python tunnel-proxy.py                                  # Notebook, lauscht auf 127.0.0.1:3128
    ssh -R 3128:127.0.0.1:3128 prosit@10.10.10.11           # Notebook, zweites Fenster
    sudo http_proxy=http://127.0.0.1:3128 https_proxy=http://127.0.0.1:3128 \\
        sh /opt/prosit/infra/pxe/spiegel-bauen.sh ...       # prosit-a, in dieser SSH-Sitzung

Kann genau das, was apt braucht: CONNECT für https und einfache Anfragen mit
voller URL für http. Lauscht nur auf localhost; erreichbar ist er von
prosit-a nur durch den SSH-Tunnel.
"""
import asyncio
import sys
from urllib.parse import urlsplit

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 3128


async def pumpen(leser, schreiber):
    try:
        while daten := await leser.read(65536):
            schreiber.write(daten)
            await schreiber.drain()
    except (ConnectionError, asyncio.IncompleteReadError):
        pass
    finally:
        schreiber.close()


async def kunde(leser, schreiber):
    try:
        kopf = await leser.readuntil(b"\r\n\r\n")
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, ConnectionError):
        schreiber.close()
        return
    zeilen = kopf.decode("latin-1").split("\r\n")
    methode, ziel, version = zeilen[0].split(" ", 2)
    try:
        if methode == "CONNECT":
            host, port = ziel.rsplit(":", 1)
            ol, os_ = await asyncio.open_connection(host, int(port))
            schreiber.write(b"HTTP/1.1 200 Connection established\r\n\r\n")
            await schreiber.drain()
        else:
            url = urlsplit(ziel)
            ol, os_ = await asyncio.open_connection(url.hostname, url.port or 80)
            pfad = (url.path or "/") + (f"?{url.query}" if url.query else "")
            rest = [z for z in zeilen[1:] if z and not z.lower().startswith("proxy-")]
            os_.write(f"{methode} {pfad} {version}\r\n".encode("latin-1"))
            os_.write(("\r\n".join(rest) + "\r\n\r\n").encode("latin-1"))
            await os_.drain()
    except OSError as fehler:
        print(f"{methode} {ziel}: {fehler}", flush=True)
        schreiber.write(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
        schreiber.close()
        return
    print(f"{methode} {ziel}", flush=True)
    await asyncio.gather(pumpen(leser, os_), pumpen(ol, schreiber))


async def main():
    server = await asyncio.start_server(kunde, "127.0.0.1", PORT)
    print(f"Proxy auf 127.0.0.1:{PORT}", flush=True)
    async with server:
        await server.serve_forever()


asyncio.run(main())
