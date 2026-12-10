import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  printerError,
  printerErrors,
  jobError,
  queueNotice,
} from "../web/printer-errors.js";

test("all firmware error codes have a translated description", () => {
  const header = readFileSync(
    new URL(
      "../firmware/components/pt_protocol/include/pt_protocol.h",
      import.meta.url,
    ),
    "utf8",
  );
  const codes = [...header.matchAll(/PT_ERR_\w+\s*=\s*(-\d+)/g)].map((m) =>
    Number(m[1]),
  );
  assert.equal(codes.length, 14);
  for (const code of codes) {
    assert.doesNotMatch(printerError(code), /Unbekannter/);
    assert.match(printerError(code), new RegExp(`Fehler ${code}`));
  }
  assert.equal(printerError(0), "");
  assert.match(printerError(-99), /Unbekannter Druckerfehler.*-99/);
});

test("status decodes simultaneous hardware errors and retains unknown bits", () => {
  const messages = printerErrors({
    error1: 0x08 | 0x04 | 0x80,
    error2: 0x10 | 0x20,
    status_error: -6,
  });
  assert.equal(messages.length, 6);
  for (const text of [
    "Batterien schwach",
    "Schneidemesser blockiert",
    "Deckel schließen",
    "Abkühlen lassen",
    "0x80",
    "nicht rechtzeitig",
  ])
    assert.ok(
      messages.some((m) => m.includes(text)),
      text,
    );
  assert.deepEqual(
    printerErrors({ error1: 0, error2: 0, status_error: 0 }),
    [],
  );
  assert.deepEqual(printerErrors(), []);
});

test("legacy job errors become readable, unrelated messages survive", () => {
  assert.match(
    jobError({
      error:
        "Druckerfehler -9; Ausgabe pr\\u00fcfen, nicht automatisch wiederholen",
    }),
    /Batterien schwach.*Fehler -9.*kein automatischer Neudruck/,
  );
  assert.equal(
    jobError({ error: "Eigene Fehlermeldung" }),
    "Eigene Fehlermeldung",
  );
  assert.equal(jobError({}), "");
});

test("queue resolves the matching job and keeps saved failure across reconnects", () => {
  const flight = { id: "9170f4ecabcd", state: "committed" };
  const result = {
    id: flight.id,
    state: "error",
    printed: 1,
    copies: 4,
    estimated: true,
    error: "Druckerfehler -9; Ausgabe prüfen",
  };
  const notice = queueNotice(flight, {
    jobs: [{ ...result, id: "other", error: "Other error" }, result],
  });
  assert.match(
    notice,
    /9170f4ec: 1\/4 Etiketten \(zeitlich geschätzt\).*Batterien schwach/,
  );
  assert.equal(queueNotice({ ...flight, result }, { jobs: [] }), notice);
  assert.match(
    queueNotice(flight, { jobs: [] }),
    /Druckstatus nach Unterbrechung/,
  );
  assert.doesNotMatch(
    queueNotice(flight, { jobs: [{ ...result, state: "printing" }] }),
    /Batterien schwach|Unterbrechung/,
  );
  assert.equal(queueNotice(null), "");
});
