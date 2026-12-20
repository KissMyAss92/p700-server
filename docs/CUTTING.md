# Sammeldruck, Zuschnitt und Schnittlinien

Schnittsteuerung mit Raster- und Protokolltests geprüft; der Maintainer hat das
Projekt nach praktischen Drucktests freigegeben. Mechanische Toleranzen hängen
vom Band und Drucker ab.
Bei automatischer Standardlänge wird mindestens die automatisch schneidbare
Länge gewählt. Bewusst fest eingestellte Maße bleiben unverändert.

## Bedienung

1. Etikett im Editor gestalten und mit **＋** hinzufügen. Einträge sind Kopien
   des Entwurfs; spätere Editoränderungen ändern den Stapel nicht.
2. Weitere Etiketten oder CSV-/Nummernserien ergänzen, dann **Stapel** öffnen.
3. Reihenfolge mit ↑/↓ ändern, Kopien einstellen oder Einträge entfernen.
   **Im Editor öffnen** erstellt einen bearbeitbaren Entwurf; zum Ersetzen den
   alten Eintrag entfernen und den geänderten Entwurf hinzufügen.
4. Schnittmodus und Vorschau prüfen. Bei unterschiedlichen Bandbreiten muss ein
   neuer Stapel begonnen werden. Bis 100 Etiketten einschließlich Kopien sind möglich.
5. **Stapel drucken** lädt erst den vollständigen Stapel auf den ESP. Erst nach
   erfolgreicher Prüfsummenprüfung startet der Druck. Vorher wird kein Band bewegt.

Die Sammelliste bleibt auf dem jeweiligen Smartphone/Browser gespeichert, auch
nach App-/Tab-Neustart. Sie ist nicht zwischen mehreren Geräten synchronisiert.
Ein voller Browserspeicher verhindert das Hinzufügen, statt Einträge unbemerkt
zu verlieren. Der ESP hält gestartete Aufträge nur im RAM. Nach einer unklaren
Druckbestätigung wird die Sammelliste gegen versehentlichen Neudruck gesperrt;
Ausgabe/Status prüfen, fertige Einträge entfernen und bewusst wieder freigeben.

## Automatische und feste Länge

- **Automatische Länge + Einzelschnitt:** mindestens 24,5 mm, auf volle
  Druckpunkte aufgerundet (etwa 24,55 mm). Längerer Inhalt vergrößert das
  Etikett. Jede Kopie erhält eine eigene Druckseite und einen automatischen
  Schnitt; es werden keine manuellen Schnittlinien hinzugefügt.
- **Umlauf mit Durchmesser oder Umfang und automatischem Schnitt:** Ab
  Firmware 1.1.15 wächst bei kurzen Etiketten nur das unbedruckte Ende bis
  auf insgesamt 174 Druckpunkte (rund 24,6 mm). Bei 6 mm Durchmesser und
  5 mm Überlappung zeigt die Vorschau dadurch 5,7 mm Überlappung. Das
  eingegebene Maß bleibt gespeichert. Bei bedruckter Überlappung bleibt
  nur die Verlängerung frei. Eine vorgegebene Gesamtlänge oder der manuell
  gewählte Streifenmodus schalten die Verlängerung aus.
- **Feste Länge ab 24,5 mm:** automatischer Einzelschnitt mit unverändertem
  Zielmaß innerhalb der Druckauflösung.
- **Feste Länge unter 24,5 mm:** Zielmaß bleibt erhalten, der Auftrag wird
  ausdrücklich als manueller Streifen angekündigt. In gemischten Stapeln gilt
  dieser Modus für den gesamten Stapel.
- **Manueller Streifen ausdrücklich gewählt:** innere Trennung mit der Schere,
  optionale gestrichelte Linien. Der Drucker schneidet nur die fertigen Streifen.

Ab Firmware 1.1.16 weist der Editor beim Direktdruck unter der Vorschau
und bei druckbereitem Gerät in der Druckleiste auf den manuellen Schnitt hin.
Vier Klemmen mit 5,2 mm Raster bleiben beispielsweise 20,8 mm lang.

Diese Regeln gelten für Einzelaufträge, Kopien, CSV-/Nummernserien und die
Sammelliste gleichermaßen. Der ausgewählte Stapelmodus wird beim Rendern aller
Einträge berücksichtigt; alte Schnittoptionen einzelner Entwürfe widersprechen
so nicht mehr dem endgültigen Stapelmodus.

## Automatischer Zuschnitt

Die Brother-Spezifikation nennt einen kleinen Rand mit Vorschnitt sowie eine
mechanische Mindest-Ausgabelänge. Die Umsetzung nutzt die Druckermodi und
Seitengrenzen, keine frei getakteten „jetzt schneiden“-Befehle während des Drucks.

Im Raster müssen Anfang und Ende jeweils 14 Punkte weiß sein. Diese Bereiche
werden vor der Übertragung herausgenommen; der Drucker fügt die gleichen Ränder
wieder hinzu. Dadurch bleibt die entworfene Länge innerhalb des 180-dpi-Rasters
erhalten. Text und Rahmen halten diese Endbereiche im automatischen Modus frei.
Andere dort vorhandene Druckpunkte werden weiterhin niemals abgeschnitten:
Die Oberfläche fordert dann mehr Innenabstand oder den manuellen Streifenmodus.

Der mechanisch bedingte Anfangsrest bleibt Materialverbrauch, auch wenn er
vom fertigen Etikett abgeschnitten wird. Ein gemeinsamer Mehrseitenauftrag
vermeidet, jedes Etikett als neuen Einzelauftrag mit neuem Beginn zu behandeln.
Eine Millimeter- oder Prozentangabe zur realen Ersparnis wird erst nach Messung
am Drucker gemacht.

## Kurze Etiketten und manuelle Streifen

Liegt mindestens ein Etikett unter der automatischen Mindestlänge, wechselt der
**gesamte Stapel** in den manuellen Streifenmodus. Das wird vor dem Start im
Stapel erklärt. Die Etiketten werden unverändert aneinandergesetzt. Gestrichelte
Linien markieren Anfang, Grenzen und Ende; die Abstände entsprechen den
Etikettenlängen im Raster. Die letzte Linie erhält eine eigene Rasterspalte,
damit der Abstand zur ersten Linie exakt der Summe der Etikettenbreiten entspricht.

Der automatische Schneider trennt die fertigen Streifen ab. Die inneren Grenzen
werden mit der Schere getrennt. Bei langen Stapeln entstehen mehrere Streifen;
aufgeteilt wird nur zwischen Etiketten, nicht mitten durch Text, Codes oder Motive.
Ein einzelnes Etikett für diesen Modus darf inklusive Markierung und Druckerrändern
die maximale Druckerlänge nicht überschreiten (ungefähr 996 mm Entwurfslänge).

Die Linien sind schwarz-weiß und gestrichelt, mit einem Druckpunkt Strichstärke.
Sie liegen innerhalb der druckbaren Bandhöhe. Das Gerät kann die nicht bedruckbaren
Seitenränder des Bandes nicht markieren. In der Stapelansicht lassen sich die
Linien auch ausschalten.

## Wo Linien sinnvoll sind

- Zwischen separaten Etiketten im manuellen Druckstreifen: standardmäßig an.
- Frontplatte, Patchpanel, Verteiler, Klemmleiste: Feldgrenzen nur auf ausdrücklichen
  Wunsch mit **Felder einzeln ausschneiden**. Bei Zwischenräumen liegt die Linie
  mittig im Zwischenraum; die Abstände werden nicht verändert.
- Umlauf: keine Schnittlinie in der Überlappung oder zwischen Textwiederholungen.
- Fahne: keine Schnittlinie im Kabelbereich. Faltmarkierungen bleiben eine eigene Option.
- Bei automatischen Einzelschnitten: keine zusätzlichen Linien an den vom Messer
  getrennten Etikettenrändern.

## Technische Grundlage und Prüfgrenzen

[Brother PT-H500/P700/E500 Raster Command Reference 1.11](https://download.brother.com/welcome/docp000771/cv_pth500p700e500_eng_raster_111.pdf),
Dokumentseiten 17–18 und 33–38: minimaler Rand mit Vorschnitt 2 mm (14 Punkte),
ohne Vorschnitt 24,3 mm; minimale ausgebbare Länge 24,5 mm; maximal 7086 Punkte.
Der P700 unterstützt Auto-Cut, Kettendruck und getrennte Befehle für Zwischen- und
Abschlussseiten. Die geometrische Auflösung beträgt rund 0,141 mm pro Punkt;
mechanische Toleranzen sind damit noch nicht gemessen.

Hosttests kontrollieren eine einzige Initialisierung, Folgeseitenkennzeichen,
FF-Zwischenseiten, Ctrl-Z am Ende, Auto-Cut (`ESC i M 40`) und aktivierten
Abschlussvorschub (`ESC i K 08`) auf jeder Seite sowie die Meldung eines Messerfehlers.
Vor 0.2.12 wurde letzterer Modus für Zwischenseiten unnötig deaktiviert. Browser-
und Rastertests prüfen gespeicherte Stapel, Reihenfolge/Kopien, CRC über alle
Seiten, Größenbeibehaltung, Schnittlinien und das Verhalten nach unklarem Commit.
Das ersetzt keinen echten Test von Vorschub, Messer, Bandtyp und Druckerstatus.

## Kettendruck über getrennte Shopaufträge

Brother beschreibt für den P700 rund 25 mm Vorlauf beim ersten Etikett.
Die Rasterreferenz nennt 172 Rasterpunkte bzw. 24,3 mm als kleinsten Rand ohne
Vorschnitt und 24,5 mm als kleinste Ausgabelänge. Das grenzt den relevanten
Vorschub ein. Ein gemessener Kopf-Messer-Abstand am verwendeten Drucker steht
aus. Die Firmware übernimmt den nativen Schnittzeitpunkt des Druckers ohne
zeitgesteuerten Messerbefehl. [Brother-Hinweise zum Kettendruck](https://support.brother.com/g/b/faqend.aspx?c=us&faqid=faqp00001472_003&lang=en&prod=p700eus)

Ein 25-mm-Kettenetikett verwendet 149 Rasterzeilen und zweimal 14 Punkte
Rand. Das sind 177 Punkte bzw. 24,98 mm. Text und Data Matrix werden genau wie
beim Standarddruck gerendert. Der Druckpfad setzt Auto-Cut (`ESC i M 40`) und
unterdrückt den Abschlussvorschub (`ESC i K 00`). Jeder getrennte
Shopauftrag endet mit `Ctrl-Z`. Der nächste Auftrag startet als neue
Rasterseite bei erhaltener Bandposition. Er sendet kein `ESC @` und keine
Invalidierung. Beim Drucken läuft das Band weiter, sodass der native Vorschnitt
die vorherige Etikettengrenze erreichen soll.

Firmware 1.1.10 verwendet für die Ausgabe eine minimale weiße Hilfsseite
mit drei Rasterzeilen und unveränderten Rändern. Auto-Cut bleibt an, der
Abschlussvorschub bleibt aus (`ESC i K 00`). Der Beginn der Hilfsseite
soll das vorherige Etikett freigeben. Der unbedruckte Rest bleibt im Gerät
für den nächsten Druck. Die Hilfsseite wird am Ende nicht zusätzlich
vorgeschoben und abgeschnitten. Eine neue leere Seite ohne Rasterdaten
wird nicht verwendet. Eine unklare Ausgabe wird nicht automatisch wiederholt.

In 1.1.5 bis 1.1.8 war der Abschlussvorschub für die Hilfsseite aktiviert.
Dadurch kam nach dem letzten Etikett ein weiterer leerer Abschnitt mit eigenem
Schnitt heraus. Der Versuch mit 1.1.9, die Kette mit FF offen zu halten und nur
Ctrl-Z zum Abschluss zu senden, führte am P700 zu fehlender Abschlussmeldung.
Der Benutzer bestätigte, dass TEST B im Gerät blieb, und gab es anschließend
über die Druckertaste aus. Diese Variante wurde verworfen.

Am 6. Dezember 2026 bestätigte der Benutzer nach den Kettenetiketten TEST C
und TEST D unter 1.1.10 die vollständige Ausgabe von TEST D ohne zusätzlichen
leeren Abschnitt. Die exakten Vorschub- und Schnittmaße sind weiterhin nicht
vermessen.
Seit Firmware 1.1.11 ist Kettendruck Bestandteil des Standard-Builds.

Ab Firmware 1.1.8 kann die Ausgabe auch direkt am ESP ausgelöst werden:
**BOOT kurz drücken und loslassen**. Der Auftrag reiht sich hinter bereits
wartenden Kettenetiketten ein und verwendet denselben Ausgabe- und Belegpfad
wie `p700_flush`. Eine leere Kette bleibt ohne Bandbewegung; wiederholtes
Drücken fasst eine bereits wartende Ausgabe zusammen. Zwei Sekunden Halten
öffnet weiterhin ausschließlich die BLE-Kopplung. RESET startet den ESP neu
und ist keine Ausgabetaste. [Tastenbelegung](HARDWARE.md#verbindungen)

### Prüfung am PT-P700

1. Mit laminiertem 6-mm-TZe und der Testfirmware ein 25-mm-Etikett im
   Standardmodus als Vergleich drucken und messen. Lesbarkeit von Text und
   Data Matrix prüfen.
2. Zwei unterschiedliche 25-mm-Shopetiketten mit getrennten IDs und mit
   Wartezeit zwischen den beiden Kettenaufrufen drucken. Beim ersten Aufruf
   den Vorlauf und das gehaltene Ende beobachten. Beim zweiten prüfen, dass
   das erste Etikett vollständig und genau an seiner Grenze ausgestoßen wird
   und das Ende des zweiten im Gerät bleibt. Länge und Code beider
   Etiketten gegen den Standarddruck prüfen.
3. Ausgabe per `p700_flush` auslösen. Exakt einen Schnitt an der hinteren
   Grenze des zweiten Etiketts erwarten. Wiederholung mit identischer ID und
   Epoche und ein weiterer Aufruf auf der leeren Kette dürfen das Band nicht
   bewegen. Ein unmittelbarer Standarddruck während der offenen Kette muss
   abgewiesen werden.
4. Eine offene Kette jeweils durch USB-Abbruch, Neustart und beobachteten
   Kassettenwechsel unterbrechen. `unknown`, ausstehenden Beleg und
   Sperrwirkung prüfen. Dann vor Ort klären und per MCP freigeben.

Für die Vorschubmessung eine feste Millimeterskala außen am Bandauslauf
anbringen. Eine sichtbare Bandmarkierung vor der Ausgabe und unmittelbar vor
dem Schnitt filmen. Die Verschiebung bis zum Schnitt ergibt den tatsächlichen
Restvorschub aus der Halteposition. Den Kopf-Messer-Abstand getrennt davon
entlang der Bandbahn am stromlosen Gerät messen.

Die Hosttests kontrollieren die übertragenen Raster- und Modusbytes, die
Belegübergänge und das Verhalten bei Fehlern. Vorschub, exakte Schnittlage,
Kopf-Messer-Abstand und Abschlussausgabe benötigen die Geräteprüfung.
