/**
 * Trộn điểm DTW (cử chỉ giống từ nào) với điểm N-gram (từ nào hợp ngữ cảnh).
 *
 *   điểm cuối = (1 − λ)·ln P_dtw + λ·ln P_ngram
 *
 * P_dtw là softmax trên KHOẢNG CÁCH DTW của các ứng viên trong cùng một gói
 * (board gửi score = 1/(1+distance), nên distance = 1/score − 1).
 * Nhiệt độ τ quyết định khoảng cách chênh nhau bao nhiêu thì DTW coi là "chắc".
 *
 * LƯU Ý: λ và τ là giá trị khởi đầu, CHƯA được chỉnh bằng dữ liệu gói từ thật
 * (chưa có mạch). Chỉnh hai hằng số này sau khi có dữ liệu đo.
 */
export const DTW_FUSION_LAMBDA = 0.2     // phần của N-gram; 1 = chỉ N-gram, 0 = chỉ DTW
export const DTW_FUSION_TEMPERATURE = 0.05

const MIN_SCORE = 1e-6

/** Xác suất DTW của từng ứng viên (tổng = 1), điểm cao hơn (khoảng cách nhỏ hơn) thì xác suất lớn hơn. */
export function dtwProbabilities(scores: number[], temperature = DTW_FUSION_TEMPERATURE): number[] {
  if (!scores.length) return []
  const distances = scores.map((score) => {
    const s = Math.min(1, Math.max(MIN_SCORE, Number.isFinite(score) ? score : MIN_SCORE))
    return 1 / s - 1
  })
  const nearest = Math.min(...distances)
  const weights = distances.map((d) => Math.exp(-(d - nearest) / temperature))
  const sum = weights.reduce((a, b) => a + b, 0)
  return weights.map((w) => w / sum)
}

export function fuse(lnDtw: number, lnNgram: number, lambda = DTW_FUSION_LAMBDA): number {
  return (1 - lambda) * lnDtw + lambda * lnNgram
}
