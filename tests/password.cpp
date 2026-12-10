#include "password.hpp"
#include <openssl/evp.h>
#include <cassert>
#include <iostream>
#include <vector>

static std::string derive(const std::string &password, const std::string &salt, unsigned rounds) {
  unsigned char bytes[32];
  assert(PKCS5_PBKDF2_HMAC(password.data(), password.size(),
      reinterpret_cast<const unsigned char *>(salt.data()), salt.size(),
      rounds, EVP_sha256(), sizeof(bytes), bytes) == 1);
  std::string hex;
  for (const auto byte : bytes) {
    hex += "0123456789abcdef"[byte >> 4];
    hex += "0123456789abcdef"[byte & 15];
  }
  return hex;
}
int main() {
  using namespace p700;
  const std::string password = "test-passphrase", salt = "00112233445566778899aabbccddeeff";
  // Independently generated with Python hashlib.pbkdf2_hmac, not this helper.
  const std::string legacy = "d452e3f96b9871ffdbe2f5be4c500747ebb4c0402fc44bbc2c546233fd9afeaa";
  const std::string fast = "e4e3da0f3f55e148de278f647d2474878c9103028b77c552fca3baae1ebfb571";
  std::vector<unsigned> calls;
  const auto tracked = [&](const auto &p, const auto &s, unsigned rounds) {
    calls.push_back(rounds);
    return derive(p, s, rounds);
  };
  auto result = verifyStoredPassword(password, salt, legacy, "", tracked);
  assert(result.accepted && result.migratedFastHash == fast);
  assert((calls == std::vector<unsigned>{50000, 1000}));
  calls.clear();
  result = verifyStoredPassword(password, salt, legacy, fast, tracked);
  assert(result.accepted && result.migratedFastHash.empty());
  assert((calls == std::vector<unsigned>{1000}));
  calls.clear();
  result = verifyStoredPassword("wrong-password", salt, legacy, fast, tracked);
  assert(!result.accepted && result.migratedFastHash.empty());
  assert((calls == std::vector<unsigned>{1000})); // Never retry the expensive path.
  calls.clear();
  result = verifyStoredPassword("wrong-password", salt, legacy, "", tracked);
  assert(!result.accepted && result.migratedFastHash.empty());
  assert((calls == std::vector<unsigned>{50000}));
  calls.clear();
  assert(!verifyStoredPassword("", salt, legacy, fast, tracked).accepted);
  assert(!verifyStoredPassword(std::string(129, 'x'), salt, legacy, fast, tracked).accepted);
  assert(calls.empty());
  // A fast verifier never authenticates against a different salt or stale hash.
  assert(!verifyStoredPassword(password, "different-salt", legacy, fast, tracked).accepted);
  assert(!verifyStoredPassword(password, salt, legacy, std::string(64, '0'), tracked).accepted);
  assert(!equalPasswordDigest(fast, fast.substr(1)));
  assert(!equalPasswordDigest(fast, "0" + fast.substr(1)));
  assert(derive(password, salt, PasswordLegacyRounds) == legacy); // Rollback record unchanged.
  const std::string unicode = "Prüfpasswort-äöü";
  const auto newFast = derive(unicode, salt, PasswordFastRounds);
  assert(verifyStoredPassword(unicode, salt, "", newFast, tracked).accepted);
  std::cout << "Password: known PBKDF2 vectors, legacy migration, fast/wrong login, no slow fallback, bounds and UTF-8 passed\n";
}
