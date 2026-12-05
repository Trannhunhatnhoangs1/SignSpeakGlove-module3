import { test } from "node:test"
import assert from "node:assert/strict"
import initSqlJs from "sql.js"
import { NgramSelector, tokenize, type QueryDatabase } from "../src/module3/ngram"
import { ackBytes, FrameReceiver, PacketDedup, parsePacket } from "../src/module3/protocol"
import { compose, displayLabel, isLetterLabel, pickLetter } from "../src/module3/labels"
import { dtwProbabilities } from "../src/module3/fusion"
import { Reconnector, RECONNECT_DELAYS_MS } from "../src/module3/reconnect"

test("async SQLite selector chooses context; fixture is only test data", async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database()
  db.run(`
    CREATE TABLE unigrams(word TEXT PRIMARY KEY,count INTEGER);
    INSERT INTO unigrams VALUES ('tôi',100),('ăn',100),('cơm',100),('sủa',1);
    CREATE TABLE bigrams(w1 TEXT,w2 TEXT,count INTEGER,PRIMARY KEY(w1,w2));
    INSERT INTO bigrams VALUES ('tôi','ăn',100),('ăn','cơm',100);
    CREATE TABLE context_bigrams(w1 TEXT PRIMARY KEY,total INTEGER);
    INSERT INTO context_bigrams SELECT w1,SUM(count) FROM bigrams GROUP BY w1;
    CREATE TABLE model_stats(id INTEGER PRIMARY KEY,total INTEGER,vocab INTEGER);
    INSERT INTO model_stats VALUES(1,301,4);
  `)
  const adapter: QueryDatabase = {
    query: async (sql, params = []) => {
      const statement = db.prepare(sql)
      try {
        statement.bind(params)
        const rows = []
        while (statement.step()) rows.push(statement.getAsObject())
        return rows as Record<string, string | number | null>[]
      } finally { statement.free() }
    },
    close: async () => db.close(),
  }
  const selector = await NgramSelector.create(adapter)
  assert.equal(await selector.pick(["tôi"]), "tôi")
  assert.equal(await selector.pick(["sủa", "ăn"]), "ăn")
  assert.equal(await selector.pick(["hơm", "cơm"]), "cơm")
  assert.equal(await selector.pick(["!!!", ""]), "")
  selector.reset()
  assert.equal(await selector.pick(["xin chào"]), "xin chào")
  assert.deepEqual(tokenize("TÔI"), ["tôi"])
  await selector.close()
})

test("a schema-only placeholder never enables recognition", async () => {
  const adapter: QueryDatabase = {
    query: async (sql) => sql.includes("sqlite_master")
      ? ["unigrams", "bigrams", "model_stats", "context_bigrams"].map((name) => ({ name }))
      : [{ total: 0, vocab: 0 }],
    close: async () => {},
  }
  await assert.rejects(NgramSelector.create(adapter), /rỗng/)
})

test("split UTF-8, DataView offsets, and retry resynchronization", () => {
  const lines: string[] = []
  const errors: Error[] = []
  const receiver = new FrameReceiver((line) => lines.push(line), (e) => errors.push(e))
  const bytes = new TextEncoder().encode('\n{"text":"tôi ăn cơm"}\n')
  for (const byte of bytes) {
    const padded = new Uint8Array([255, byte, 255])
    receiver.push(new DataView(padded.buffer, 1, 1))
  }
  assert.deepEqual(lines, ['{"text":"tôi ăn cơm"}'])
  assert.equal(errors.length, 0)
  receiver.push(new DataView(new TextEncoder().encode("broken").buffer))
  receiver.push(new DataView(new TextEncoder().encode('\n{"ok":true}\n').buffer))
  assert.equal(lines[lines.length - 1], '{"ok":true}')
})

test("packet validation, bounded frame, dedup and 17-byte ACK", () => {
  const packet = parsePacket(JSON.stringify({
    v: 1, type: "candidates", session: "1234abcd", seq: 1,
    items: [{ text: "ăn", score: 0.8 }],
  }))
  const dedup = new PacketDedup()
  assert.equal(dedup.has(packet), false)
  dedup.commit(packet)
  assert.equal(dedup.has(packet), true)
  assert.equal(dedup.has({ ...packet, seq: 2 }), false)
  assert.equal(dedup.has({ ...packet, session: "abcdef12" }), false)
  assert.equal(new TextDecoder().decode(ackBytes(packet)), "1234abcd:00000001")
  assert.equal(ackBytes(packet).length, 17)
  assert.throws(() => parsePacket('{"v":2}'))
  assert.throws(() => parsePacket(JSON.stringify({ ...packet, items: [null] })))
  let errors = 0
  const receiver = new FrameReceiver(() => {}, () => errors++)
  receiver.push(new DataView(new Uint8Array(4100).fill(65).buffer))
  assert.equal(errors, 1)
})

test("letter candidates: top DTW score wins; N-gram would wrongly prefer the common letter", async () => {
  const SQL = await initSqlJs()
  const db = new SQL.Database()
  db.run(`
    CREATE TABLE unigrams(word TEXT PRIMARY KEY,count INTEGER);
    INSERT INTO unigrams VALUES ('a',1000),('e',10);
    CREATE TABLE bigrams(w1 TEXT,w2 TEXT,count INTEGER,PRIMARY KEY(w1,w2));
    CREATE TABLE context_bigrams(w1 TEXT PRIMARY KEY,total INTEGER);
    CREATE TABLE model_stats(id INTEGER PRIMARY KEY,total INTEGER,vocab INTEGER);
    INSERT INTO model_stats VALUES(1,1010,2);
  `)
  const adapter: QueryDatabase = {
    query: async (sql, params = []) => {
      const statement = db.prepare(sql)
      try {
        statement.bind(params)
        const rows = []
        while (statement.step()) rows.push(statement.getAsObject())
        return rows as Record<string, string | number | null>[]
      } finally { statement.free() }
    },
    close: async () => db.close(),
  }
  const selector = await NgramSelector.create(adapter)
  const items = [{ text: "E", score: 0.8 }, { text: "A", score: 0.4 }]
  assert.equal(await selector.pick(items.map((i) => i.text)), "A") // lỗi cũ: bỏ qua điểm DTW
  assert.deepEqual(pickLetter(items), { text: "E", letter: true }) // sửa: theo điểm DTW
  await selector.close()
})

test("letter labels, DD → Đ, xin chao → xin chào, mixed packets use N-gram path", () => {
  assert.equal(isLetterLabel("A"), true)
  assert.equal(isLetterLabel("DD"), true)
  assert.equal(isLetterLabel("Dd"), false)
  assert.equal(isLetterLabel("xin chao"), false)
  assert.equal(displayLabel("DD"), "Đ")
  assert.equal(displayLabel("xin chao"), "xin chào")
  assert.equal(displayLabel("tôi"), "tôi")
  assert.deepEqual(pickLetter([{ text: "DD", score: 0.9 }, { text: "D", score: 0.5 }]), { text: "Đ", letter: true })
  assert.equal(pickLetter([{ text: "A", score: 0.9 }, { text: "tôi", score: 0.5 }]), null)
  assert.equal(pickLetter([]), null)
})

test("compose: consecutive letters are spelled into one lowercase word", () => {
  const L = (text: string) => ({ text, letter: true })
  const W = (text: string) => ({ text, letter: false })
  assert.equal(compose([L("A"), L("N")]), "an")
  assert.equal(compose([L("Đ"), L("A"), L("U")]), "đau")
  assert.equal(compose([W("xin chào"), L("A"), L("N")]), "xin chào an")
  assert.equal(compose([L("A"), W("tôi"), L("B")]), "a tôi b")
  assert.equal(compose([]), "")
})

test("FrameReceiver reports when the first chunk of a frame arrived", () => {
  const times: number[] = []
  const receiver = new FrameReceiver((_line, startedAt) => times.push(startedAt), () => {})
  const before = performance.now()
  receiver.push(new DataView(new TextEncoder().encode('\n{"a"').buffer))
  receiver.push(new DataView(new TextEncoder().encode(':1}\n').buffer))
  assert.equal(times.length, 1)
  assert.ok(times[0] >= before && times[0] <= performance.now())
})

async function fusionSelector() {
  const SQL = await initSqlJs()
  const db = new SQL.Database()
  db.run(`
    CREATE TABLE unigrams(word TEXT PRIMARY KEY,count INTEGER);
    INSERT INTO unigrams VALUES ('tôi',5000),('đau',1000),('đâu',1000);
    CREATE TABLE bigrams(w1 TEXT,w2 TEXT,count INTEGER,PRIMARY KEY(w1,w2));
    INSERT INTO bigrams VALUES ('tôi','đâu',400),('tôi','đau',4);
    CREATE TABLE context_bigrams(w1 TEXT PRIMARY KEY,total INTEGER);
    INSERT INTO context_bigrams VALUES ('tôi',5000);
    CREATE TABLE model_stats(id INTEGER PRIMARY KEY,total INTEGER,vocab INTEGER);
    INSERT INTO model_stats VALUES(1,20000,3);
  `)
  const adapter: QueryDatabase = {
    query: async (sql, params = []) => {
      const statement = db.prepare(sql)
      try {
        statement.bind(params)
        const rows = []
        while (statement.step()) rows.push(statement.getAsObject())
        return rows as Record<string, string | number | null>[]
      } finally { statement.free() }
    },
    close: async () => db.close(),
  }
  const selector = await NgramSelector.create(adapter)
  // Nạp ngữ cảnh "tôi" để N-gram ưu tiên "đâu" (ln P: -2.6 so với -4.3).
  assert.equal(await selector.pick(["tôi"]), "tôi")
  return selector
}

test("dtwProbabilities: sums to 1, ranks by distance, tolerates ties and zero scores", () => {
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
  assert.deepEqual(dtwProbabilities([]), [])
  const tie = dtwProbabilities([0.9, 0.9])
  assert.ok(Math.abs(tie[0] - 0.5) < 1e-12 && Math.abs(sum(tie) - 1) < 1e-12)
  const ranked = dtwProbabilities([0.95, 0.88, 0.5])
  assert.ok(ranked[0] > ranked[1] && ranked[1] > ranked[2] && Math.abs(sum(ranked) - 1) < 1e-12)
  const zero = dtwProbabilities([0, 1])
  assert.ok(Number.isFinite(zero[0]) && zero[1] > 0.99)
})

test("pickScored: a clear DTW lead beats a mild N-gram preference", async () => {
  const selector = await fusionSelector()
  // DTW thấy "đau" rõ hơn hẳn; N-gram chỉ hơi nghiêng về "đâu".
  assert.equal(await selector.pickScored([{ text: "đau", score: 0.95 }, { text: "đâu", score: 0.88 }]), "đau")
  await selector.close()
})

test("pickScored: N-gram breaks a near-tie in DTW", async () => {
  const selector = await fusionSelector()
  assert.equal(await selector.pickScored([{ text: "đau", score: 0.93 }, { text: "đâu", score: 0.92 }]), "đâu")
  await selector.close()
})

test("pickScored: lambda=1 behaves like pick() (N-gram only), lambda=0 follows DTW only", async () => {
  const items = [{ text: "đau", score: 0.99 }, { text: "đâu", score: 0.80 }]
  const a = await fusionSelector()
  assert.equal(await a.pickScored(items, { lambda: 1 }), "đâu")
  await a.close()
  const b = await fusionSelector()
  assert.equal(await b.pickScored(items, { lambda: 0 }), "đau")
  await b.close()
  const c = await fusionSelector()
  assert.equal(await c.pickScored([{ text: "...", score: 0.9 }, { text: "đau", score: 0.5 }]), "đau") // bỏ ứng viên không có chữ
  await c.close()
})

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Chờ đến khi điều kiện đúng thay vì ngủ một khoảng cố định.
 * Nếu event loop bị đứng (GC, antivirus, WASM...), test chỉ chậm chứ không sai.
 */
async function waitFor(cond: () => boolean, timeoutMs = 2000) {
  const start = Date.now()
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor: quá thời gian chờ")
    await sleep(5)
  }
}

function recorder() {
  const log = { attempts: [] as string[], success: 0, giveUp: 0 }
  return {
    log,
    events: {
      onAttempt: (n: number, total: number) => log.attempts.push(`${n}/${total}`),
      onSuccess: () => { log.success++ },
      onGiveUp: () => { log.giveUp++ },
    },
  }
}

test("Reconnector: default backoff is 1, 2, 4, 8, 8 seconds (5 attempts)", () => {
  assert.deepEqual(RECONNECT_DELAYS_MS, [1000, 2000, 4000, 8000, 8000])
})

test("Reconnector: succeeds on the 3rd attempt and stops retrying", async () => {
  const { log, events } = recorder()
  let calls = 0
  const reconnector = new Reconnector(async () => { if (++calls < 3) throw new Error("chưa thấy găng") }, events, [2, 2, 2, 2, 2])
  reconnector.start()
  assert.equal(reconnector.isActive(), true)
  await waitFor(() => log.success + log.giveUp > 0)
  assert.deepEqual(log.attempts, ["1/5", "2/5", "3/5"])
  assert.equal(calls, 3)
  assert.equal(log.success, 1)
  assert.equal(log.giveUp, 0)
  assert.equal(reconnector.isActive(), false)
})

test("Reconnector: gives up after all attempts fail", async () => {
  const { log, events } = recorder()
  const reconnector = new Reconnector(async () => { throw new Error("mất tín hiệu") }, events, [2, 2, 2])
  reconnector.start()
  await waitFor(() => log.giveUp > 0)
  assert.deepEqual(log.attempts, ["1/3", "2/3", "3/3"])
  assert.equal(log.giveUp, 1)
  assert.equal(log.success, 0)
  assert.equal(reconnector.isActive(), false)
})

test("Reconnector: stop() (user disconnect) cancels pending attempts", async () => {
  const { log, events } = recorder()
  let calls = 0
  const reconnector = new Reconnector(async () => { calls++ }, events, [20, 20])
  reconnector.start()
  reconnector.stop()
  await sleep(80) // test âm tính: chỉ cần chờ đủ lâu để chắc chắn không có gì xảy ra
  assert.equal(calls, 0)
  assert.deepEqual(log.attempts, [])
  assert.equal(log.success + log.giveUp, 0)
  assert.equal(reconnector.isActive(), false)
})

test("Reconnector: start() twice does not run two chains; stop() during an attempt hides its result", async () => {
  const a = recorder()
  let calls = 0
  const single = new Reconnector(async () => { calls++; throw new Error("x") }, a.events, [5])
  single.start()
  single.start()
  await waitFor(() => a.log.giveUp > 0)
  await sleep(30) // chờ thêm để chắc chắn không có chuỗi thứ hai nào chạy muộn
  assert.equal(calls, 1)
  assert.equal(a.log.giveUp, 1)

  const b = recorder()
  const slow = new Reconnector(async () => { await sleep(30) }, b.events, [2])
  slow.start()
  await waitFor(() => b.log.attempts.length > 0) // chắc chắn đã vào giữa lần thử rồi mới ngắt
  slow.stop() // người dùng ngắt giữa lúc đang thử
  await sleep(60)
  assert.equal(b.log.success, 0)
})

test("displayLabel restores Vietnamese for every DTW v2 word label (with or without underscore)", () => {
  const expected: Record<string, string> = {
    an: "ăn", ban: "bạn", cam_on: "cảm ơn", "cam on": "cảm ơn", chao: "chào",
    tam_biet: "tạm biệt", "tam biet": "tạm biệt", toi: "tôi", uong: "uống",
  }
  for (const [raw, text] of Object.entries(expected)) assert.equal(displayLabel(raw), text)
  assert.equal(displayLabel("  Toi "), "tôi")
  assert.equal(displayLabel("tôi"), "tôi")           // nhãn đã có dấu giữ nguyên
  assert.equal(displayLabel("hẹn gặp lại"), "hẹn gặp lại")
  assert.equal(isLetterLabel("an"), false)            // từ đi đường N-gram + DTW, không phải chữ cái
})