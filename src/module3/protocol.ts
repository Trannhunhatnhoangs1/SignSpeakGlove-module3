export const CONTROL_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"

export type CandidatePacket = {
  v: 1
  type: "candidates" | "end" | "reset"
  session: string
  seq: number
  items?: { text: string; score: number }[]
}

export function parsePacket(line: string): CandidatePacket {
  const p = JSON.parse(line)
  if (!p || p.v !== 1 || !["candidates", "end", "reset"].includes(p.type) ||
      !/^[0-9a-f]{8}$/.test(p.session) ||
      !Number.isInteger(p.seq) || p.seq < 1 || p.seq > 0xffffffff) {
    throw new Error("Gói BLE sai protocol.")
  }
  if (p.type === "candidates" && (!Array.isArray(p.items) ||
      p.items.length < 1 || p.items.length > 8 ||
      !p.items.every((item: { text?: unknown; score?: unknown } | null) =>
        item && typeof item.text === "string" && item.text.length <= 120 &&
        /\p{L}/u.test(item.text) && typeof item.score === "number" &&
        Number.isFinite(item.score) && item.score >= 0 && item.score <= 1))) {
    throw new Error("Danh sách ứng viên không hợp lệ.")
  }
  return p as CandidatePacket
}

// session(8) + ':' + sequence hex(8) = 17 ASCII bytes, fits default ATT payload.
export function ackBytes(packet: CandidatePacket) {
  return new TextEncoder().encode(
    `${packet.session}:${packet.seq.toString(16).padStart(8, "0")}`,
  )
}

/** Each attempt starts AND ends with LF. Decode only complete UTF-8 frames. */
export class FrameReceiver {
  private pending: number[] = []
  private discard = false
  private lastAt = 0
  private frameStartedAt = 0
  constructor(
    private onLine: (line: string, startedAt: number) => void,
    private onError: (error: Error) => void,
  ) {}

  reset() { this.pending = []; this.discard = false; this.lastAt = 0; this.frameStartedAt = 0 }
  push(value: DataView) {
    const arrival = performance.now()
    const now = Date.now()
    if (now - this.lastAt > 5000) this.reset()
    this.lastAt = now
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    for (const byte of bytes) {
      if (byte === 10) {
        const frame = this.pending
        this.pending = []
        const discard = this.discard
        const startedAt = this.frameStartedAt
        this.discard = false
        if (!frame.length || discard) continue
        try {
          this.onLine(new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(frame)), startedAt)
        } catch (error) {
          this.onError(error instanceof Error ? error : new Error(String(error)))
        }
      } else if (!this.discard) {
        if (!this.pending.length) this.frameStartedAt = arrival
        this.pending.push(byte)
        if (this.pending.length > 4096) {
          this.pending = []
          this.discard = true
          this.onError(new Error("Gói BLE quá 4096 byte."))
        }
      }
    }
  }
}

/** One active glove; bounded per-session high-water marks survive reconnect in RAM. */
export class PacketDedup {
  private sessions = new Map<string, number>()
  has(packet: CandidatePacket) {
    return packet.seq <= (this.sessions.get(packet.session) ?? 0)
  }
  commit(packet: CandidatePacket) {
    this.sessions.set(packet.session, packet.seq)
    if (this.sessions.size > 32) this.sessions.delete(this.sessions.keys().next().value!)
  }
}
