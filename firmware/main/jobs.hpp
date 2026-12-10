#pragma once
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>
namespace p700 {
inline constexpr size_t MaxRaster = 7086 * 16;
inline constexpr size_t MaxBatch = 2 * 1024 * 1024;
uint32_t crc32(const uint8_t *, size_t);
// Staging accepts only ordered, exact, bounded chunks. Duplicate data must
// match.
class RasterUpload {
public:
  bool begin(const std::string &id, size_t bytes, uint32_t crc,
             size_t limit = MaxRaster);
  bool append(const std::string &id, size_t offset, const uint8_t *bytes,
              size_t n);
  bool complete() const;
  void clear();
  std::string id;
  std::vector<uint8_t> data;
  size_t expected = 0;
  uint32_t checksum = 0;
};
} // namespace p700
