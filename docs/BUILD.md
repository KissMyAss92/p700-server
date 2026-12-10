# Entwicklung und Build

Die Weboberfläche nutzt ein verkleinertes WebP-Logo und in WOFF-Teile aufgeteilte
Schriften. Originalgrafik und Originalschriften bleiben im Repository erhalten.
`tools/optimize-assets.py` erzeugt die Webdateien mit Pillow und fonttools neu;
alle ursprünglichen Schriftzeichen bleiben verfügbar.

## Editor und Prüfungen

Node.js 22 oder neuer, npm, Python 3 sowie ein C/C++-Compiler und OpenSSL
inklusive Entwicklungsheadern für die nativen Tests:

```sh
npm ci
npm run assets
npm test
sh tests/native.sh
npx playwright install chromium
npm run test:browser
npm run test:bridge
npm run test:errors
npm run test:lines
npm run test:preview-layout
npm run test:fit
npm run test:docs
npm run preview
```

Die Vorschau läuft unter `http://127.0.0.1:8070` ohne Drucker. Die Browserprüfung
startet einen eigenen lokalen Server und simuliert die Geräteantworten ausdrücklich.
Optional `CHROMIUM_PATH` auf einen vorhandenen Chromium-Browser setzen.

## Firmware

ESP-IDF **5.5.1** mit ESP32-S3-Werkzeugen installieren und die IDF-Umgebung aktivieren:

```sh
cd firmware
idf.py set-target esp32s3
idf.py build
python3 tools/release.py
```

Die Boardeinstellungen stehen in `sdkconfig.defaults`; Webdateien werden beim Build
in die Firmware eingebettet. Der normale Build nutzt die Compiler-Option
`CONFIG_COMPILER_OPTIMIZATION_PERF=y`. Die Anmeldung nutzt ab 0.2.15 den schnellen
Passwortprüfwert; Details stehen im [Protokoll](PROTOCOL.md).
Der Helfer erzeugt die Release-Dateien unter `firmware/dist/v1.1.13/`
(mit `--output-dir` kann ein anderer Ausgabeordner gewählt werden).
Er überschreibt keine vorhandenen Ausgabeordner.
Das Paket enthält `FLASHING.txt`, `LICENSE` und `THIRD-PARTY-LICENSES.txt`.
Der Release-Helfer liest die Laufzeitlizenzen aus der ESP-IDF-Installation und
dem Xtensa-Toolchain des Builds. Eine normale Firmware-Aktualisierung erfolgt über OTA.

## Android

Benötigt: **JDK 17**, Android SDK mit **Platform 35**, **Build Tools 35.0.0** und
Platform Tools. Android Studio ist optional. SDK-Lizenzen müssen angenommen sein.
Gradle 8.9 ist über den mit Prüfsumme versehenen Wrapper festgelegt.

```sh
export JAVA_HOME=/pfad/zum/jdk-17
export PATH="$JAVA_HOME/bin:$PATH"
export ANDROID_HOME=/pfad/zum/android-sdk
cd android
./gradlew assembleDebug lintDebug
```

Firmware und Android-App 1.0.2 enthalten den umschaltbaren Zeileneditor, die
verbesserte Umlaufautomatik und die breite Vorschau direkt über der Texteingabe.
Die Android-App heißt auf dem Gerät **P700 ESP Client**; Paketkennung und
gespeicherte Einstellungen bleiben beim Update erhalten.
Ältere Apps bleiben mit der API kompatibel, bieten diese Editoroption aber nicht.

Die installierbare Test-APK liegt unter
`android/app/build/outputs/apk/debug/app-debug.apk`. Der Build packt den Editor
und die Lizenzhinweise in die App. Für eine verteilte Release-APK ist ein dauerhaft verwahrter
Signierschlüssel nötig; Schlüssel und lokale SDK-Pfade gehören nicht ins Repository.
Das Debug-Zertifikat ist nur für Entwicklung vorgesehen.

### Eigenen Signierschlüssel vorbereiten

Auf dem Rechner, der den Schlüssel verwahren soll, mit installiertem Java-JDK
in einem lokalen Terminal starten (vom Projektverzeichnis aus):

```sh
bash android/create-signing-key.sh
```

Das Skript fragt das Passwort verdeckt ab und speichert es nicht. Es erstellt
standardmäßig `~/.local/share/p700-signing/` mit privatem PKCS12-Schlüssel,
öffentlichem Zertifikat, Fingerabdruck und Prüfsummen. Ein bestehendes Ziel wird
niemals überschrieben. Optional ein anderes, noch nicht vorhandenes Verzeichnis
als Argument angeben. Der Alias lautet `esp-p700-client`.

Den erzeugten Ordner zusätzlich auf einem getrennten, geschützten Medium sichern;
das Passwort getrennt im Passwortmanager aufbewahren. Schlüssel und Passwort
gehören nicht in Git. Die Skriptausführung allein signiert oder veröffentlicht
keine App.

### APK für die spätere Veröffentlichung signieren

Mit der oben beschriebenen Android-Buildumgebung, im Verzeichnis `android/`:

```sh
./gradlew assembleRelease
"$ANDROID_HOME/build-tools/35.0.0/apksigner" sign \
  --ks "$HOME/.local/share/p700-signing/esp-p700-client-release.p12" \
  --ks-key-alias esp-p700-client \
  --out app/build/outputs/apk/release/esp-p700-client-release.apk \
  app/build/outputs/apk/release/app-release-unsigned.apk
"$ANDROID_HOME/build-tools/35.0.0/apksigner" verify --verbose --print-certs \
  app/build/outputs/apk/release/esp-p700-client-release.apk
```

Das Passwort wird lokal abgefragt. Falls Schlüssel und Build auf verschiedenen
Rechnern liegen, die unsignierte APK zum Schlüsselrechner übertragen und dort
mit den Android Build Tools signieren. Der private Schlüssel muss dafür nicht
zum Buildrechner kopiert werden. Den Zertifikat-Fingerabdruck mit
`certificate-info.txt` vergleichen; die APK nach dem Signieren nicht mehr ändern.
[Android-Anleitung zu apksigner](https://developer.android.com/tools/apksigner).

Beim einmaligen Wechsel von der Debug-App zur eigenen Release-Signatur muss die
alte App deinstalliert werden; ihre lokalen Daten gehen dabei verloren. Danach
lassen sich höhere Versionsstände mit demselben Schlüssel als Update installieren.

## Projektaufteilung

| Verzeichnis | Aufgabe |
| --- | --- |
| `web/` | Gemeinsamer Editor, Maße, Rasterung, Browser-/App-Anbindung |
| `android/` | Offline-WebView, BLE-Suche, Kopplung, GATT-Transport, Dateiimport/-export |
| `firmware/main/` | Netzwerk, Konfiguration, API, BLE, Druckaufträge, OTA |
| `firmware/components/pt_*` | Übernommene LabelSis-Protokoll-, Sitzungs- und USB-Schichten |
| `tests/` | Layout-, Raster-, Protokoll- und Browserprüfungen |
