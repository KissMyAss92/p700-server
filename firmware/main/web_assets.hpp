#pragma once
#include <cstddef>
#include <cstdint>
namespace assets {
struct Asset {
  const char *path;
  const uint8_t *data;
  size_t size;
  const char *mime;
  bool compressed;
  const char *etag;
};
extern const Asset files[];
extern const size_t count;
} // namespace assets
