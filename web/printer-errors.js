// pt_err_t from firmware/components/pt_protocol/include/pt_protocol.h.
const messages = {
  "-1": "Interner Druckspeicher zu klein.",
  "-2": "Ungültige Druckparameter. Etikettenformat und Länge prüfen.",
  "-3": "Unvollständige Statusantwort vom Drucker.",
  "-4": "Ungültige Statusantwort vom Drucker.",
  "-5": "USB-Übertragung zum Drucker fehlgeschlagen. Verbindung prüfen.",
  "-6": "Der Drucker hat nicht rechtzeitig geantwortet. Verbindung und Gerätestatus prüfen.",
  "-7": "Keine Bandkassette eingelegt. Kassette einsetzen.",
  "-8": "Schneidemesser blockiert. Bandausgabe und Schneideeinheit prüfen.",
  "-9": "Batterien schwach. Batterien wechseln oder ein geeignetes Netzteil anschließen.",
  "-10": "Netzteilspannung zu hoch. Ein geeignetes Netzteil verwenden.",
  "-11": "Band leer oder falsche Kassette. Band und Kassette prüfen.",
  "-12": "Kassettendeckel offen. Deckel schließen.",
  "-13": "Drucker überhitzt. Abkühlen lassen.",
  "-14":
    "Bandbreite oder Material stimmt nicht mit dem Druckauftrag überein. Kassette und Entwurf prüfen.",
};

export function printerError(code) {
  if (Number(code) === 0) return "";
  return `${messages[code] || "Unbekannter Druckerfehler."} (Fehler ${code})`;
}

export function jobError(job) {
  const raw = String(job?.error || "");
  const match = /^Druckerfehler (-?\d+)(?:;|$)/.exec(raw);
  return match
    ? `${printerError(Number(match[1]))} Ausgabe prüfen; kein automatischer Neudruck.`
    : raw;
}

// Brother Raster Command Reference, Error information 1/2, p. 26.
export function printerErrors(printer) {
  const result = [];
  for (const [field, flags] of [
    [
      "error1",
      [
        [0x01, -7],
        [0x04, -8],
        [0x08, -9],
        [0x40, -10],
      ],
    ],
    [
      "error2",
      [
        [0x01, -11],
        [0x10, -12],
        [0x20, -13],
      ],
    ],
  ]) {
    let remaining = Number(printer?.[field] || 0);
    for (const [mask, code] of flags) {
      if (remaining & mask) result.push(printerError(code));
      remaining &= ~mask;
    }
    if (remaining)
      result.push(
        `Unbekannter Druckerstatus (${field}: 0x${remaining.toString(16).padStart(2, "0")}).`,
      );
  }
  if (printer?.status_error) result.push(printerError(printer.status_error));
  return result;
}

export function queueNotice(flight, printer) {
  if (!flight) return "";
  const job = printer?.jobs?.find((j) => j.id === flight.id) || flight.result;
  const prefix = `Auftrag ${flight.id?.slice(0, 8) || ""}: `;
  const progress =
    job && Number.isFinite(job.printed) && Number.isFinite(job.copies)
      ? `${job.printed}/${job.copies} Etiketten${job.estimated ? " (zeitlich geschätzt)" : ""}. `
      : "";
  if (job?.state === "error")
    return (
      prefix +
      progress +
      (jobError(job) ||
        "Druck abgebrochen. Ausgabe prüfen; kein automatischer Neudruck.")
    );
  if (job?.state === "printing" || job?.state === "queued")
    return (
      prefix +
      (job.state === "printing"
        ? "Druck läuft. "
        : "Wartet auf den Drucker. ") +
      progress
    );
  if (job?.state === "done" || job?.state === "sent")
    return (
      prefix +
      progress +
      "Auftrag abgeschlossen. Ausgabe prüfen, bevor du erneut druckst."
    );
  if (job?.state === "cancelled")
    return (
      prefix +
      "Auftrag abgebrochen. Ausgabe prüfen; kein automatischer Neudruck."
    );
  return (
    prefix +
    "Druckstatus nach Unterbrechung prüfen. Kein automatischer Neudruck."
  );
}
