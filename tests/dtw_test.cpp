#include "../SignSpeakGloveFirmware/src/module2/dtw.h"
#include <cassert>
#include <cmath>
#include <iostream>
int main() {
  float a[75][11] = {}, b[75][11] = {};
  for (int i = 0; i < 20; i++) {
    a[i][0] = float(i) / 20;
    b[i][0] = float(i) / 20;
  }
  assert(signspeak::dtwDistance(a, 20, b, 20) == 0);
  for (int i = 0; i < 20; i++) b[i][1] = 1;
  assert(signspeak::dtwDistance(a, 20, b, 20) > 0.1f);
  assert(std::isinf(signspeak::dtwDistance(a, 0, b, 20)));
  assert(std::isinf(signspeak::dtwDistance(a, 76, b, 20)));
  a[0][0] = NAN;
  assert(std::isinf(signspeak::dtwDistance(a, 20, b, 20)));
  std::cout << "DTW host tests passed\n";
}
