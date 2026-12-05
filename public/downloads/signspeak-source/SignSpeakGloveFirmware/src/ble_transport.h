#pragma once
#include <stddef.h>
void beginBleTransport();
void pumpBle();
void retryBleTransport();
bool enqueueCandidates(const char *const *texts, const float *scores, size_t count,
                       const char *type = "candidates");
