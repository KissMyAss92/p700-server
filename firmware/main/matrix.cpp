#include "matrix.hpp"
#include "qrcodegen/qrcodegen.h"
#include "zint/zint.h"
#include <algorithm>
#include <cstring>
#include <memory>

extern "C" int datamatrix(zint_symbol *, zint_seg[], int);

namespace p700 {
std::string encodeMatrix(const std::string &payload, bool dm, int pins,
                         Matrix &out) {
  if (payload.empty())
    return {};
  const bool utf8 = std::any_of(payload.begin(), payload.end(),
                                [](unsigned char c) { return c >= 128; });
  if (dm) {
    // Zint versions 25..30 are the six classical ECC 200 rectangles.
    // Try these if the automatically selected symbol is too tall for the tape.
    auto symbol = std::make_unique<zint_symbol>();
    bool fits = false;
    for (int version : {0, 25, 26, 27, 28, 29, 30}) {
      // Reset in-place: the complete Zint output structure exceeds the task
      // stack.
      memset(symbol.get(), 0, sizeof(*symbol));
      symbol->symbology = BARCODE_DATAMATRIX;
      symbol->input_mode = DATA_MODE | FAST_MODE;
      symbol->option_2 = version;
      zint_seg seg{(unsigned char *)payload.data(), int(payload.size()),
                   utf8 ? 26 : 0};
      if (datamatrix(symbol.get(), &seg, 1) == 0 &&
          (symbol->rows + 2) * 2 <= pins) {
        fits = true;
        break;
      }
    }
    if (!fits)
      return "Data Matrix passt nicht auf das Band. Inhalt kürzen oder "
             "breiteres Band einsetzen.";
    out.width = symbol->width;
    out.height = symbol->rows;
    out.quiet = 1;
    out.scale = 2;
    for (int y = 0; y < out.height; ++y)
      for (int x = 0; x < out.width; ++x)
        out.modules.push_back((symbol->encoded_data[y][x / 8] >> (x % 8)) & 1);
  } else {
    constexpr int maxVersion = 9;
    uint8_t qr[qrcodegen_BUFFER_LEN_FOR_VERSION(maxVersion)], work[sizeof(qr)];
    bool encoded;
    if (utf8) {
      uint8_t eciBuffer[4];
      std::vector<uint8_t> bytes(payload.begin(), payload.end());
      qrcodegen_Segment segments[]{qrcodegen_makeEci(26, eciBuffer),
                                   {qrcodegen_Mode_BYTE, int(payload.size()),
                                    bytes.data(), int(payload.size() * 8)}};
      encoded = qrcodegen_encodeSegmentsAdvanced(
          segments, 2, qrcodegen_Ecc_MEDIUM, 1, maxVersion, qrcodegen_Mask_AUTO,
          true, work, qr);
    } else {
      encoded =
          qrcodegen_encodeText(payload.c_str(), work, qr, qrcodegen_Ecc_MEDIUM,
                               1, maxVersion, qrcodegen_Mask_AUTO, true);
    }
    if (!encoded)
      return "QR-Inhalt zu lang. Inhalt kürzen.";
    out.width = out.height = qrcodegen_getSize(qr);
    out.quiet = 4;
    out.scale = pins / (out.height + 8);
    if (out.scale < 2)
      return "QR-Code mit Ruhezone passt nicht. Inhalt kürzen oder breiteres "
             "Band einsetzen.";
    for (int y = 0; y < out.height; ++y)
      for (int x = 0; x < out.width; ++x)
        out.modules.push_back(qrcodegen_getModule(qr, x, y));
  }
  return {};
}
} // namespace p700
