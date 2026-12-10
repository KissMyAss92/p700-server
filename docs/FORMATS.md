# Formate und Maße

Alle Eingaben sind Millimeter, sofern die Oberfläche eine andere Einheit nennt.
Bandbreite ist die **physische Breite**. Druckbar ist nur der mittlere Bereich:

| TZe-Band | Druckpunkte quer | Nutzbare Höhe bei 180 dpi |
| --- | --- | --- |
| 3,5 mm (Gerätecode 4) | 24 | 3,39 mm |
| 6 mm | 32 | 4,52 mm |
| 9 mm | 50 | 7,06 mm |
| 12 mm | 70 | 9,88 mm |
| 18 mm | 112 | 15,80 mm |
| 24 mm | 128 | 18,06 mm |

Die Rasterzuordnung stammt aus der übernommenen LabelSis-P700-Protokollschicht.
Die weiße Vorschau zeigt den **druckbaren Bereich**. Sie zeigt nicht den gesamten
Bandrand oder zusätzlichen mechanischen Vorlauf beim Schneiden. Ab 0.2.0 gleicht
der automatische Zuschnitt den 2-mm-Druckerrand mit gleich großen weißen Bereichen
im Raster aus. Ein Etikett wird dabei weder skaliert noch bedruckter Inhalt entfernt.
Kurze Etiketten behalten ihre Wunschgröße auf einem manuell zu trennenden Streifen.
Reale Schnittlänge und Vorlaufreste müssen am P700 geprüft werden;
[Zuschnittdetails](CUTTING.md). Es wird kein randloser Druck versprochen.

## Standard

Feste Länge oder eine für Text aus den tatsächlichen Schriftmaßen berechnete
Automatik. Die eigentliche Rasterung prüft anschließend, ob Text und Inhalt passen.
Mit automatischem Schnitt beträgt die automatische Mindestlänge etwa 24,55 mm
(24,5 mm auf volle Druckpunkte aufgerundet); kurze Texte erhalten Einzelschnitte
statt eines manuellen Streifens. Die Endränder für den automatischen Schnitt bleiben frei. Lange Barcodes können eine
manuell größere Länge erfordern. Die Entwurfslänge ist auf 10–1000 mm begrenzt.

## Umlauf

Gesamtlänge = Kabelumfang + Überlappung; Umfang = π × Durchmesser.
Alternativ lässt sich die Etikettenlänge direkt eingeben. Die Überlappung kann
unbedruckt bleiben. Der übrige Bereich wird in Wiederholungsfelder mit definiertem
Abstand geteilt; `0` Wiederholungen wählt eine Anzahl passend zur Schriftgröße.
90°/270° drehen den Text zur Leserichtung um das Kabel. Mehrzeiliger Inhalt wird
je Wiederholung übernommen. Ein größerer Durchmesser erzeugt keinen Text entlang
gekrümmter Pfade, sondern ein flaches Etikett zum Umkleben.

## Fahne

Gesamtlänge = zweimal Fahnenseite + Kabelumfang. Der mittlere Bereich bleibt frei.
Rückseite wahlweise identisch oder eigener Text, 0°/180° Rückseitenrichtung und
optionale kurze Faltmarken am Rand. Die Bandbreite legt die Höhe der Fahne fest.

## Frontplatte

Eine feste Gesamtlänge wird auf gleich breite Felder aufgeteilt. Alternativ für
jedes Feld eine Breite eingeben, getrennt durch Komma, Semikolon oder Leerraum.
Summe der Breiten plus Zwischenräume muss der Gesamtlänge entsprechen. Eine
Zeile im Beschriftungsfeld entspricht einem Feld. Leere Zeilen ergeben leere Felder.

## Patchpanel

`Portabstand` ist **Mitte–Mitte**, `Beschriftungsbreite` die tatsächliche Breite des
jeweiligen Feldes. Sie darf nicht größer als der Portabstand sein. `Startversatz`
verschiebt die linke Kante des ersten Feldes. Nach jeder vollständigen Gruppe
wird ein zusätzlicher Gruppenabstand eingefügt, außer nach der letzten Gruppe.

## Verteiler und Klemmleiste

Verteiler: Grundraster × Modulzahl ergibt den Platzbedarf je Gerät. Beispiel
`1, 1, 2, 1` ergibt bei 18 mm Grundraster 18/18/36/18 mm. Der Feldabstand verkleinert
den druckbaren Teil innerhalb jedes Platzes; das Raster bleibt erhalten.

Klemmleiste: dieselbe Feldlogik mit gleich breitem Raster, etwa 5,2 mm. Drehung,
Nummernserie und geringer Innenabstand sind für schmale Felder besonders relevant.
Gruppenabstand und Startversatz funktionieren wie beim Patchpanel.

## Texte, Codes, Serien

Neue Entwürfe verwenden **0 mm Innenabstand**. Zusätzlicher Abstand lässt sich
unter **Ausrichtung & Abstände** einstellen. Gespeicherte Entwürfe behalten ihren
Wert; die notwendigen Schneidränder werden unabhängig davon berücksichtigt.
Passt Text nicht, nennt die Fehlermeldung die benötigte und verfügbare Textbreite
beziehungsweise Texthöhe in Leserichtung. Ein gesetzter Innenabstand wird als
mögliche Ursache ebenfalls rot markiert.

**Automatische Schriftgröße** ist standardmäßig aktiv. Sie vergrößert oder
verkleinert die Schrift pro Feld bis zur größtmöglichen passenden Größe und
berücksichtigt alle Zeilen, Zeilen-/Zeichenabstände, Drehung, Unterstreichung und
Innenabstand. Maßgeblich ist die tatsächlich bedruckbare Bandbreite, nicht die
volle Kassettenbreite. Bei automatischer Standardlänge wächst das Etikett mit.
Bei fester Länge begrenzt auch die verfügbare Feldbreite die Schriftgröße.

**Automatischer Zeilenumbruch bei fester Länge** ist ebenfalls standardmäßig
aktiv und abschaltbar. Wörter bleiben möglichst zusammen; zu lange Wörter oder
Kennungen werden geteilt. Manuelle Zeilenumbrüche bleiben erhalten. Schriftgröße
und Zeilenumbrüche werden gemeinsam berechnet. Bei automatischer Standardlänge
wächst das Etikett statt zusätzliche Zeilen einzufügen. Stapelzeichen bleiben
ein Zeichen pro Zeile.

Ohne automatische Schriftgröße lässt sich die gewünschte Größe in Millimetern
fest vorgeben. Diese Angabe bezeichnet die Canvas-Schriftgröße, nicht die Höhe
eines Großbuchstabens. Die manuelle Größe bleibt beim Umschalten erhalten.
Reicht die angegebene Mindestgröße nicht aus, sperrt der Editor den Druck.

**Bandbreite vom Drucker übernehmen** verwendet den vom P700 gemeldeten
Kassettencode. Offline lässt sich das Band manuell wählen. Die letzte gültige
Breite bleibt bei fehlender Statusantwort erhalten. Bei Bedarf kann die
Übernahme abgeschaltet werden, etwa um ein anderes Band vorzubereiten.
Ein Kassettenwechsel ändert keine bereits gesammelten Etiketten.

QR: UTF-8-Inhalt, Fehlerkorrektur M, vier Module Weißraum, mindestens zwei
Druckpunkte je Modul. Code 128: zwei Punkte je schmalem Balken und zehn Module
seitlicher Weißraum, optional der Beschriftungstext darunter. Bild: PNG/JPEG/WebP
bis 2 MB und 16 Megapixel, proportional eingepasst und fest auf Schwarzweiß
umgesetzt. Codes haben pro Etikett denselben separat eingegebenen Inhalt;
Nummernserie/CSV ersetzen den Beschriftungstext, nicht automatisch den Codeinhalt.
Die physische Scanbarkeit der Codes muss noch geprüft werden.

Nummernserie ersetzt die Beschriftung durch Präfix + Zahl + Suffix. Bei mehreren
Feldern wird über alle Felder und alle Etiketten hinweg hochgezählt. CSV liest
nur die erste Spalte; eine Kopfzeile wird nicht erraten. Bei mehrfeldrigen Formaten
füllt der Import die Felder, bei Standard/Umlauf/Fahne erzeugt er mehrere Etiketten.
Die CSV-Liste bleibt ab 0.2.12 mit dem Entwurf und mit Vorlagen gespeichert.
Eine sichtbare Anzeige nennt ihre Anzahl; im Textfeld wird die erste Beschriftung
bearbeitet. „CSV-Serie beenden“ kehrt zu einem einzelnen Etikett zurück. Aktivierte
Nummerierung beendet die CSV-Auswahl. Mehrzeilige CSV-Inhalte sind bei Standard,
Umlauf und Fahne möglich; die Formate mit einer Zeile je Feld lehnen solche
Inhalte ausdrücklich ab, statt sie auf zusätzliche Felder zu verteilen.

Vor dem Start wird die ganze Serie gerastert und geprüft. Ein Übertragungsfehler
vor dem Commit gibt den Upload frei. Nach einem möglicherweise erfolgten Commit
gibt es keinen automatischen Neudruck. Den Status unter **Einstellungen** prüfen.

## Darstellung der Vorschau

Die Vorschaukarte nutzt die volle Breite; direkt darunter beginnt die Eingabekarte
mit der Beschriftung. Danach folgen getrennte Bereiche für Band und Abmessungen.
Schalter haben eigene Zeilen; auf schmalen Smartphones stehen Eingabefelder
untereinander. Die automatisch erkannte Bandbreite erscheint direkt in der Auswahl.
Unter **Schrift & Größe** sind Schriftbild und Größenautomatik getrennt gruppiert.
Das Druckbild wird möglichst groß eingepasst, ohne seine Proportionen zu ändern.
Die Maße oben rechts zeigen die tatsächliche Etikettengröße; die Bildschirmgröße
ist kein fester Millimetermaßstab. Technische Zusatzzeilen zu Auflösung, Schriftgröße
und Schnittbedarf entfallen; Fehlermeldungen bleiben sichtbar.

Auf schmalen Bildschirmen bleibt die Vorschau während der Texteingabe kompakt oben
stehen. Das aktuelle Textfeld wird im sichtbaren Bereich gehalten, auch wenn die
Tastatur diesen verkleinert. Vorschauaktionen und die untere Navigation werden
währenddessen ausgeblendet. **Fertig** beendet die Texteingabe und zeigt sie wieder.
Das gilt auch für einzelne gestaltete Zeilen und die Fahnenrückseite.

Während der Eingabe bleibt das zuletzt berechnete Bild samt Maßangaben stehen.
Auch während fortlaufender Eingabe wird etwa alle 200 ms der aktuelle Text neu
berechnet und das fertige Bild ausgetauscht. Weitere Zeichen verschieben den
bereits geplanten Zeitpunkt nicht. Dauert die Aktualisierung länger als 500 ms, erscheint
neben **Vorschau** ein kleiner Spinner. **Drucken** und **Sammeln** sind bis zum
fertigen Ergebnis gesperrt. Bei ungültigen Eingaben bleibt das alte Bild mit dem
Hinweis **Nicht aktuell – Eingabe prüfen** sichtbar; die betroffenen Einstellungen
werden rot markiert. Erst nach der Korrektur ist der aktuelle Entwurf wieder druckbar.

Seit 0.2.3 wird die Etikettenvorschau standardmäßig mit glatten Kanten gezeichnet.
Dazu werden dieselben Zeichenbefehle bis zu vierfach vergrößert wiedergegeben;
Textanpassung und Positionen werden weiterhin in Druckauflösung berechnet.
**Druckpixel anzeigen** zeigt das tatsächliche monochrome Raster. Die Auswahl
wird nur lokal gespeichert und ändert keine Etikettvorlage oder Druckdaten.
Sehr lange Etiketten verwenden einen kleineren Vergrößerungsfaktor (höchstens
8192 Pixel Breite und zwei Millionen Pixel Fläche). Die Stapelansicht bleibt
als solche gekennzeichnete Druckpixelkontrolle für Schnittgrenzen.

## Gespeicherte Einstellungen

Der zuletzt bearbeitete Entwurf wird lokal gespeichert, ebenso die Gestaltung pro
Etikettenformat. Beim Wechsel zwischen Standard, Umlauf und anderen Formaten
werden die zuletzt verwendeten Werte des jeweiligen Formats wiederhergestellt.
Auch geöffnete Optionsbereiche, Vorlagen und der Druckstapel bleiben lokal erhalten.
App und Browser verwenden getrennte Speicher; Browserdaten gelten jeweils für die
aufgerufene Adresse. Löschen der App-/Browserdaten entfernt diese Einstellungen.

Die Android-App kann nach erfolgreicher Anmeldung das Gerätepasswort pro ESP
speichern: Im Anmeldedialog **Passwort auf diesem Smartphone speichern** aktivieren.
Gespeichert wird verschlüsselt mit einem Schlüssel im
[Android Keystore](https://developer.android.com/reference/android/security/keystore/KeyGenParameterSpec).
Das gespeicherte Passwort wird nicht an den Webeditor zurückgegeben. Beim Öffnen versucht die App, den zuletzt erfolgreich verbundenen ESP wieder
zu erreichen und sich damit anzumelden. Bei Rückkehr zur App nach einem
Verbindungsverlust startet ebenfalls ein einzelner Versuch. Nach dem Update von einer älteren Version muss der ESP einmal ausgewählt werden,
damit die App ihn als letztes Gerät speichern kann. Ein Verbindungsversuch
endet nach 15 Sekunden; ohne erreichbaren ESP bleibt der Editor nutzbar.
Bluetooth wird dabei nicht selbst eingeschaltet und es wird kein anderes Gerät
gewählt. Über **Einstellungen → Anderen ESP auswählen** bleibt die manuelle
Geräteauswahl verfügbar. Ungültige gespeicherte
Passwörter führen wieder zum Eingabedialog. Unter **Einstellungen → Zugang** können
alle gespeicherten Gerätepasswörter gelöscht werden; WLAN-Einstellungen auf dem ESP
bleiben dabei erhalten. Abmelden beendet die Sitzung; es löscht keine gespeicherten
Passwörter. Im Browser gibt es diese native Passwortspeicherung nicht.

Ab 0.2.13 werden die Schneidränder bei gleich breiten Beschriftungsfeldern
mit demselben Platzbudget berücksichtigt. Gleicher Inhalt in gleich ausgerichteten,
gleich breiten Feldern erhält dadurch dieselbe automatische Schriftgröße – auch
bei Umlaufwiederholungen. Unterschiedliche Feldbreiten und Inhalte werden weiterhin
passend zum jeweiligen Feld berechnet. Bei ungültigen Maßen bleibt das letzte
Druckbild mit Fehlerhinweis sichtbar; Drucken und Sammeln sind gesperrt.

## Zeilen gestalten

**Zeilen gestalten** ist ein Schalter über dem Textfeld. Ausgeschaltet bleibt
es ein normales mehrzeiliges Textfeld mit den allgemeinen Schrift- und
Automatikeinstellungen. Eingeschaltet erscheint pro Zeile ein eigenes Textfeld
mit Symbolauswahl, Größe und Fettschrift. **+ Zeile hinzufügen** ergänzt eine
Zeile; **−** entfernt sie. Eingaben und Änderungen aktualisieren die Vorschau
auch während des Tippens und werden im Entwurf gespeichert.

Für jede Zeile gibt es **Klein**, **Normal**, **Groß** oder **Eigene Größe …**
in Millimetern. Klein und Groß entsprechen 75 % beziehungsweise 150 % der
Normalgröße. Die Normalgröße wird beim ersten Einschalten aus der aktuellen
Schriftgröße übernommen und kann unter **Normalgröße einstellen** geändert werden.

**Gemeinsam passend verkleinern** verkleinert alle Zeilen bei Bedarf um denselben
Faktor. Größenverhältnisse bleiben erhalten; die Mindestschriftgröße begrenzt
die Anpassung. Eine eigene Millimetergröße gilt vor dieser Verkleinerung.
**Automatischer Zeilenumbruch** lässt sich direkt darunter ein- und ausschalten.
Umgebrochene Teile behalten die Gestaltung ihrer Ausgangszeile.

Neue oder geteilte Zeilen übernehmen zunächst die vorherige beziehungsweise
aufgeteilte Gestaltung. Beim Ausschalten werden die Texte wieder zusammengeführt.
Die individuellen Größen bleiben für das nächste Einschalten gespeichert, haben
aber bis dahin keinen Einfluss auf die Vorschau oder den Druck.

Im **Umlaufmodus** darf die automatische Wiederholungszahl sinken, wenn längerer
Text auch nach Verkleinern und Umbruch sonst nicht passt. Eine ausdrücklich
gewählte Wiederholungszahl bleibt fest. Alle Wiederholungen sind gleich gestaltet.
Die Fahnenrückseite lässt sich unabhängig gestalten. Bei Feldlisten entspricht
jede Zeile einem Beschriftungsfeld; Hinzufügen und Entfernen ändern die Feldanzahl.

Einstellungen, die Vorschau oder Druck verhindern, werden rot markiert; eine
Meldung erklärt den Grund. Nach der Korrektur wird die Vorschau wieder freigegeben.
Schriftmerkmale wie Kursiv, Unterstreichen und Ausrichtung gelten weiterhin gemeinsam.
Zeilengestaltung bleibt in Entwürfen, Vorlagen und Druckstapeln erhalten.
[Zeileneditor auf dem Smartphone (lokale Testansicht)](images/line-editor-mobile.png)

## Symbole im Text

**Symbol einfügen** direkt über einem Beschriftungsfeld öffnet eine durchsuchbare
Auswahl mit 229 Symbolen in sieben Kategorien. Auswahl fügt an der Cursorposition
ein oder ersetzt markierten Text. Das funktioniert auch in Feldlisten, auf der
Fahnenrückseite sowie in Präfix und Suffix einer Nummernserie. Schließen oder
Escape verwirft die Auswahl. Die Symbole sind normale Textzeichen: Sie lassen sich
kopieren, verschieben, löschen und zusammen mit dem Text speichern.

Alle angebotenen Zeichen sind in beiden mitgelieferten Schriften enthalten und
stehen auch offline zur Verfügung. Alte Vorlagen mit einem separat gewählten
Symbol übernehmen dieses automatisch in den Text, bei Feldlisten je Feld.
Bild- und Codefunktionen stehen getrennt unter **Bild & Code**.

[Symbolauswahl auf dem Smartphone](images/symbol-picker-mobile.png)

## Druckaufbereitung

Seit 0.2.18 gilt die in 0.2.16 getestete Detailaufbereitung immer. Der Benutzer hat
im Vergleichsausdruck eine leichte Verbesserung bestätigt. Die frühere Auswahl
entfällt, auch alte Entwürfe werden mit dem neuen Verfahren gedruckt.

Schriftkonturen werden auf einem bis zu vierfach feineren Raster berechnet und
auf die Druckpixel reduziert. Bilder werden geglättet verkleinert. Der Drucker
arbeitet weiterhin mit **180 × 180 dpi**. Bei Bildern lässt sich unter **Bild &
Code** zusätzlich **Graustufen als Punktmuster drucken** einschalten; QR- und
Barcodeflächen werden nicht geglättet oder gerastert.

**Druckpixel anzeigen** zeigt das tatsächlich übertragene Schwarz-Weiß-Bild.
Die geglättete Vorschau dient der Gestaltung. Maße, Schriftgrößen und
Schnittsteuerung werden durch die Detailaufbereitung nicht geändert.

## Schrumpfschlauch und Stapelkarten (1.0.1)

Unter **Band → Material** sind Automatisch, Etikettenband und Schrumpfschlauch
(HSe) verfügbar. Die Auswahl bleibt im Entwurf und in gespeicherten Stapeln erhalten.
HSe mit Medientyp `0x11` wird automatisch erkannt. Nachbaukassetten können sich
als nicht laminiert (`0x03`) melden: dann das Material manuell auf HSe stellen.
18 mm im Gerätestatus entsprechen dabei 17,7 mm Schlauchbreite; die Druckfläche
nutzt 106 mittige Druckpunkte statt der 112 Punkte eines 18-mm-TZe-Bands.
Die Länge eines HSe-Druckabschnitts ist auf 500 mm begrenzt; längere Stapel
werden zwischen den Etiketten aufgeteilt. Unterschiedliche Materialien gehören
in getrennte Stapel.

Jede Stapelkarte zeigt ihr gerendertes Etikett einschließlich Seriennummer sowie
die gerasterte Einzellänge in Millimetern. Die Kopienzahl vervielfacht den Eintrag;
die angegebene Länge gilt je Etikett und enthält keinen zusätzlichen Vorlaufverschnitt.

Grundlage der HSe-Maße: [Brother Raster Command Reference v1.11, S. 18 und 21](https://download.brother.com/welcome/docp000771/cv_pth500p700e500_eng_raster_111.pdf).
