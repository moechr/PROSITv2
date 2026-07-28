/**
 * Kein SSR: alle Bildschirme hängen an Daten, die erst per fetch vom Server
 * kommen (catalog.init(), Bestellstatus-Polling) — SSR liefert dafür beim
 * ersten Request immer nur den leeren Ausgangszustand (onMount läuft nicht
 * server-seitig), sichtbar z. B. als rohe UUID statt Stationsname, bevor
 * die Hydration nachzieht. Passt ohnehin besser zum PWA-App-Shell-Modell
 * (Ebene 1): rein clientseitig gerendert, kein SEO-Bedarf für ein
 * Kiosk-/Handy-Tool im lokalen Netz.
 */
export const ssr = false;
