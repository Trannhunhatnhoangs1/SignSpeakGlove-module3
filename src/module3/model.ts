import { Capacitor, registerPlugin } from "@capacitor/core"
import { NgramSelector, type QueryDatabase } from "./ngram"

interface NativeDatabase {
  open(): Promise<{ revision: string }>
  query(options: { sql: string; params: string[] }): Promise<{
    rows: Record<string, string | number | null>[]
  }>
  close(): Promise<void>
}

const native = registerPlugin<NativeDatabase>("NgramDatabase")

/** Large models stay on disk; only small SELECT results cross the native bridge. */
export async function loadModel() {
  if (Capacitor.getPlatform() !== "android") {
    throw new Error("N-gram DB lớn chỉ chạy trên APK Android. Preview web vẫn xem giao diện/kiểm thử TTS; không nạp toàn DB vào RAM.")
  }
  await native.open()
  const db: QueryDatabase = {
    query: async (sql, params = []) => (await native.query({ sql, params })).rows,
    close: () => native.close(),
  }
  try { return await NgramSelector.create(db) }
  catch (error) { await db.close(); throw error }
}
