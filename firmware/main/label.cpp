#include "label.hpp"
#include "matrix.hpp"
#include "pt_protocol.h"
#include "stb/stb_truetype.h"
#include <algorithm>
#include <cmath>

namespace p700 {
#include "mcp_font.inc"
// A quarter-covered edge prints on the monochrome head, giving the regular
// outline slightly fuller strokes while keeping small counters open.
static constexpr uint8_t TextCoverageThreshold = 64;
static constexpr double DotsPerMm = 180.0 / 25.4;
static constexpr int CutterMargins = 28, MinCutDots = 174;

static bool textLines(const std::string &text,
                      std::vector<std::vector<int>> &lines) {
  if (text.empty())
    return true;
  lines.emplace_back();
  for (size_t i = 0; i < text.size(); ++i) {
    unsigned ch = static_cast<unsigned char>(text[i]);
    if (ch == '\n' && lines.size() == 1) {
      lines.emplace_back();
      continue;
    }
    if (ch == 0xc2 || ch == 0xc3) {
      if (++i == text.size())
        return false;
      unsigned next = static_cast<unsigned char>(text[i]);
      if ((next & 0xc0) != 0x80)
        return false;
      ch = (ch - 0xc0) * 64 + (next & 63);
    } else if (ch >= 128)
      return false;
    if (ch < 32 || (ch >= 127 && ch < 160))
      return false;
    lines.back().push_back(ch);
  }
  return true;
}

std::string renderLabel(const Label &label, unsigned width, bool hse,
                        std::vector<uint8_t> &raster) {
  pt_tape_geometry_t geometry{};
  if (width > 24 || pt_tape_geometry_tze(width, &geometry) != PT_OK ||
      (hse && width == 4))
    return "Unbekannte Kassettengröße.";
  int pins = geometry.print_pins;
  if (hse) { // Brother Raster Command Reference v1.11, p. 21.
    if (width == 6 || width == 12)
      pins -= 4;
    if (width == 9)
      pins -= 2;
    if (width == 18)
      pins -= 6;
  }
  if (!label.qr.empty() && !label.dataMatrix.empty())
    return "QR oder Data Matrix auswählen.";
  if (label.dataMatrix.size() > 512 || label.text.size() > 512 ||
      label.qr.size() > 512 ||
      (label.text.find_first_not_of(" \n") == std::string::npos &&
       label.qr.empty() && label.dataMatrix.empty()))
    return "Text oder Code-Inhalt angeben (je maximal 512 UTF-8-Bytes).";
  std::vector<std::vector<int>> lines;
  if (!textLines(label.text, lines))
    return "Text unterstützt druckbare Latin-1-Zeichen und bis zu zwei Zeilen.";
  if (!std::isfinite(label.textSizeMm) || label.textSizeMm < 0 ||
      label.textSizeMm > 18 ||
      (label.textSizeMm && (label.textSizeMm < 1.7 || lines.empty())))
    return "Texthöhe für vorhandenen Text zwischen 1,7 und 18 mm angeben.";
  // Use the actual outline bounds for automatic sizing, like the web editor.
  // Explicit mm values describe the whole line including ascenders/descenders.
  stbtt_fontinfo font{};
  struct Glyph {
    int index, x, y, width, height;
  };
  std::vector<Glyph> glyphs;
  float scale = 0;
  int textWidth = 0;
  if (!lines.empty()) {
    if (!stbtt_InitFont(&font, fontBytes, 0))
      return "Etikettenschrift ungültig.";
    const int available = pins / int(lines.size());
    const int lineHeight = label.textSizeMm
                               ? std::lround(label.textSizeMm * DotsPerMm)
                               : available;
    if (lineHeight < 12 || lineHeight > available)
      return "Texthöhe passt nicht zur Zeilenzahl und Bandbreite.";
    int asc, desc;
    stbtt_GetFontVMetrics(&font, &asc, &desc, nullptr);
    if (!label.textSizeMm) {
      // A punctuation-only label still uses a sensible cap height.
      stbtt_GetCodepointBox(&font, 'H', nullptr, nullptr, nullptr, &asc);
      desc = 0;
    }
    for (auto &line : lines) {
      for (auto &ch : line) {
        ch = stbtt_FindGlyphIndex(&font, ch);
        int bottom, top;
        if (stbtt_GetGlyphBox(&font, ch, nullptr, &bottom, nullptr, &top)) {
          asc = std::max(asc, top);
          desc = std::min(desc, bottom);
        }
      }
    }
    scale = float(lineHeight - 1) / (asc - desc);
    int baseline = (pins - int(lines.size()) * lineHeight) / 2 +
                   int(std::ceil(asc * scale));
    for (const auto &line : lines) {
      float pen = 0;
      int left = 0, right = 0, previous = 0;
      const auto start = glyphs.size();
      for (int index : line) {
        pen += scale * stbtt_GetGlyphKernAdvance(&font, previous, index);
        int x0, y0, x1, y1, advance;
        stbtt_GetGlyphBitmapBox(&font, index, scale, scale, &x0, &y0, &x1, &y1);
        const int x = int(std::lround(pen)) + x0;
        glyphs.push_back({index, x, baseline + y0, x1 - x0, y1 - y0});
        left = std::min(left, x);
        right = std::max(right, x + x1 - x0);
        stbtt_GetGlyphHMetrics(&font, index, &advance, nullptr);
        pen += scale * advance;
        previous = index;
      }
      for (size_t i = start; i < glyphs.size(); ++i)
        glyphs[i].x -= left;
      textWidth =
          std::max(textWidth, std::max(right, int(std::lround(pen))) - left);
      baseline += lineHeight;
    }
  }

  Matrix matrix;
  bool dm = !label.dataMatrix.empty();
  auto issue = encodeMatrix(dm ? label.dataMatrix : label.qr, dm, pins, matrix);
  if (!issue.empty())
    return issue;
  const int matrixWidth = matrix.width + 2 * matrix.quiet;
  const int gap = (textWidth && matrixWidth) ? 4 : 0;
  int content = textWidth + gap + matrixWidth * matrix.scale;
  const double maxMm = hse ? 500 : 1000;
  if (!std::isfinite(label.lengthMm) || label.lengthMm < 0 ||
      (label.lengthMm && (label.lengthMm < 24.5 || label.lengthMm > maxMm)))
    return "Länge für Einzelschnitt ab 24,5 mm bis 500 mm (HSe) oder 1000 mm "
           "(TZe) angeben.";
  const int total =
      label.lengthMm ? std::min<long>(hse ? 3543 : 7086,
                                      std::lround(label.lengthMm * DotsPerMm))
                     : std::max(MinCutDots, content + CutterMargins);
  const int cols = total - CutterMargins;
  if (content > cols || total > (hse ? 3543 : 7086))
    return "Inhalt zu lang. Text verkleinern, Inhalt kürzen oder Etikett "
           "verlängern.";
  // On 6 mm TZe the unprinted tape edges count towards the quiet zone.
  // Enlarge only within the original cut length and without reducing the text.
  constexpr int largerScale = 3;
  const int largerContent = textWidth + gap + matrixWidth * largerScale;
  if (dm && width == 6 && !hse && matrix.height * largerScale <= pins &&
      (matrix.height + 2 * matrix.quiet) * largerScale <=
          std::lround(width * DotsPerMm) &&
      largerContent <= cols) {
    matrix.scale = largerScale;
    content = largerContent;
  }
  raster.assign(size_t(cols) * 16, 0);
  auto dot = [&](int x, int y) {
    const int pin = (128 - pins) / 2 + y;
    raster[x * 16 + pin / 8] |= 0x80 >> (pin % 8);
  };
  const int left = (cols - content) / 2;
  std::vector<uint8_t> coverage;
  for (const auto &g : glyphs) {
    if (!g.width || !g.height)
      continue;
    coverage.resize(g.width * g.height);
    stbtt_MakeGlyphBitmap(&font, coverage.data(), g.width, g.height, g.width,
                          scale, scale, g.index);
    for (int y = 0; y < g.height; ++y)
      for (int x = 0; x < g.width; ++x)
        if (coverage[y * g.width + x] >= TextCoverageThreshold)
          dot(left + g.x + x, g.y + y);
  }
  const int codeLeft = left + textWidth + gap + matrix.quiet * matrix.scale;
  const int codeTop = (pins - matrix.height * matrix.scale) / 2;
  for (int y = 0; y < matrix.height; ++y)
    for (int x = 0; x < matrix.width; ++x)
      if (matrix.modules[y * matrix.width + x])
        for (int dy = 0; dy < matrix.scale; ++dy)
          for (int dx = 0; dx < matrix.scale; ++dx)
            dot(codeLeft + x * matrix.scale + dx,
                codeTop + y * matrix.scale + dy);
  return {};
}
} // namespace p700
