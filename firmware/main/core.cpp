// Adapted from Niun/keyboard-server (MIT).
#include "core.hpp"
#include <algorithm>
namespace p700 {
bool parseVersion(const std::string &text, Version &v) {
  size_t pos = (!text.empty() && text[0] == 'v') ? 1 : 0;
  for (unsigned i = 0; i < 3; i++) {
    size_t start = pos;
    unsigned value = 0;
    while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') {
      if (value > 9999)
        return false;
      value = value * 10 + unsigned(text[pos++] - '0');
    }
    if (start == pos || (pos - start > 1 && text[start] == '0'))
      return false;
    v.parts[i] = value;
    if (i < 2 && (pos >= text.size() || text[pos++] != '.'))
      return false;
  }
  return pos == text.size();
}
bool newer(const std::string &next, const std::string &current) {
  Version n, c;
  return parseVersion(next, n) && parseVersion(current, c) && n.parts > c.parts;
}
bool validDigest(const std::string &s) {
  return s.size() == 64 && std::all_of(s.begin(), s.end(), [](char c) {
           return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
         });
}
bool validHostname(const std::string &s) {
  return !s.empty() && s.size() <= 63 && s.front() != '-' && s.back() != '-' &&
         std::all_of(s.begin(), s.end(), [](char c) {
           return (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-';
         });
}
bool validTitle(const std::string &s) {
  return !s.empty() && s.size() <= 96 &&
         s.find_first_not_of(' ') != std::string::npos &&
         std::all_of(s.begin(), s.end(),
                     [](unsigned char c) { return c >= 32 && c != 127; });
}
std::string origin(const std::string &s) {
  if (s.compare(0, 8, "https://") != 0)
    return {};
  size_t end = s.find('/', 8);
  std::string host = s.substr(8, end == std::string::npos ? end : end - 8);
  if (host.empty() || host.find_first_of("@?#\\ \t\r\n") != std::string::npos)
    return {};
  return "https://" + host;
}
bool validRepository(const std::string &s) {
  auto base = origin(s);
  if (base.empty())
    return false;
  auto path = s.substr(base.size());
  auto slash = path.find('/', 1);
  if (path.empty() || path.front() != '/' || slash == std::string::npos ||
      slash == 1 || slash == path.size() - 1 ||
      path.find('/', slash + 1) != std::string::npos)
    return false;
  return std::all_of(path.begin(), path.end(), [](char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
           (c >= '0' && c <= '9') || c == '/' || c == '_' || c == '-' ||
           c == '.';
  });
}
bool eligible(const Manifest &m, const std::string &installed,
              std::string &error) {
  if (m.manifestVersion != 1 || m.hardware != Hardware || m.layout != Layout ||
      m.schema != 1)
    error = "Release passt nicht zu Hardware oder Layout";
  else if (!newer(m.version, installed))
    error = "Nur neuere stabile Versionen installieren";
  else if (m.size < 4096 || m.size > MaxImage || !validDigest(m.sha256))
    error = "Ungültige Größe oder SHA-256";
  else if (m.url.size() > 384 || origin(m.url).empty() ||
           m.url.find_first_of("\\ \r\n") != std::string::npos)
    error = "Ungültige Download-URL";
  else {
    error.clear();
    return true;
  }
  return false;
}
} // namespace p700
