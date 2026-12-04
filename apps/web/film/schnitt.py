"""Schneidet aus dem Rohmaterial von film/aufnahme.mts die GIFs fürs README.

    python film/schnitt.py <rohmaterial> <zielordner> [nur ...]

<rohmaterial> enthält je Szene einen Ordner (zusammenspiel/, festbetrieb/).
Daraus entstehen, alle Geräte einer Szene auf derselben Zeitachse:
  zusammenspiel.gif  Handy, Theke und Thekendrucker nebeneinander (Blickfang oben)
  bedienung.gif      nur das Handy
  ausgabe.gif        Theke mit Drucker, ab dem Moment, in dem dort etwas passiert
  festbetrieb.gif    zwei Bedienungen, drei Stationen, drei Drucker
  zusammenspiel.png, festbetrieb.png  Standbilder

Die Bons auf dem Papier sind keine Attrappe: film/druckagent.mts hat sie mit
dem Bon-Renderer des Servers erzeugt, Zeile für Zeile, wie sie ein echter
Drucker ausgäbe. Nur Pillow, kein ffmpeg. GIF statt Video, weil GitHub GIFs
aus dem Repo im README direkt abspielt, MP4-Dateien aus dem Repo dagegen nicht.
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
BESCHRIFTUNG = (90, 98, 120)
PAPIER = (253, 252, 248)
DRUCK = (30, 30, 34)

_schriften = {}


def schrift(groesse, art="fett"):
    namen = {
        "fett": ["segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf"],
        "normal": ["segoeui.ttf", "arial.ttf", "DejaVuSans.ttf"],
        "mono": ["consola.ttf", "cour.ttf", "DejaVuSansMono.ttf"],
        "mono_fett": ["consolab.ttf", "courbd.ttf", "DejaVuSansMono-Bold.ttf"],
    }[art]
    schluessel = (groesse, art)
    if schluessel not in _schriften:
        for name in namen:
            try:
                _schriften[schluessel] = ImageFont.truetype(name, groesse)
                break
            except OSError:
                continue
        else:
            _schriften[schluessel] = ImageFont.load_default()
    return _schriften[schluessel]


def bon_bild(bon, s):
    """Ein Bon als Papierstück, aus den Zeilen des Server-Renderers."""
    f = max(7, round(11 * s))
    zeichen = schrift(f, "mono").getlength("M")
    rand = round(8 * s)
    breite = round(bon["zeilenbreite"] * zeichen + 2 * rand)
    zeilen = list(bon["zeilen"])
    # Der Renderer hängt Leerzeilen für den Abriss an -- auf dem Bild reicht eine.
    while len(zeilen) > 1 and zeilen[-1]["art"] == "leer" and zeilen[-2]["art"] == "leer":
        zeilen.pop()
    # Ein Baustein kann mehrere Zeilen tragen (Artikel mit Zutaten, Liste auf
    # dem Sammelzettel) -- jede Teilzeile bekommt ihre eigene Höhe. "hoch"
    # (nurHoch) wächst nur in der Höhe: in Grundbreite gesetzt und gestreckt,
    # genau wie der Drucker es tut. Schrift B ist schmaler und kleiner.
    def teilzeilen(z):
        return z["text"].split("\n") if z["art"] == "text" else [z["text"]]

    def zeilenhoehe(z):
        if z["art"] != "text":
            return round(f * 1.25)
        basis = f * 0.8 if z.get("schrift") == "b" else f
        return round(basis * 1.25 * z.get("groesse", 1))

    hoehen = [zeilenhoehe(z) * len(teilzeilen(z)) for z in zeilen]
    hoehe = sum(hoehen) + 2 * rand + round(10 * s)
    b = Image.new("RGB", (breite, hoehe), PAPIER)
    zeichnen = ImageDraw.Draw(b)
    y = rand
    for z, h in zip(zeilen, hoehen):
        if z["art"] == "linie":
            mitte = y + h // 2
            zeichnen.line([rand, mitte, breite - rand, mitte], fill=(150, 150, 150), width=1)
        elif z["art"] in ("text", "qr", "barcode"):
            g = z.get("groesse", 1)
            hoch = bool(z.get("nurHoch"))
            basis = f * 0.8 if z.get("schrift") == "b" else f
            fs = schrift(round(basis * (1 if hoch else g)), "mono_fett" if z.get("fett") else "mono")
            zh = zeilenhoehe(z)
            invers = bool(z.get("invers"))
            for i, text in enumerate(teilzeilen(z)):
                ty = y + i * zh
                w = fs.getlength(text)
                if z.get("ausrichtung") == "center":
                    x = (breite - w) / 2
                elif z.get("ausrichtung") == "right":
                    x = breite - rand - w
                else:
                    x = rand
                if invers:
                    zeichnen.rectangle([rand, ty, breite - rand, ty + zh - 1], fill=DRUCK)
                farbe = PAPIER if invers else DRUCK
                if hoch and g > 1:
                    # In voller Größe zeichnen und in der Breite auf Grundbreite
                    # stauchen -- mit Glättung, damit die Schrift auch klein im
                    # Film lesbar bleibt (gestreckt sah sie pixelig aus).
                    gross = schrift(round(basis * g), "mono_fett" if z.get("fett") else "mono")
                    stueck = Image.new("RGB", (breite * g, zh), DRUCK if invers else PAPIER)
                    ImageDraw.Draw(stueck).text((x * g, 0), text, font=gross, fill=farbe)
                    stueck = stueck.resize((breite, zh), Image.LANCZOS)
                    if invers:
                        b.paste(stueck.crop((rand, 0, breite - rand, zh)), (rand, ty))
                    else:
                        b.paste(stueck.crop((0, 0, breite, zh)), (0, ty))
                else:
                    zeichnen.text((x, ty), text, font=fs, fill=farbe)
        y += h
    # Abrisskante: gezackt, damit man zwei Bons auseinanderhält.
    zacke = max(3, round(4 * s))
    for x in range(0, breite, zacke * 2):
        zeichnen.polygon([(x, hoehe), (x + zacke, hoehe - zacke), (x + 2 * zacke, hoehe)], fill=HINTERGRUND)
    return b


class Szene:
    def __init__(self, ordner):
        self.ordner = ordner
        self.d = json.loads((ordner / "drehbuch.json").read_text(encoding="utf-8"))
        self.ende = self.d["ende"]
        self._cache = {}
        self._streifen = {}

    def bild(self, geraet, t):
        """Das zuletzt vor t angekommene Bild dieses Geräts."""
        liste = self.d["geraete"][geraet]
        datei = liste[0]["datei"]
        for b in liste:
            if b["t"] <= t:
                datei = b["datei"]
            else:
                break
        if datei not in self._cache:
            if len(self._cache) > 96:
                self._cache.clear()
            self._cache[datei] = Image.open(self.ordner / datei).convert("RGB")
        return self._cache[datei]

    def untertitel(self, geraete, t):
        """Aktueller Untertitel (Nummer, Text) für die betrachteten Geräte."""
        passend = [k for k in self.d["kapitel"] if set(k["geraete"]) & set(geraete)]
        # Vor dem ersten Abschnitt schon dessen Titel zeigen statt einer leeren Leiste.
        aktuell, nr = (passend[0], 1) if passend else (None, 0)
        for i, k in enumerate(passend):
            if k["t"] <= t:
                aktuell, nr = k, i + 1
        return (nr, aktuell["text"]) if aktuell else (0, "")

    def kapitel_zeit(self, anfang):
        return next(k["t"] for k in self.d["kapitel"] if k["text"].startswith(anfang))

    def streifen(self, druckername, s):
        """Alle Bons dieses Druckers als ein Papierstreifen, in Druckreihenfolge.

        Liefert (Bild, [(start_ms, ende_ms, y_von, y_bis)]): wann welcher
        Abschnitt des Streifens aus dem Drucker kommt.
        """
        schluessel = (druckername, s)
        if schluessel in self._streifen:
            return self._streifen[schluessel]
        bons = sorted((b for b in self.d["bons"] if b["drucker"] == druckername), key=lambda b: b["t"])
        bilder = [bon_bild(b, s) for b in bons]
        if not bilder:
            self._streifen[schluessel] = (None, [])
            return self._streifen[schluessel]
        streifen = Image.new("RGB", (bilder[0].width, sum(b.height for b in bilder)), PAPIER)
        abschnitte, y, frei_ab = [], 0, 0
        # Gedruckt wird mit sichtbarem Vorschub statt auf einen Schlag -- und
        # nie zwei Bons gleichzeitig: der nächste beginnt, wenn der vorige
        # draußen ist, wie bei einem echten Drucker.
        tempo = 260 * s  # Pixel pro Sekunde
        for bon, b in zip(bons, bilder):
            streifen.paste(b, (0, y))
            start = max(bon["t"], frei_ab)
            ende = start + b.height / tempo * 1000
            abschnitte.append((start, ende, y, y + b.height))
            y += b.height
            frei_ab = ende
        self._streifen[schluessel] = (streifen, abschnitte)
        return self._streifen[schluessel]

    def ausgegeben(self, druckername, s, t):
        """Wie viele Pixel Papier zum Zeitpunkt t schon aus dem Drucker sind."""
        _, abschnitte = self.streifen(druckername, s)
        laenge = 0
        for start, ende, y0, y1 in abschnitte:
            if t >= ende:
                laenge = y1
            elif t > start:
                laenge = y0 + (y1 - y0) * (t - start) / (ende - start)
        return int(laenge)

    def druckt(self, druckername, s, t):
        _, abschnitte = self.streifen(druckername, s)
        return any(start <= t < ende for start, ende, _, _ in abschnitte)


def drucker_zeichnen(c, szene, druckername, s, t, x, y_boden, max_papier, unterschrift=None):
    """Bondrucker, unten bei y_boden; das Papier kommt oben heraus und wächst nach oben."""
    streifen, _ = szene.streifen(druckername, s)
    papier_breite = streifen.width if streifen else round(32 * schrift(max(7, round(11 * s)), "mono").getlength("M") + 16 * s)
    gehaeuse_b = papier_breite + round(44 * s)
    gehaeuse_h = round(78 * s)
    gx, gy = x, y_boden - gehaeuse_h
    schlitz_y = gy + round(12 * s)
    z = ImageDraw.Draw(c)

    laenge = szene.ausgegeben(druckername, s, t) if streifen else 0
    if laenge > 0:
        sichtbar = min(laenge, max_papier)
        stueck = streifen.crop((0, laenge - sichtbar, papier_breite, laenge))
        px = gx + (gehaeuse_b - papier_breite) // 2
        py = schlitz_y - sichtbar
        # Der Schatten erst, wenn mehr als sein Versatz heraussteht -- bei den
        # ersten Pixeln Papier wäre das Rechteck sonst verkehrt herum.
        if sichtbar > 3:
            z.rectangle([px + 3, py + 3, px + papier_breite + 3, schlitz_y], fill=(205, 210, 224))
        c.paste(stueck, (px, py))
        if laenge > max_papier:
            # Läuft oben aus dem Bild: weich ausblenden statt hart abschneiden.
            blende = round(28 * s)
            for i in range(blende):
                a = 1 - i / blende
                farbe = tuple(round(HINTERGRUND[k] * a + PAPIER[k] * (1 - a)) for k in range(3))
                z.line([px, py + i, px + papier_breite + 3, py + i], fill=farbe)

    # Gehäuse mit hellerer Oberseite und Papierschlitz.
    z.rounded_rectangle([gx, gy, gx + gehaeuse_b, y_boden], radius=round(14 * s), fill=(46, 50, 62))
    z.rounded_rectangle([gx, gy, gx + gehaeuse_b, gy + round(26 * s)], radius=round(14 * s), fill=(62, 67, 82))
    z.rectangle([gx, gy + round(14 * s), gx + gehaeuse_b, gy + round(26 * s)], fill=(62, 67, 82))
    schlitz_x0 = gx + (gehaeuse_b - papier_breite) // 2 - round(4 * s)
    z.rounded_rectangle(
        [schlitz_x0, schlitz_y - round(3 * s), schlitz_x0 + papier_breite + round(8 * s), schlitz_y + round(3 * s)],
        radius=round(3 * s),
        fill=(16, 18, 24),
    )
    # Betriebsleuchte: grün, beim Drucken heller.
    led = (120, 230, 140) if szene.druckt(druckername, s, t) else (52, 168, 83)
    r = max(3, round(5 * s))
    lx, ly = gx + gehaeuse_b - round(22 * s), y_boden - round(22 * s)
    z.ellipse([lx - r, ly - r, lx + r, ly + r], fill=led)
    if unterschrift:
        z.text(
            (gx + gehaeuse_b / 2, y_boden + round(18 * s)),
            unterschrift,
            font=schrift(max(12, round(16 * s)), "normal"),
            fill=BESCHRIFTUNG,
            anchor="mm",
        )
    return gehaeuse_b


# -------------------------------------------------------------- Gerätrahmen


def handy_rahmen(inhalt, skala):
    """Schlichter Handy-Rahmen um den Bildschirm."""
    w, h = int(inhalt.width * skala), int(inhalt.height * skala)
    rand = max(6, int(14 * skala))
    rahmen = Image.new("RGBA", (w + 2 * rand, h + 2 * rand), (0, 0, 0, 0))
    z = ImageDraw.Draw(rahmen)
    z.rounded_rectangle([0, 0, rahmen.width - 1, rahmen.height - 1], radius=int(46 * skala), fill=RAHMEN)
    maske = Image.new("L", (w, h), 0)
    ImageDraw.Draw(maske).rounded_rectangle([0, 0, w - 1, h - 1], radius=int(34 * skala), fill=255)
    rahmen.paste(inhalt.resize((w, h), Image.LANCZOS), (rand, rand), maske)
    return rahmen


def tablet_rahmen(inhalt, skala):
    w, h = int(inhalt.width * skala), int(inhalt.height * skala)
    rand = max(8, int(18 * skala))
    rahmen = Image.new("RGBA", (w + 2 * rand, h + 2 * rand), (0, 0, 0, 0))
    z = ImageDraw.Draw(rahmen)
    z.rounded_rectangle([0, 0, rahmen.width - 1, rahmen.height - 1], radius=int(28 * skala), fill=RAHMEN)
    maske = Image.new("L", (w, h), 0)
    ImageDraw.Draw(maske).rounded_rectangle([0, 0, w - 1, h - 1], radius=int(10 * skala), fill=255)
    rahmen.paste(inhalt.resize((w, h), Image.LANCZOS), (rand, rand), maske)
    return rahmen


def beschriftung(z, x, y, text, groesse=17):
    z.text((x, y), text, font=schrift(groesse, "normal"), fill=BESCHRIFTUNG, anchor="mm")


def untertitel_leiste(bild_, nr, text, hoehe):
    z = ImageDraw.Draw(bild_)
    z.rectangle([0, 0, bild_.width, hoehe], fill=AKZENT)
    if not text:
        return
    f = schrift(int(hoehe * 0.42))
    breite = z.textlength(text, font=f)
    kreis = int(hoehe * 0.56)
    gesamt = breite + (kreis + 14 if nr else 0)
    x0 = (bild_.width - gesamt) / 2
    if nr:
        cy = hoehe / 2
        z.ellipse([x0, cy - kreis / 2, x0 + kreis, cy + kreis / 2], fill=TEXT_HELL)
        z.text((x0 + kreis / 2, cy), str(nr), font=schrift(int(kreis * 0.62)), fill=AKZENT, anchor="mm")
        x0 += kreis + 14
    z.text((x0, hoehe / 2), text, font=f, fill=TEXT_HELL, anchor="lm")


# ------------------------------------------------------------------ Schnitte


def zusammenspiel(sz):
    def maler(t):
        W, H, LEISTE = 1400, 720, 56
        c = Image.new("RGB", (W, H), HINTERGRUND)
        h = handy_rahmen(sz.bild("bedienung", t), 0.76)
        a = tablet_rahmen(sz.bild("ausgabe", t), 0.72)
        drucker_b = 262
        luecke = 34
        x0 = (W - h.width - a.width - drucker_b - 2 * luecke) // 2
        y_mitte = LEISTE + (H - LEISTE - 26) // 2
        c.paste(h, (x0, y_mitte - h.height // 2 + 4), h)
        ax = x0 + h.width + luecke
        ay = y_mitte - a.height // 2 + 4
        c.paste(a, (ax, ay), a)
        dx = ax + a.width + luecke
        breite = drucker_zeichnen(c, sz, sz.d["drucker"]["Theke"], 1.0, t, dx, ay + a.height, a.height - 100)
        z = ImageDraw.Draw(c)
        beschriftung(z, x0 + h.width // 2, H - 16, "Bedienung · Handy")
        beschriftung(z, ax + a.width // 2, H - 16, "Ausgabe · Theke")
        beschriftung(z, dx + breite // 2, H - 16, "Thekendrucker")
        nr, text = sz.untertitel(["bedienung", "ausgabe"], t)
        untertitel_leiste(c, nr, text, LEISTE)
        return c

    return maler


def nur_bedienung(sz):
    def maler(t):
        W, H, LEISTE = 470, 820, 52
        c = Image.new("RGB", (W, H), HINTERGRUND)
        h = handy_rahmen(sz.bild("bedienung", t), 0.92)
        c.paste(h, ((W - h.width) // 2, LEISTE + (H - LEISTE - h.height) // 2), h)
        nr, text = sz.untertitel(["bedienung"], t)
        untertitel_leiste(c, nr, text, LEISTE)
        return c

    return maler


def nur_ausgabe(sz):
    def maler(t):
        W, H, LEISTE = 1040, 680, 52
        c = Image.new("RGB", (W, H), HINTERGRUND)
        a = tablet_rahmen(sz.bild("ausgabe", t), 0.76)
        drucker_b = 250
        x0 = (W - a.width - drucker_b - 30) // 2
        ay = LEISTE + (H - LEISTE - a.height) // 2
        c.paste(a, (x0, ay), a)
        drucker_zeichnen(c, sz, sz.d["drucker"]["Theke"], 0.95, t, x0 + a.width + 30, ay + a.height, a.height - 90)
        nr, text = sz.untertitel(["ausgabe"], t)
        untertitel_leiste(c, nr, text, LEISTE)
        return c

    return maler


def festbetrieb(sz):
    stationen = [("theke", "Theke"), ("kueche", "Küche"), ("pizza", "Pizza-Ofen")]
    handys = [("anna", "Anna · Festzelt"), ("hermine", "Hermine · Biergarten")]

    def maler(t):
        W, H, LEISTE = 1160, 860, 56
        c = Image.new("RGB", (W, H), HINTERGRUND)
        z = ImageDraw.Draw(c)
        # Links die beiden Bedienungen, rechts je Zeile Station + Drucker.
        hx = 28
        for name, titel in handys:
            h = handy_rahmen(sz.bild(name, t), 0.64)
            hy = LEISTE + (H - LEISTE - h.height - 30) // 2
            c.paste(h, (hx, hy), h)
            beschriftung(z, hx + h.width // 2, hy + h.height + 18, titel, 15)
            hx += h.width + 18
        reihe_h = (H - LEISTE - 12) // 3
        sx = hx + 22
        for i, (name, station) in enumerate(stationen):
            oben = LEISTE + 8 + i * reihe_h
            a = tablet_rahmen(sz.bild(name, t), 0.4)
            ay = oben + (reihe_h - a.height) // 2 - 8
            c.paste(a, (sx, ay), a)
            beschriftung(z, sx + a.width // 2, ay + a.height + 13, station, 14)
            druckername = sz.d["drucker"][station]
            drucker_zeichnen(c, sz, druckername, 0.62, t, sx + a.width + 26, ay + a.height, a.height - 46, druckername)
        nr, text = sz.untertitel([n for n, _ in handys] + [n for n, _ in stationen], t)
        untertitel_leiste(c, nr, text, LEISTE)
        return c

    return maler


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
    # Bildern und deutlich kleinere Dateien als je Bild eine eigene. Viele
    # Musterbilder, sonst fallen kleine Farbflächen (grüner Verbindungspunkt,
    # "fertig"-Chip) aus der Palette und werden grau.
    muster = sorted({int(i * (len(bilder) - 1) / 11) for i in range(12)})
    probe = Image.new("RGB", (bilder[0].width, bilder[0].height * len(muster)))
    for i, k in enumerate(muster):
        probe.paste(bilder[k], (0, i * bilder[0].height))
    palette = probe.quantize(colors=farben, method=Image.Quantize.FASTOCTREE)
    gif = [b.quantize(palette=palette, dither=Image.Dither.NONE) for b in bilder]
    ziel = ZIEL / name
    gif[0].save(ziel, save_all=True, append_images=gif[1:], duration=[int(x) for x in dauern], loop=0, optimize=True, disposal=1)
    print(f"{ziel}: {len(gif)} Bilder, {sum(dauern) / 1000:.1f} s, {ziel.stat().st_size / 1e6:.1f} MB")


nur = sys.argv[3:]  # optional: nur bestimmte Schnitte, z. B. "festbetrieb"


def gewuenscht(name):
    return not nur or name in nur


if (ROH / "zusammenspiel" / "drehbuch.json").exists():
    sz = Szene(ROH / "zusammenspiel")
    erstes = sz.d["kapitel"][0]["t"] - 1200
    if gewuenscht("zusammenspiel"):
        schneide("zusammenspiel.gif", zusammenspiel(sz), erstes, sz.ende)
        zusammenspiel(sz)(sz.kapitel_zeit("Abhaken") + 2600).save(ZIEL / "zusammenspiel.png")
    if gewuenscht("bedienung"):
        schneide("bedienung.gif", nur_bedienung(sz), erstes, sz.ende)
    if gewuenscht("ausgabe"):
        schneide("ausgabe.gif", nur_ausgabe(sz), sz.kapitel_zeit("Bon prüfen") + 1500, sz.kapitel_zeit("Status am Tisch") + 1500)

if (ROH / "festbetrieb" / "drehbuch.json").exists() and gewuenscht("festbetrieb"):
    fb = Szene(ROH / "festbetrieb")
    schneide("festbetrieb.gif", festbetrieb(fb), fb.d["kapitel"][0]["t"] - 1000, fb.ende)
    festbetrieb(fb)(fb.kapitel_zeit("Abhaken") + 3800).save(ZIEL / "festbetrieb.png")
