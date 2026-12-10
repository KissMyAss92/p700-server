#include "jobs.hpp"
#include <algorithm>
namespace p700 {
uint32_t crc32(const uint8_t *p, size_t n) {
  uint32_t c = 0xffffffff;
  for (size_t i = 0; i < n; i++) {
    c ^= p[i];
    for (int b = 0; b < 8; b++)
      c = (c >> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  }
  return c ^ 0xffffffff;
}
bool RasterUpload::begin(const std::string &key, size_t bytes, uint32_t crc,
                         size_t limit) {
  if (key.size() < 8 || key.size() > 64 ||
      !std::all_of(key.begin(), key.end(),
                   [](char c) {
                     return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') ||
                            c == '-';
                   }) ||
      bytes < 16 || bytes > limit || limit > MaxBatch || bytes % 16)
    return false;
  if (!id.empty())
    return false;
  data.reserve(bytes);
  id = key;
  expected = bytes;
  checksum = crc;
  data.clear();
  return true;
}
bool RasterUpload::append(const std::string &key, size_t offset,
                          const uint8_t *p, size_t n) {
  if (key != id || id.empty() || n == 0 || offset > expected ||
      n > expected - offset)
    return false;
  if (offset < data.size())
    return offset + n <= data.size() &&
           std::equal(p, p + n, data.begin() + offset);
  if (offset != data.size())
    return false;
  data.insert(data.end(), p, p + n);
  return true;
}
bool RasterUpload::complete() const {
  return !id.empty() && data.size() == expected &&
         crc32(data.data(), data.size()) == checksum;
}
void RasterUpload::clear() {
  id.clear();
  std::vector<uint8_t>().swap(data);
  expected = 0;
  checksum = 0;
}
} // namespace p700
