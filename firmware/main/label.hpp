#pragma once
#include <cstdint>
#include <string>
#include <vector>

namespace p700 {
struct Label {
  std::string text, qr, dataMatrix;
  double textSizeMm = 0, lengthMm = 0; // Zero selects automatic sizing.
};
std::string renderLabel(const Label &, unsigned width, bool heatShrink,
                        std::vector<uint8_t> &raster);
} // namespace p700
