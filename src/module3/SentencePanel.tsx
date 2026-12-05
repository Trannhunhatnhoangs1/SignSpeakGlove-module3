import { useEffect, useRef, useState } from "react"
import type { NgramSelector } from "./ngram"
import { loadModel } from "./model"
import { ackBytes, FrameReceiver, PacketDedup, parsePacket } from "./protocol"
import { compose, displayLabel, pickLetter, type Token } from "./labels"

export type Module3Bridge = {
  receive: (value: DataView) => void
  resetTransport: () => void
}
type Props = {
  bridge: React.MutableRefObject<Module3Bridge | null>
  sendAck: (bytes: Uint8Array) => Promise<void>
  onSentence: (sentence: string) => void
}

export function SentencePanel({ bridge, sendAck, onSentence }: Props) {
  const [draft, setDraft] = useState("")
  const [status, setStatus] = useState("Đang mở database native…")
  const [error, setError] = useState("")
  const [latest, setLatest] = useState("")
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const model = useRef<NgramSelector | null>(null)
  const words = useRef<Token[]>([])
  const dedup = useRef(new PacketDedup())
  const queue = useRef<Promise<void>>(Promise.resolve())
  const pending = useRef(0)
  const alive = useRef(true)
  const callbacks = useRef({ sendAck, onSentence })
  callbacks.current = { sendAck, onSentence }

  const clear = () => {
    words.current = []
    model.current?.reset()
    setDraft("")
  }
  const finish = () => {
    const sentence = compose(words.current)
    if (sentence) callbacks.current.onSentence(sentence)
    clear()
  }
  // BLE retries, UI confirmation and async SQLite queries share one ordered queue.
  const enqueue = (task: () => Promise<void>) => {
    if (pending.current >= 16) {
      setError("Hàng đợi đang đầy; chưa ACK, board sẽ retry.")
      return
    }
    pending.current++
    setBusy(true)
    queue.current = queue.current.then(async () => {
      if (alive.current) await task()
    }).catch((e) => {
      if (alive.current) setError(String(e))
    }).finally(() => {
      pending.current--
      if (alive.current) setBusy(pending.current > 0)
    })
  }

  useEffect(() => {
    let cancelled = false
    alive.current = true
    // Initialization is also queued, so StrictMode cleanup cannot close a newer DB.
    queue.current = queue.current.then(async () => {
      if (cancelled) return
      try {
        const selector = await loadModel()
        if (cancelled) { await selector.close(); return }
        model.current = selector
        setReady(true)
        setStatus("SQLite native • DB trên bộ nhớ máy • xử lý offline")
      } catch (e) {
        if (!cancelled) {
          setStatus("Chưa sẵn sàng nhận dạng ngôn ngữ")
          setError(String(e))
        }
      }
    })
    const receiver = new FrameReceiver((line, startedAt) => {
      const packet = parsePacket(line)
      enqueue(async () => {
        let note = ""
        if (!dedup.current.has(packet)) {
          if (packet.type === "candidates") {
            if (words.current.length >= 100) throw new Error("Câu đã đủ 100 mục; hãy xác nhận.")
            const items = packet.items!
            const letter = pickLetter(items)
            if (letter) {
              // Chữ cái: lấy top-1 theo điểm DTW, không qua N-gram (không cần DB).
              words.current.push(letter)
              note = `${items.map((item) => displayLabel(item.text)).join(" / ")} → ${letter.text} (chữ cái, theo DTW)`
            } else {
              if (!model.current) throw new Error("Chưa có DB thật; chưa ACK.")
              const scored = items.map((item) => ({ text: displayLabel(item.text), score: item.score }))
              // Từ: trộn điểm DTW của găng với ngữ cảnh N-gram (fusion.ts).
              const selected = await model.current.pickScored(scored)
              if (selected) words.current.push({ text: selected, letter: false })
              note = `${scored.map((item) => item.text).join(" / ")} → ${selected} (DTW + N-gram)`
            }
            setDraft(compose(words.current))
          } else if (packet.type === "end") finish()
          else clear()
          dedup.current.commit(packet)
        }
        await callbacks.current.sendAck(ackBytes(packet))
        // Độ trễ ghép từ: từ mảnh BLE đầu tiên của gói đến khi đã chọn từ và gửi ACK.
        if (note) setLatest(`${note} • ${Math.round(performance.now() - startedAt)} ms từ mảnh BLE đầu`)
        setError("")
      })
    }, (e) => setError(e.message))
    bridge.current = {
      receive: (value) => receiver.push(value),
      resetTransport: () => receiver.reset(),
    }
    return () => {
      cancelled = true
      alive.current = false
      bridge.current = null
      queue.current = queue.current.then(async () => {
        await model.current?.close()
        model.current = null
      })
    }
  }, [])

  const button = "min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-violet-600 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-600"
  return (
    <section className="mb-6 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-800">
      <div>
        <h2 className="text-lg font-bold">Module 3 · Ghép câu n-gram</h2>
        <p className="mt-1 text-slate-600">{status}</p>
      </div>
      <p aria-live="polite" className="min-h-16 break-words rounded-xl bg-violet-50 p-4 text-lg font-semibold">
        {draft || "Đang chờ ký hiệu từ găng tay…"}
      </p>
      {latest && <p className="break-words text-slate-600">{latest}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={`${button} bg-violet-700 text-white`} disabled={!draft || busy || !ready}
          onClick={() => enqueue(async () => finish())}>Xác nhận câu</button>
        <button className={button} disabled={!draft || busy}
          onClick={() => enqueue(async () => clear())}>Xóa câu</button>
      </div>
      <a className="inline-flex min-h-11 items-center font-semibold text-violet-800 underline focus-visible:ring-2"
        href={`${import.meta.env.BASE_URL}downloads/signspeak-source.zip`} download>Tải toàn bộ mã nguồn</a>
      {error && <p role="alert" className="break-words text-red-800">{error}</p>}
    </section>
  )
}
