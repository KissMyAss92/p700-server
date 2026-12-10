#pragma once
#include <array>
#include <cstddef>
#include <string>
namespace p700 {
inline constexpr const char *Hardware = "esp32s3-n16r8";
inline constexpr const char *Layout = "p700-n16-ab6m-v1";
inline constexpr size_t MaxImage = 0x600000;
struct Version {
  std::array<unsigned, 3> parts{};
};
bool parseVersion(const std::string &, Version &);
bool newer(const std::string &, const std::string &);
bool validDigest(const std::string &);
bool validHostname(const std::string &);
bool validTitle(const std::string &);
std::string origin(const std::string &);
bool validRepository(const std::string &);
struct Manifest {
  std::string version, hardware, layout, sha256, url, summary;
  unsigned schema = 0, manifestVersion = 0;
  size_t size = 0;
};
bool eligible(const Manifest &, const std::string &, std::string &);
} // namespace p700
