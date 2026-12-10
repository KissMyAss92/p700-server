# Firmware-Updates

Grundlage ist der OTA-Ablauf von Niun/keyboard-server; Herkunft und Quellstände
stehen in [THIRD_PARTY.md](../THIRD_PARTY.md). P700 Server hat einen eigenen
Projektnamen und eine eigene Layoutkennung und akzeptiert keine Keyboard-Firmware.

## Speicher und Startprüfung

16-MB-Flash, zwei App-Slots mit je 6 MiB (`ota_0`/`ota_1`), separate NVS- und
OTA-Metadaten. Der Editor ist Bestandteil der App-Firmware, kein gesondertes
Dateisystem. Eine Installation schreibt nur den inaktiven Slot. Erst nach
vollständiger SHA-256- und Imageprüfung wird der neue Startslot gesetzt.

Nach dem Neustart bestätigt die Firmware den Slot erst nach zehn Sekunden und
laufenden internen Diensten. Bei einem Neustart ohne Bestätigung greift IDF-Rollback.
Das ist eine Startprüfung, **kein USB-/Drucker-Selbsttest**. Ein Startproblem ohne
Neustart führt nicht allein durch Zeitablauf zu einem Slotwechsel.

## Lokaler Upload

Im Browser unter **Einstellungen → Updates → Firmware lokal hochladen** anmelden,
`update.json` und die passende App-Binärdatei auswählen. Das ist auch ohne Internet
über das Setup-WLAN möglich. Nach Vorbereitung bleiben 60 Sekunden zum Beginn
des Uploads. Druckwarteschlange und Upload müssen frei sein; während Installation
sind neue Druckaufträge gesperrt. Factory-Images passen nicht zu diesem Weg.

## Optionale Gitea-Updatequelle

GitHub dient als Downloadquelle für den lokalen Upload. Für die Online-Prüfung
kann unter **Updatequelle** ein kompatibles Gitea-Repository konfiguriert werden.

Die Prüfung wird manuell ausgelöst. Das konfigurierte HTTPS-Repository liefert
sein neuestes stabiles Release mit `update.json`; keine automatische Installation
und kein Hintergrundintervall. Bei einem privaten Repository einen reinen Lesetoken
in der Geräteoberfläche hinterlegen; öffentliche Releases benötigen keinen Token. Der Token wird nicht an andere Origins oder
über Weiterleitungen verschickt. Zertifikate werden mit dem IDF-Zertifikatsbundle
geprüft; der ESP benötigt dafür auch eine plausible Zeit (SNTP im WLAN).

Ein Release soll `fw-vX.Y.Z` heißen und mindestens enthalten:

- `update.json`
- `p700-server-esp32s3-n16r8-vX.Y.Z.bin`
- optional Factory-Image, `FLASHING.txt`, `SHA256SUMS` und passende Android-APK

`firmware/tools/release.py` erzeugt diese Firmwaredateien aus einem fertigen Build.
Es lädt nichts hoch, setzt keinen Git-Tag und veröffentlicht kein Release.

```json
{
  "manifest_version": 1,
  "version": "1.1.13",
  "hardware": "esp32s3-n16r8",
  "layout": "p700-n16-ab6m-v1",
  "config_schema": 1,
  "size": 123456,
  "sha256": "64_hexadecimal_characters_of_the_actual_image",
  "url": "https://github.com/KissMyAss92/p700-server/releases/download/fw-v1.1.13/p700-server-esp32s3-n16r8-v1.1.13.bin",
  "summary": "Beschreibung der tatsächlichen Änderungen"
}
```

Dieses Beispiel enthält bewusst keine gültige Prüfsumme. Das Tool erzeugt die
richtigen Werte. Nur eine höhere stabile Version wird akzeptiert; gleiche oder
ältere Versionen und fremde Hardware-/Layoutkennungen werden abgewiesen.

## Grenzen

Lokale OTA-Updates und der Erhalt der WLAN-Einstellungen sind am ESP bestätigt.
Rollback nach einem fehlgeschlagenen Start und BLE-Bond-Erhalt sind implementiert;
eine vollständige Prüfung aller Unterbrechungsszenarien ist damit nicht verbunden. SHA-256 prüft Integrität, keine
unabhängige Autorensignatur. Der lokale HTTP-Zugang setzt ein vertrauenswürdiges
Netz voraus. Secure Boot, Flashverschlüsselung und signierte Firmware sind nicht
aktiviert. Der Gitea-Token und WLAN-Schlüssel liegen im normalen NVS; nur das
Gerätepasswort wird als gesalzene PBKDF2-Ableitung gespeichert. Ab 0.2.15 wird
zusätzlich ein schneller Prüfwert für Anmeldungen gespeichert; der ältere bleibt
für Rollbacks erhalten. [Passwortverfahren und Migration](PROTOCOL.md#gemeinsame-api).

Die Android-App enthält ihren Editor separat. Bei einem Update von Editor oder
API auch die passende APK bereitstellen. Android-App-Updates erfolgen über die
APK-Installation, nicht über den ESP-OTA-Endpunkt.
