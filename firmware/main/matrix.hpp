#pragma once
#include <cstdint>
#include <string>
#include <vector>
namespace p700 {
struct Matrix {
  int width = 0, height = 0, quiet = 0, scale = 0;
  std::vector<uint8_t> modules;
};
std::string encodeMatrix(const std::string &payload, bool dataMatrix, int pins,
                         Matrix &out);
} // namespace p700
