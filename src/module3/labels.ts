/**
 * Nhãn do Module 2 gửi là mã nội bộ của bộ mẫu DATN: chữ cái A..Y, "DD" (chữ Đ)
 * và "xin chao" (nhãn xin_chao đã bỏ dấu gạch dưới, không có dấu tiếng Việt).
 * N-gram học theo âm tiết nên KHÔNG dùng để chọn giữa các chữ cái: nó sẽ chọn chữ
 * phổ biến hơn trong corpus (ví dụ "a" thay vì "e") thay vì chữ giống cử chỉ hơn.
 */
export type Candidate = { text: string; score: number }
export type Token = { text: string; letter: boolean }

const LETTER = /^(?:DD|[A-Z])$/

export const isLetterLabel = (text: string) => LETTER.test(text.trim())

// Nhãn từ động của Module 2 (DTW v2) là mã không dấu, gạch dưới: an, ban, cam_on, ...
// Firmware đổi "_" thành khoảng trắng; ở đây phục hồi chữ tiếng Việt có dấu trước khi
// đưa vào N-gram và giọng đọc.
const WORD_LABELS: Record<string, string> = {
  "an": "ăn",
  "ban": "bạn",
  "cam on": "cảm ơn",
  "chao": "chào",
  "tam biet": "tạm biệt",
  "toi": "tôi",
  "uong": "uống",
  "xin chao": "xin chào", // bộ mẫu DATN cũ
}

export function displayLabel(text: string): string {
  const t = text.trim()
  if (t === "DD") return "Đ"
  return WORD_LABELS[t.toLowerCase().replace(/[_\s]+/g, " ")] ?? t
}

/** Gói chỉ gồm chữ cái: lấy ứng viên có điểm DTW cao nhất (score = 1/(1+distance)). */
export function pickLetter(items: Candidate[]): Token | null {
  if (!items.length || !items.every((item) => isLetterLabel(item.text))) return null
  let best = items[0]
  for (const item of items) if (item.score > best.score) best = item
  return { text: displayLabel(best.text), letter: true }
}

/** Chữ cái liền nhau ghép thành một từ viết thường (đánh vần); từ thường cách nhau bằng dấu cách. */
export function compose(tokens: Token[]): string {
  const parts: string[] = []
  let spelled = ""
  const flush = () => { if (spelled) parts.push(spelled); spelled = "" }
  for (const token of tokens) {
    if (token.letter) spelled += token.text.toLowerCase()
    else { flush(); parts.push(token.text) }
  }
  flush()
  return parts.join(" ").trim()
}
