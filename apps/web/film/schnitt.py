"""Schneidet aus dem Rohmaterial von film/aufnahme.mts die GIFs fürs README.

    python film/schnitt.py <rohmaterial> <zielordner>

Drei Schnitte aus EINEM Dreh, alle auf derselben Zeitachse:
  zusammenspiel.gif  Handy und Ausgabe nebeneinander (der Blickfang oben)
  bedienung.gif      nur das Handy
  ausgabe.gif        nur die Ausgabe, ab dem Moment, in dem dort etwas passiert

Nur Pillow, kein ffmpeg. GIF statt Video, weil GitHub GIFs aus dem Repo im
README direkt abspielt, MP4-Dateien aus dem Repo dagegen nicht.
"""

import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROH = Path(sys.argv[1] if len(sys.argv) > 1 else "film/rohmaterial")
ZIEL = Path(sys.argv[2] if len(sys.argv) > 2 else "../../docs/film")
ZIEL.mkdir(parents=True, exist_ok=True)

FPS = 15
AKZENT = (43, 58, 103)  # --color-accent
HINTERGRUND = (232, 236, 246)
RAHMEN = (24, 27, 36)
TEXT_HELL = (255, 255, 255)

d = json.loads((ROH / "drehbuch.json").read_text(encoding="utf-8"))
ENDE = d["ende"]


def schrift(groesse, fett=True):
    for name in (["segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf"] if fett else ["segoeui.ttf", "arial.ttf", "DejaVuSans.ttf"]):
        try:
            return ImageFont.truetype(name, groesse)
        except OSError:
            continue
    return ImageFont.load_default()


_cache = {}


def bild(geraet, t):
    """Das zuletzt vor t angekommene Bild dieses Geräts."""
    liste = d[geraet]
    datei = liste[0]["datei"]
    for b in liste:
        if b["t"] <= t:
            datei = b["datei"]
        else:
            break
    if datei not in _cache:
        if len(_cache) > 64:
            _cache.clear()
        _cache[datei] = Image.open(ROH / datei).convert("RGB")
    return _cache[datei]


def untertitel(geraete, t):
    """Aktueller Untertitel (Nummer, Text) für die betrachteten Geräte."""
    passend = [k for k in d["kapitel"] if k["geraet"] in geraete or k["geraet"] == "beide"]
    # Vor dem ersten Abschnitt schon dessen Titel zeigen statt einer leeren Leiste.
    aktuell, nr = (passend[0], 1) if passend else (None, 0)
    for i, k in enumerate(passend):
        if k["t"] <= t:
            aktuell, nr = k, i + 1
    return (nr, aktuell["text"]) if aktuell else (0, "")


def handy_rahmen(inhalt, skala):
    """Schlichter Handy-Rahmen um den Bildschirm."""
    w, h = int(inhalt.width * skala), int(inhalt.height * skala)
    rand = max(8, int(14 * skala))
    rahmen = Image.new("RGBA", (w + 2 * rand, h + 2 * rand), (0, 0, 0, 0))
    z = ImageDraw.Draw(rahmen)
    z.rounded_rectangle([0, 0, rahmen.width - 1, rahmen.height - 1], radius=int(46 * skala), fill=RAHMEN)
    maske = Image.new("L", (w, h), 0)
    ImageDraw.Draw(maske).rounded_rectangle([0, 0, w - 1, h - 1], radius=int(34 * skala), fill=255)
    rahmen.paste(inhalt.resize((w, h), Image.LANCZOS), (rand, rand), maske)
    return rahmen


def tablet_rahmen(inhalt, skala):
    w, h = int(inhalt.width * skala), int(inhalt.height * skala)
    rand = max(10, int(18 * skala))
    rahmen = Image.new("RGBA", (w + 2 * rand, h + 2 * rand), (0, 0, 0, 0))
    z = ImageDraw.Draw(rahmen)
    z.rounded_rectangle([0, 0, rahmen.width - 1, rahmen.height - 1], radius=int(28 * skala), fill=RAHMEN)
    maske = Image.new("L", (w, h), 0)
    ImageDraw.Draw(maske).rounded_rectangle([0, 0, w - 1, h - 1], radius=int(10 * skala), fill=255)
    rahmen.paste(inhalt.resize((w, h), Image.LANCZOS), (rand, rand), maske)
    return rahmen


def beschriftung(z, x, y, text, groesse=17):
    z.text((x, y), text, font=schrift(groesse, fett=False), fill=(90, 98, 120), anchor="mm")


def untertitel_leiste(bild_, nr, text, hoehe):
    z = ImageDraw.Draw(bild_)
    z.rectangle([0, 0, bild_.width, hoehe], fill=AKZENT)
    if not text:
        return
    f = schrift(int(hoehe * 0.42))
    marke = f"{nr}" if nr else ""
    breite = z.textlength(text, font=f)
    kreis = int(hoehe * 0.56)
    gesamt = breite + (kreis + 14 if marke else 0)
    x0 = (bild_.width - gesamt) / 2
    if marke:
        cy = hoehe / 2
        z.ellipse([x0, cy - kreis / 2, x0 + kreis, cy + kreis / 2], fill=TEXT_HELL)
        z.text((x0 + kreis / 2, cy), marke, font=schrift(int(kreis * 0.62)), fill=AKZENT, anchor="mm")
        x0 += kreis + 14
    z.text((x0, hoehe / 2), text, font=f, fill=TEXT_HELL, anchor="lm")


def zusammenspiel(t):
    W, H, LEISTE = 1120, 720, 56
    c = Image.new("RGB", (W, H), HINTERGRUND)
    h = handy_rahmen(bild("bedienung", t), 0.76)
    a = tablet_rahmen(bild("ausgabe", t), 0.72)
    luecke = 40
    x0 = (W - h.width - a.width - luecke) // 2
    y_mitte = LEISTE + (H - LEISTE - 26) // 2
    c.paste(h, (x0, y_mitte - h.height // 2 + 4), h)
    ax = x0 + h.width + luecke
    c.paste(a, (ax, y_mitte - a.height // 2 + 4), a)
    z = ImageDraw.Draw(c)
    beschriftung(z, x0 + h.width // 2, H - 16, "Bedienung · Handy")
    beschriftung(z, ax + a.width // 2, H - 16, "Ausgabe · Theke")
    nr, text = untertitel(("bedienung", "ausgabe"), t)
    untertitel_leiste(c, nr, text, LEISTE)
    return c


def nur_bedienung(t):
    W, H, LEISTE = 470, 820, 52
    c = Image.new("RGB", (W, H), HINTERGRUND)
    h = handy_rahmen(bild("bedienung", t), 0.92)
    c.paste(h, ((W - h.width) // 2, LEISTE + (H - LEISTE - h.height) // 2), h)
    nr, text = untertitel(("bedienung",), t)
    untertitel_leiste(c, nr, text, LEISTE)
    return c


def nur_ausgabe(t):
    W, H, LEISTE = 860, 720, 52
    c = Image.new("RGB", (W, H), HINTERGRUND)
    a = tablet_rahmen(bild("ausgabe", t), 0.84)
    c.paste(a, ((W - a.width) // 2, LEISTE + (H - LEISTE - a.height) // 2), a)
    nr, text = untertitel(("ausgabe",), t)
    untertitel_leiste(c, nr, text, LEISTE)
    return c


def kapitel_zeit(text):
    return next(k["t"] for k in d["kapitel"] if k["text"].startswith(text))


def schneide(name, maler, start, ende, farben=255):
    """Bild für Bild rendern, gleiche Folgebilder zusammenfassen, als GIF speichern."""
    bilder, dauern = [], []
    schritt = 1000 / FPS
    t = start
    letztes = None
    while t <= ende:
        b = maler(t)
        roh = b.tobytes()
        if letztes is not None and roh == letztes:
            dauern[-1] += schritt
        else:
            bilder.append(b)
            dauern.append(schritt)
            letztes = roh
        t += schritt
    dauern[-1] += 2500  # Am Ende kurz stehen lassen, bevor es von vorn beginnt.
    # Eine gemeinsame Palette für alle Bilder: kein Farbflackern zwischen den
    # Bildern und deutlich kleinere Dateien als je Bild eine eigene.
    # Viele Musterbilder, sonst fallen kleine Farbflächen (grüner
    # Verbindungspunkt, "fertig"-Chip) aus der Palette und werden grau.
    muster = sorted({int(i * (len(bilder) - 1) / 11) for i in range(12)})
    probe = Image.new("RGB", (bilder[0].width, bilder[0].height * len(muster)))
    for i, k in enumerate(muster):
        probe.paste(bilder[k], (0, i * bilder[0].height))
    palette = probe.quantize(colors=farben, method=Image.Quantize.FASTOCTREE)
    gif = [b.quantize(palette=palette, dither=Image.Dither.NONE) for b in bilder]
    ziel = ZIEL / name
    gif[0].save(ziel, save_all=True, append_images=gif[1:], duration=[int(x) for x in dauern], loop=0, optimize=True, disposal=1)
    print(f"{ziel}: {len(gif)} Bilder, {sum(dauern) / 1000:.1f} s, {ziel.stat().st_size / 1e6:.1f} MB")


erstes = d["kapitel"][0]["t"] - 1200
schneide("zusammenspiel.gif", zusammenspiel, erstes, ENDE)
schneide("bedienung.gif", nur_bedienung, erstes, ENDE)
schneide("ausgabe.gif", nur_ausgabe, kapitel_zeit("Bon prüfen") + 1500, kapitel_zeit("Status am Tisch") + 1500)

# Standbild für Stellen, an denen kein GIF passt (z. B. Social-Preview).
zusammenspiel(kapitel_zeit("Gleich kassieren") + 1800).save(ZIEL / "zusammenspiel.png")
