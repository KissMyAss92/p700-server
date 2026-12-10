export function fieldError(message, fields = [], code = "LAYOUT") {
  const error = new Error(message);
  error.fields = fields;
  error.code = code;
  return error;
}
const names = {
  Innenabstand: ["padding"],
  Schriftgröße: ["fontSize"],
  Kabeldurchmesser: ["diameter"],
  Kabelumfang: ["circumference"],
  Etikettenlänge: ["length"],
  Gesamtlänge: ["length"],
  Überlappung: ["overlap"],
  Wiederholungsabstand: ["repeatGap"],
  Wiederholungen: ["repeat"],
  Fahnenlänge: ["flagLength"],
  Felder: ["count"],
  Feldabstand: ["gap"],
  Gruppengröße: ["groupSize"],
  Gruppenabstand: ["groupGap"],
  Startversatz: ["startOffset"],
  Feldbreite: ["customWidths", "cellWidth"],
  Rastermaß: ["pitch"],
  "Module pro Gerät": ["widths"],
  Startwert: ["start"],
  Schrittweite: ["step"],
  Ziffern: ["digits"],
};
export const parameterFields = (name) => names[name] || [name];
