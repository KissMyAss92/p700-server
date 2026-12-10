#pragma once
#include <string>
namespace p700 {
inline std::string browserSession(const std::string &cookies) {
  std::string result;
  size_t start = 0;
  while (start < cookies.size()) {
    const auto end = cookies.find(';', start);
    auto part = cookies.substr(start, end == std::string::npos ? end : end - start);
    const auto first = part.find_first_not_of(" \t");
    if (first != std::string::npos) part.erase(0, first);
    if (part.rfind("p700_session=", 0) == 0) {
      if (!result.empty()) return {};
      result = part.substr(13);
      if (result.size() != 48 || result.find_first_not_of("0123456789abcdef") != std::string::npos) return {};
    }
    if (end == std::string::npos) break;
    start = end + 1;
  }
  return result;
}
inline bool loginAsset(const std::string &path) {
  return path == "/login.html" || path == "/login.js" || path == "/style.css" ||
         path == "/fonts.css" || path == "/assets/logo.webp" || path == "/assets/sans-latin.woff";
}
}
