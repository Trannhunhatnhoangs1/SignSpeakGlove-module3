import { DTW_FUSION_LAMBDA, DTW_FUSION_TEMPERATURE, dtwProbabilities, fuse } from "./fusion"

export interface QueryDatabase {
  query(sql: string, params?: string[]): Promise<Record<string, string | number | null>[]>
  close(): Promise<void>
}

export const tokenize = (text: string) =>
  text.normalize("NFC").toLowerCase().match(/\p{L}+/gu) ?? []

/** Async port of ngram.py. Context totals are precomputed on the development PC. */
export class NgramSelector {
  private history: string[] = []
  private cache = new Map<string, number>()
  private total = 0
  private vocab = 0
  private trigram = false
  private constructor(private db: QueryDatabase) {}

  static async create(db: QueryDatabase) {
    const selector = new NgramSelector(db)
    const tables = (await db.query("SELECT name FROM sqlite_master WHERE type='table'"))
      .map((row) => String(row.name))
    if (!["unigrams", "bigrams", "model_stats", "context_bigrams"].every((t) => tables.includes(t))) {
      throw new Error("DB chưa được chuẩn bị: chạy pnpm model:import.")
    }
    selector.trigram = tables.includes("trigrams")
    if (selector.trigram && !tables.includes("context_trigrams")) {
      throw new Error("Thiếu bảng context_trigrams.")
    }
    const stats = (await db.query("SELECT total,vocab FROM model_stats WHERE id=1"))[0]
    selector.total = Number(stats?.total ?? 0)
    selector.vocab = Number(stats?.vocab ?? 0)
    if (selector.total <= 0 || selector.vocab <= 0) {
      throw new Error("DB đang rỗng. Thêm database thật rồi build lại APK.")
    }
    return selector
  }

  private async scalar(sql: string, params: string[] = []): Promise<number> {
    const key = JSON.stringify([sql, params])
    const cached = this.cache.get(key)
    if (cached !== undefined) return cached
    const value = Number((await this.db.query(sql, params))[0]?.n ?? 0)
    if (!Number.isFinite(value) || value < 0) throw new Error("Tần suất n-gram không hợp lệ.")
    if (this.cache.size >= 8192) this.cache.clear()
    this.cache.set(key, value)
    return value
  }

  private async probability(word: string, history: string[]) {
    const unigram = await this.scalar("SELECT count AS n FROM unigrams WHERE word=?", [word])
    let score = 0.1 * (unigram + 1) / (this.total + this.vocab + 1)
    let weights = 0.1
    for (const [size, weight] of [[1, 0.3], [2, 0.6]]) {
      if (history.length < size || (size === 2 && !this.trigram)) continue
      const context = history.slice(-size)
      const table = size === 1 ? "bigrams" : "trigrams"
      const where = context.map((_, i) => `w${i + 1}=?`).join(" AND ")
      const total = await this.scalar(`SELECT total AS n FROM context_${table} WHERE ${where}`, context)
      if (!total) continue
      const count = await this.scalar(
        `SELECT count AS n FROM ${table} WHERE ${where} AND w${size + 1}=?`,
        [...context, word],
      )
      score += weight * count / total
      weights += weight
    }
    return score / weights
  }

  private async evaluate(candidate: string) {
    let history = [...this.history]
    const scores: number[] = []
    for (const part of candidate.split(/([.!?;\r\n…]+)/u)) {
      if (/^[.!?;\r\n…]+$/u.test(part)) history = []
      else for (const token of tokenize(part)) {
        scores.push(Math.log(await this.probability(token, history)))
        history = [...history, token].slice(-2)
      }
    }
    return {
      score: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : -Infinity,
      history,
    }
  }

  /** Caller must serialize pick/reset/close. History commits only on success. */
  async pick(candidates: string[]) {
    let chosen = ""
    let best = -Infinity
    let next = this.history
    for (const candidate of candidates.map((c) => c.trim()).filter((c) => tokenize(c).length)) {
      const result = await this.evaluate(candidate)
      if (result.score > best) {
        chosen = candidate
        best = result.score
        next = result.history
      }
    }
    this.history = next
    return chosen
  }

  /**
   * Chọn ứng viên theo CẢ điểm DTW của găng lẫn ngữ cảnh N-gram (xem fusion.ts).
   * lambda = 1 cho kết quả giống pick() (chỉ N-gram); lambda = 0 chỉ dựa vào DTW.
   */
  async pickScored(
    items: { text: string; score: number }[],
    options: { lambda?: number; temperature?: number } = {},
  ) {
    const lambda = options.lambda ?? DTW_FUSION_LAMBDA
    const temperature = options.temperature ?? DTW_FUSION_TEMPERATURE
    const usable = items
      .map((item) => ({ ...item, text: item.text.trim() }))
      .filter((item) => tokenize(item.text).length)
    const dtw = dtwProbabilities(usable.map((item) => item.score), temperature)
    let chosen = ""
    let best = -Infinity
    let next = this.history
    for (let i = 0; i < usable.length; i++) {
      const result = await this.evaluate(usable[i].text)
      const total = fuse(Math.log(dtw[i]), result.score, lambda)
      if (total > best) {
        chosen = usable[i].text
        best = total
        next = result.history
      }
    }
    this.history = next
    return chosen
  }

  reset() { this.history = [] }
  async close() { this.cache.clear(); await this.db.close() }
}
