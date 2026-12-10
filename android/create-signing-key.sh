#!/usr/bin/env bash
# Run locally in a terminal. Passwords are read by keytool, never by this script.
set -euo pipefail
umask 077

if [[ $# -gt 1 || ${1:-} == --help ]]; then
  printf 'Aufruf: %s [neues Schlüsselverzeichnis]\n' "$0"
  exit 0
fi
if [[ ! -t 0 || ! -t 1 ]]; then
  printf 'Bitte in einem lokalen Terminal starten; das Passwort wird verdeckt abgefragt.\n' >&2
  exit 1
fi
command -v keytool >/dev/null || {
  printf 'keytool fehlt. Bitte ein Java-JDK installieren.\n' >&2
  exit 1
}
target=${1:-"$HOME/.local/share/p700-signing"}
mkdir -p -- "$(dirname -- "$target")"
# mkdir fails for any existing directory, file or symlink; never replace a key.
mkdir -m 700 -- "$target" || {
  printf 'Ziel existiert bereits oder ist nicht beschreibbar. Keine Datei geändert.\n' >&2
  exit 1
}
target=$(cd -- "$target" && pwd -P)
complete=false
finish() {
  if [[ $complete != true ]]; then
    printf '\nErstellung nicht abgeschlossen. Teildateien bleiben geschützt unter:\n%s\n' "$target" >&2
  fi
}
trap finish EXIT

printf 'Neuer Signierschlüssel für esp-p700-client.\n'
printf 'Passwort jetzt lokal eingeben und sicher im Passwortmanager aufbewahren.\n'
keytool -genkeypair -storetype PKCS12 \
  -keystore "$target/esp-p700-client-release.p12" \
  -alias esp-p700-client -keyalg RSA -keysize 3072 \
  -sigalg SHA256withRSA -validity 10000 \
  -dname 'CN=esp-p700-client, O=Niun'

printf '\nFür den Zertifikatsexport dasselbe Passwort erneut eingeben.\n'
keytool -exportcert -rfc -storetype PKCS12 \
  -keystore "$target/esp-p700-client-release.p12" \
  -alias esp-p700-client -file "$target/esp-p700-client-certificate.pem"
keytool -printcert -file "$target/esp-p700-client-certificate.pem" \
  > "$target/certificate-info.txt"
(
  cd -- "$target"
  sha256sum esp-p700-client-release.p12 esp-p700-client-certificate.pem certificate-info.txt > SHA256SUMS
)
cat > "$target/README.txt" <<'INFO'
esp-p700-client: Android-Signierschlüssel

esp-p700-client-release.p12: privater Schlüssel, verschlüsselt mit deinem Passwort.
Alias: esp-p700-client. Schlüssel- und Speicherpasswort sind identisch (PKCS12).
esp-p700-client-certificate.pem: öffentliches Zertifikat.
certificate-info.txt: Zertifikatdaten einschließlich SHA-256-Fingerabdruck.
SHA256SUMS: Prüfsummen; im Verzeichnis mit sha256sum -c SHA256SUMS prüfen.

Diesen Ordner zusätzlich auf ein getrenntes, geschütztes Sicherungsmedium kopieren.
Das Passwort getrennt im Passwortmanager aufbewahren. Es wurde nicht gespeichert.
Die P12-Datei und das Passwort niemals in Git einchecken oder veröffentlichen.
Ein Ordner auf dem Erstellungsrechner allein ist noch keine unabhängige Sicherung.

Für zukünftige APK-Updates immer diesen Schlüssel verwenden. Beim erstmaligen
Wechsel von der bisherigen Debug-App die alte App deinstallieren. Dabei gehen
deren lokale Daten verloren; spätere gleich signierte Updates benötigen das nicht.
INFO
complete=true
printf '\nFertig. Schlüssel, Zertifikat und Prüfsummen liegen unter:\n%s\n' "$target"
printf 'Noch keine APK signiert oder veröffentlicht. README.txt enthält die Sicherungshinweise.\n'
