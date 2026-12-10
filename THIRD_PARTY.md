# Herkunft und Lizenzen

| Bestandteil | Quelle | Lizenz / Nachweis |
| --- | --- | --- |
| Brother-Protokoll, Sitzung, USB-Transport | [aalarchiv/labelsis](https://github.com/aalarchiv/labelsis), Commit `d3f43cd430c7a3c69380917dac197672e241a8a1` | [MIT](licenses/LabelSis-MIT.txt) |
| ESP32-Grundlage und Release-Helfer von Keyboard Server | Niun/keyboard-server, Commit `943223aef1a33852073fb72f9e867a7d55f35ff8` | [MIT](licenses/Keyboard-Server-MIT.txt) |
| QR-Generator 1.4.4 | [kazuhikoarase/qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) | [MIT](licenses/qrcode-generator.txt) |
| QR-Raster in der Firmware | [Project Nayuki v1.8.0](https://github.com/nayuki/QR-Code-generator/tree/v1.8.0/c) | [MIT](licenses/qrcodegen-firmware.txt) |
| Data Matrix ECC 200 in der Firmware | [Zint 2.15.0, Data-Matrix-Backend](https://github.com/zint/zint/tree/2.15.0/backend) | [BSD-3-Clause und Einzelhinweise](licenses/zint.txt) |
| Prüfsumme für den MCP-Druckzugang im Editor | [js-sha256 0.11.1](https://github.com/emn178/js-sha256) | [MIT](licenses/js-sha256.txt) |
| JsBarcode 3.12.1, Code-128-Build | [lindell/JsBarcode](https://github.com/lindell/JsBarcode) | [MIT](licenses/jsbarcode.txt) |
| TrueType-Rasterung in der Firmware | [stb_truetype](https://github.com/nothings/stb/blob/6b5799bae8a1fe3792691ef4b72ae26434c3e799/stb_truetype.h) | [MIT](licenses/stb-truetype.txt) |
| DejaVu Sans / Sans Mono | [DejaVu Fonts](https://dejavu-fonts.github.io/) | [Bitstream Vera / DejaVu](licenses/DejaVu.txt) |
| Gradle Wrapper 8.9, AndroidX und Kotlin-Laufzeit der APK | Gradle, Android Open Source Project und JetBrains | [Apache-2.0](licenses/Apache-2.0.txt) |
| Mitgelieferte Firmware-Laufzeit | [ESP-IDF](https://docs.espressif.com/projects/esp-idf/en/v5.5.1/esp32s3/COPYRIGHT.html), Espressif mDNS und Xtensa-Toolchain | Hinweise in `THIRD-PARTY-LICENSES.txt` des Firmwarepakets |

Die drei `firmware/components/pt_*`-Verzeichnisse stammen aus LabelSis.
`pt_protocol` ist unverändert. Der USB-Transport behandelt ab 0.2.9 leere
USB-Pakete innerhalb der Antwortfrist und zählt sie zur Diagnose. `pt_session` wurde ab 0.2.0
um Fortsetzungsseiten ergänzt: einmal initialisieren, Zwischenblätter mit FF,
letzte Seite mit Ctrl-Z. Ab 0.2.8 bleibt eine Statusabfrage für die volle
Antwortfrist offen, statt den USB-Empfang sekündlich abzubrechen. Die vorhandene zeitbasierte Abschlussannahme wird in
der Oberfläche ausdrücklich von einer bestätigten Fertigmeldung unterschieden.

Aus `firmware/esp32s3/` von Keyboard Server stammen insbesondere WLAN und
Setup-AP (`firmware/main/network.cpp`), OTA-Manifest, Download und Slotwechsel
(`firmware/main/ota.cpp`), Teile der Prüf- und HTTP-Hilfsfunktionen
(`firmware/main/core.cpp`), die ESP32-Partitionstabelle und die Grundlage des
Release-Skripts (`firmware/tools/release.py`). Auch Teile des
Konfigurationsgerüsts gehen darauf zurück. Quellstände stehen in
[docs/upstream.json](docs/upstream.json).

Der dunkle Kartenstil mit warmen Akzenten orientiert sich am bestehenden
Niun-Projekt RGB-W_PWM_Controller.
Das vom Projektinhaber bereitgestellte Logo ist unter `docs/artwork/logo-original.png`
unverändert erhalten und in die README-Kopfkarte eingebettet. Die Oberfläche nutzt
eine daraus verkleinerte WebP-Datei. DejaVu-Originalschriften liegen unter
`tools/asset-sources/`; die WOFF-Teile unter `web/assets/` erhalten zusammen den
vollständigen Zeichenvorrat.

Die APK enthält die Lizenztexte zur Android-Laufzeit und zum eingebetteten Editor unter
`assets/editor/licenses/`. Die [3D-Modelle](hardware/gehaeuse/README.md)
haben eigene Nutzungsbedingungen.
