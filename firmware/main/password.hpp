#pragma once
#include <string>

namespace p700 {
// The optional v1 verifier is additive: old firmware can still use the original
// 50k-round record after an OTA rollback. Never fall back after a fast mismatch.
constexpr unsigned PasswordLegacyRounds = 50000;
constexpr unsigned PasswordFastRounds = 1000;
struct PasswordVerification {
  bool accepted = false;
  std::string migratedFastHash;
};
inline bool equalPasswordDigest(const std::string &a, const std::string &b) {
  if (a.size() != 64 || b.size() != 64) return false;
  unsigned difference = 0;
  for (size_t i = 0; i < a.size(); ++i)
    difference |= static_cast<unsigned char>(a[i]) ^ static_cast<unsigned char>(b[i]);
  return difference == 0;
}
template <class Derive>
PasswordVerification verifyStoredPassword(const std::string &password,
    const std::string &salt, const std::string &legacyHash,
    const std::string &fastHash, Derive derive) {
  if (password.empty() || password.size() > 128) return {};
  if (!fastHash.empty())
    return {equalPasswordDigest(derive(password, salt, PasswordFastRounds), fastHash), {}};
  if (!equalPasswordDigest(derive(password, salt, PasswordLegacyRounds), legacyHash))
    return {};
  return {true, derive(password, salt, PasswordFastRounds)};
}
} // namespace p700
