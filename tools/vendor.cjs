const fs = require("fs"),
  path = require("path");
const root = path.resolve(__dirname, "..");
for (const [pkg, source, dest] of [
  ["qrcode-generator", "qrcode.js", "qrcode.js"],
  ["js-sha256", "build/sha256.min.js", "sha256.js"],
  ["jsbarcode", "dist/barcodes/JsBarcode.code128.min.js", "barcode.js"],
]) {
  fs.copyFileSync(
    path.join(root, "node_modules", pkg, source),
    path.join(root, "web/vendor", dest),
  );
  const license = ["LICENSE", "LICENSE.md", "LICENSE.txt", "MIT-LICENSE.txt"].find((n) =>
    fs.existsSync(path.join(root, "node_modules", pkg, n)),
  );
  if (license)
    fs.copyFileSync(
      path.join(root, "node_modules", pkg, license),
      path.join(root, "licenses", pkg + ".txt"),
    );
  else if (!fs.existsSync(path.join(root, "licenses", pkg + ".txt")))
    throw Error("Missing license for " + pkg);
}
