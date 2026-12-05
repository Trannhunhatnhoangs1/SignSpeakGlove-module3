/**
 * Tự nối lại BLE khi găng rớt kết nối ngoài ý muốn.
 * Chờ 1, 2, 4, 8, 8 giây giữa các lần thử, tối đa 5 lần rồi bỏ cuộc.
 * Người dùng chủ động ngắt thì gọi stop() và không nối lại.
 */
export const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 8000]

export interface ReconnectEvents {
  onAttempt(attempt: number, total: number): void
  onSuccess(): void
  onGiveUp(): void
}

export class Reconnector {
  private attempts = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private active = false
  private run = 0 // đổi sau mỗi start()/stop() để bỏ kết quả bất đồng bộ đã cũ

  constructor(
    private tryConnect: () => Promise<void>,
    private events: ReconnectEvents,
    private delays: number[] = RECONNECT_DELAYS_MS,
  ) {}

  /** true khi đang chờ hoặc đang thử nối lại. */
  isActive() { return this.active }

  start() {
    this.stop()
    this.active = true
    this.attempts = 0
    this.schedule(this.run)
  }

  stop() {
    this.active = false
    this.run++
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
  }

  private schedule(token: number) {
    if (this.attempts >= this.delays.length) {
      this.active = false
      this.events.onGiveUp()
      return
    }
    this.timer = setTimeout(() => void this.attempt(token), this.delays[this.attempts])
  }

  private async attempt(token: number) {
    if (token !== this.run) return
    this.attempts++
    this.events.onAttempt(this.attempts, this.delays.length)
    try {
      await this.tryConnect()
    } catch {
      if (token === this.run) this.schedule(token)
      return
    }
    if (token !== this.run) return
    this.active = false
    this.events.onSuccess()
  }
}
