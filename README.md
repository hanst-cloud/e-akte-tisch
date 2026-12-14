# RAM-Desk

(früher „E-Akte-Tisch“; seit 14.12.2026 RAM-Desk.)

Die Prozessakte als Tisch: Schriftsätze liegen nebeneinander auf dem Arbeitstisch, Anlagen auf eigenen Anlagentischen
(Büroklammer), Herkunftsfarben (eigene grün, Gegenseite blau, Gericht rot), Lupe, Textmarker, Notizen, Schreibblock
(Terminsmitschrift, Notiz, Schriftsatz als Word-Datei mit Briefkopf und Rubrum), „Mitnehmen“ für den Laptop im Termin.

Läuft lokal (Node 22, keine npm-Pakete; pdf.js und pdf-lib liegen bei), Oberfläche im Browser unter http://127.0.0.1:4811.
Einrichtung auf einem Windows-Rechner: `RAM-Desk einrichten.ps1` (braucht `app\laufzeit\node.exe`).

Akten liegen außerhalb des Programms (Kanzleirechner `R:\Dokumente\Kanzlei\E-Akte-Tisch`, Laptop eigener Ordner mit
Abgleich über das Kanzleinetz, sonst `AKTEN_DIR`) – siehe Kopf von `app/abgleich.mjs`.

Akten und Mandantendaten gehören nicht in dieses Repository.
