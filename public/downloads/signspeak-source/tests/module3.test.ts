import { test } from "node:test"
import assert from "node:assert/strict"
import initSqlJs from "sql.js"
import { NgramSelector, tokenize, type QueryDatabase } from "../src/module3/ngram"
import { ackBytes, FrameReceiver, PacketDedup, parsePacket } from "../src/module3/protocol"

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
  assert.deepEqual(tokenize("TÔI"), ["tôi"])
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
