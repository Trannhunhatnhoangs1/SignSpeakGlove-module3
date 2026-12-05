import { ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { BleClient } from "@capacitor-community/bluetooth-le"
import {
  QueueStrategy,
  TextToSpeech,
} from "@capacitor-community/text-to-speech"
import { Capacitor } from "@capacitor/core"
import { SentencePanel, type Module3Bridge } from "./module3/SentencePanel"
import { CONTROL_UUID } from "./module3/protocol"
import { Reconnector } from "./module3/reconnect"

type Page = "translate" | "connect" | "test" | "settings"
type ConnectionState = "disconnected" | "connecting" | "connected" | "error"
type VoiceGender = "female" | "male"

type Message = {
  id: string
  text: string
  source: "BLE"
  createdAt: number
  latency: number
  status: "Đã phát" | "Đã nhận"
}

type Settings = {
  rate: number
  pitch: number
  volume: number
  voiceURI: string
  voiceGender: VoiceGender
  autoSpeak: boolean
}

type VoiceOption = {
  default: boolean
  lang: string
  localService: boolean
  name: string
  voiceURI: string
}

type BluetoothCharacteristic = {
  writeValueWithResponse: (value: BufferSource) => Promise<void>
  startNotifications: () => Promise<BluetoothCharacteristic>
  addEventListener: (type: string, listener: (event: Event) => void) => void
}

type BluetoothServer = {
  getPrimaryService: (
    uuid: string,
  ) => Promise<{
    getCharacteristic: (uuid: string) => Promise<BluetoothCharacteristic>
  }>
}

type BluetoothDevice = {
  name?: string
  gatt?: {
    connect: () => Promise<BluetoothServer>
    connected?: boolean
    disconnect?: () => void
  }
  addEventListener: (type: string, listener: () => void) => void
}

const SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
const DATA_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"

const INITIAL_SETTINGS: Settings = {
  rate: 1,
  pitch: 1,
  volume: 1,
  voiceURI: "",
  voiceGender: "female",
  autoSpeak: true,
}

const NAV_ITEMS: { id: Page; label: string; icon: IconName }[] = [
  { id: "translate", label: "Dịch trực tiếp", icon: "wave" },
  { id: "connect", label: "Kết nối găng tay", icon: "bluetooth" },
  { id: "test", label: "Kiểm thử giọng nói", icon: "keyboard" },
  { id: "settings", label: "Cài đặt giọng đọc", icon: "settings" },
]

type IconName = "wave" | "bluetooth" | "keyboard" | "settings" | "speaker" | "play" | "stop" | "trash" | "chevron" | "shield" | "signal" | "refresh" | "check" | "info" | "clock" | "phone" | "cloud" | "history" | "menu" | "close"

const paths: Record<IconName, ReactNode> = {
  wave: (
    <>
      <path d="M4 13v-2M8 17V7M12 20V4M16 17V7M20 13v-2" />
    </>
  ),
  bluetooth: <path d="m7 7 10 10-5 4V3l5 4L7 17" />,
  keyboard: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7 10h.01M11 10h.01M15 10h.01M18 10h.01M7 14h.01M11 14h6" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V21h-4v-.08A1.7 1.7 0 0 0 9 19.37a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.63 15 1.7 1.7 0 0 0 3.08 14H3v-4h.08A1.7 1.7 0 0 0 4.63 9a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.63h.02A1.7 1.7 0 0 0 10 3.08V3h4v.08A1.7 1.7 0 0 0 15 4.63a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.37 9v.02A1.7 1.7 0 0 0 20.92 10H21v4h-.08A1.7 1.7 0 0 0 19.4 15Z" />
    </>
  ),
  speaker: (
    <>
      <path d="M11 5 6 9H3v6h3l5 4V5Z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" />
    </>
  ),
  play: <path d="m9 7 8 5-8 5V7Z" />,
  stop: <rect x="7" y="7" width="10" height="10" rx="1" />,
  trash: (
    <>
      <path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6M14 11v6" />
    </>
  ),
  chevron: <path d="m9 18 6-6-6-6" />,
  shield: (
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Zm-3-10 2 2 4-4" />
  ),
  signal: (
    <path d="M5 16.5a10 10 0 0 1 14 0M8 13a6 6 0 0 1 8 0M11 9.5a2 2 0 0 1 2 0M12 20h.01" />
  ),
  refresh: (
    <path d="M20 7v5h-5M4 17v-5h5M6.1 8A7 7 0 0 1 18.5 6L20 12M4 12l1.5 6A7 7 0 0 0 18 16" />
  ),
  check: <path d="m5 12 4 4L19 6" />,
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  phone: (
    <>
      <rect x="7" y="2" width="10" height="20" rx="2" />
      <path d="M10 5h4M11 19h2" />
    </>
  ),
  cloud: (
    <path d="M17.5 19H6a4 4 0 0 1-.5-7.97A6.5 6.5 0 0 1 18 9.5 4.75 4.75 0 0 1 17.5 19Z" />
  ),
  history: <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2" />,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
}

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  )
}

function formatTime(timestamp: number) {
  return new Intl.DateTimeFormat("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(timestamp)
}

function loadStored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value ? JSON.parse(value) as T : fallback
  } catch {
    return fallback
  }
}

function inferVoiceGender(voice: VoiceOption): VoiceGender | null {
  const value = `${voice.name} ${voice.voiceURI}`.toLowerCase()
  if (
    value.includes("female") ||
    value.includes("feminine") ||
    value.includes("x-vif") ||
    value.includes("giọng nữ") ||
    value.includes("giong nu")
  ) {
    return "female"
  }
  if (
    value.includes("male") ||
    value.includes("masculine") ||
    value.includes("x-vim") ||
    value.includes("giọng nam") ||
    value.includes("giong nam")
  ) {
    return "male"
  }
  return null
}

function getVietnameseVoices(voices: VoiceOption[]) {
  const vietnamese = voices.filter((voice) =>
    voice.lang.toLowerCase().startsWith("vi"),
  )
  return vietnamese.length ? vietnamese : voices
}

function resolveVoice(
  voices: VoiceOption[],
  gender: VoiceGender,
  voiceURI: string,
) {
  const available = getVietnameseVoices(voices)
  const selected = available.find((voice) => voice.voiceURI === voiceURI)
  if (selected && inferVoiceGender(selected) === gender) return selected
  return (
    available.find((voice) => inferVoiceGender(voice) === gender) ??
    selected ??
    available[0]
  )
}

export default function App() {
  const [page, setPage] = useState<Page>("translate")
  const [mobileNav, setMobileNav] = useState(false)
  const [connection, setConnection] = useState<ConnectionState>("disconnected")
  const [deviceName, setDeviceName] = useState("SignSpeak Glove")
  const [connectionError, setConnectionError] = useState("")
  const [messages, setMessages] = useState<Message[]>(() =>
    loadStored<Message[]>("signspeak-history", []).filter(
      (message) => message.source === "BLE",
    ),
  )
  const [settings, setSettings] = useState<Settings>(() => ({
    ...INITIAL_SETTINGS,
    ...loadStored<Partial<Settings>>("signspeak-settings", {}),
  }))
  const [voices, setVoices] = useState<VoiceOption[]>([])
  const [speakingId, setSpeakingId] = useState<string | null>(null)
  const [toast, setToast] = useState("")
  const deviceRef = useRef<BluetoothDevice | null>(null)
  const nativeDeviceIdRef = useRef<string | null>(null)
  const lastDeviceIdRef = useRef<string | null>(null)
  const manualDisconnectRef = useRef(false)
  const reconnectorRef = useRef<Reconnector | null>(null)
  const openNativeSessionRef = useRef<(deviceId: string) => Promise<void>>(async () => {})
  const module3Ref = useRef<Module3Bridge | null>(null)
  const controlRef = useRef<BluetoothCharacteristic | null>(null)
  const ackQueueRef = useRef<Promise<void>>(Promise.resolve())
  const settingsRef = useRef(settings)
  const voicesRef = useRef(voices)
  const isNative = Capacitor.isNativePlatform()

  useEffect(() => {
    localStorage.setItem("signspeak-history", JSON.stringify(messages))
  }, [messages])

  useEffect(() => {
    localStorage.setItem("signspeak-settings", JSON.stringify(settings))
    settingsRef.current = settings
  }, [settings])

  useEffect(() => {
    voicesRef.current = voices
  }, [voices])

  useEffect(() => {
    if (isNative) {
      TextToSpeech.getSupportedVoices()
        .then(({ voices: nativeVoices }) => setVoices(nativeVoices))
        .catch(() => setVoices([]))
      return
    }

    if (!("speechSynthesis" in window)) return
    const update = () => {
      const all = window.speechSynthesis.getVoices()
      const vietnamese = all.filter((voice) =>
        voice.lang.toLowerCase().startsWith("vi"),
      )
      setVoices(vietnamese.length ? vietnamese : all)
    }
    update()
    window.speechSynthesis.addEventListener("voiceschanged", update)
    return () =>
      window.speechSynthesis.removeEventListener("voiceschanged", update)
  }, [isNative])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(""), 3200)
    return () => window.clearTimeout(timer)
  }, [toast])

  const speak = async (
    text: string,
    id?: string,
    onStarted?: (latency: number) => void,
  ) => {
    const currentSettings = settingsRef.current
    const startedAt = performance.now()

    if (isNative) {
      try {
        await TextToSpeech.stop()
        setSpeakingId(id ?? "preview")

        const selectedVoice = resolveVoice(
          voicesRef.current,
          currentSettings.voiceGender,
          currentSettings.voiceURI,
        )
        const selectedVoiceIndex = voicesRef.current.findIndex(
          (voice) => voice.voiceURI === selectedVoice?.voiceURI,
        )
        const hasMatchingGender =
          selectedVoice &&
          inferVoiceGender(selectedVoice) === currentSettings.voiceGender
        // Độ trễ = từ lúc yêu cầu đọc đến sự kiện đầu tiên khi engine thật sự bắt đầu đọc.
        let fired = false
        const report = (ms: number) => { if (!fired) { fired = true; onStarted?.(ms) } }
        const startListener = onStarted
          ? await TextToSpeech.addListener("onRangeStart", () => {
              report(Math.max(1, Math.round(performance.now() - startedAt)))
            })
          : undefined
        try {
          await TextToSpeech.speak({
            text,
            lang: "vi-VN",
            rate: currentSettings.rate,
            pitch:
              currentSettings.voiceGender === "male" && !hasMatchingGender
                ? Math.max(0.5, currentSettings.pitch * 0.78)
                : currentSettings.pitch,
            volume: currentSettings.volume,
            voice: selectedVoiceIndex >= 0 ? selectedVoiceIndex : undefined,
            queueStrategy: QueueStrategy.Flush,
          })
        } finally {
          await startListener?.remove()
        }
        // Engine không phát sự kiện bắt đầu: không bịa số, hiện "—".
        report(0)
        setSpeakingId(null)
      } catch {
        setSpeakingId(null)
        setToast(
          "Không thể phát tiếng Việt. Hãy cài hoặc bật Google Speech Services trong cài đặt điện thoại.",
        )
      }
      return
    }

    if (!("speechSynthesis" in window)) {
      setToast("Trình duyệt này chưa hỗ trợ phát giọng nói.")
      return
    }
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = "vi-VN"
    utterance.rate = currentSettings.rate
    const selected = resolveVoice(
      voicesRef.current,
      currentSettings.voiceGender,
      currentSettings.voiceURI,
    )
    const hasMatchingGender =
      selected && inferVoiceGender(selected) === currentSettings.voiceGender
    utterance.pitch =
      currentSettings.voiceGender === "male" && !hasMatchingGender
        ? Math.max(0.5, currentSettings.pitch * 0.78)
        : currentSettings.pitch
    utterance.volume = currentSettings.volume
    if (selected) utterance.voice = selected
    utterance.onstart = () => {
      setSpeakingId(id ?? "preview")
      onStarted?.(Math.max(1, Math.round(performance.now() - startedAt)))
    }
    utterance.onend = () => setSpeakingId(null)
    utterance.onerror = () => {
      setSpeakingId(null)
      setToast(
        "Không thể phát giọng nói. Vui lòng kiểm tra gói giọng tiếng Việt.",
      )
    }
    window.speechSynthesis.speak(utterance)
  }

  const processText = (rawText: string) => {
    const text = rawText.replace(/[\u0000-\u001F\u007F]/g, " ").trim()
    if (!text) return
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    const message: Message = {
      id,
      text,
      source: "BLE",
      createdAt: Date.now(),
      latency: 0,
      status: "Đã nhận",
    }
    setMessages((current) => [message, ...current])
    if (settingsRef.current.autoSpeak) {
      void speak(text, id, (latency) => {
        setMessages((current) =>
          current.map((item) =>
            item.id === id ? { ...item, latency, status: "Đã phát" } : item,
          ),
        )
      })
    }
  }

  // Rớt kết nối ngoài ý muốn: tự nối lại 1, 2, 4, 8, 8 giây (reconnect.ts).
  const handleNativeDrop = () => {
    module3Ref.current?.resetTransport()
    nativeDeviceIdRef.current = null
    if (manualDisconnectRef.current) return // disconnect() đã cập nhật giao diện
    if (reconnectorRef.current?.isActive()) return // đang thử nối lại, Reconnector tự xử lý
    if (!lastDeviceIdRef.current) {
      setConnection("disconnected")
      setToast("Găng tay đã ngắt kết nối.")
      return
    }
    setConnection("connecting")
    setToast("Mất kết nối găng tay, đang thử nối lại...")
    reconnectorRef.current?.start()
  }

  const openNativeSession = async (deviceId: string) => {
    nativeDeviceIdRef.current = deviceId
    try {
      await BleClient.connect(deviceId, handleNativeDrop, { timeout: 8000 })
      await BleClient.startNotifications(deviceId, SERVICE_UUID, DATA_UUID, (value) => {
        module3Ref.current?.receive(value)
      })
    } catch (error) {
      nativeDeviceIdRef.current = null
      try {
        await BleClient.disconnect(deviceId)
      } catch {
        // GATT có thể chưa mở.
      }
      throw error
    }
  }
  openNativeSessionRef.current = openNativeSession

  useEffect(() => {
    const reconnector = new Reconnector(
      async () => {
        const deviceId = lastDeviceIdRef.current
        if (!deviceId) throw new Error("Chưa có thiết bị để nối lại.")
        await openNativeSessionRef.current(deviceId)
        if (manualDisconnectRef.current) {
          try {
            await BleClient.disconnect(deviceId)
          } catch {
            // Đã ngắt.
          }
          throw new Error("Đã hủy nối lại.")
        }
      },
      {
        onAttempt: (attempt, total) => {
          setConnection("connecting")
          setToast(`Đang nối lại găng tay (${attempt}/${total})...`)
        },
        onSuccess: () => {
          setConnection("connected")
          setToast("Đã nối lại găng tay.")
        },
        onGiveUp: () => {
          setConnection("disconnected")
          setToast("Không nối lại được găng tay. Hãy bấm kết nối.")
        },
      },
    )
    reconnectorRef.current = reconnector
    return () => {
      reconnector.stop()
      reconnectorRef.current = null
    }
  }, [])

  const connectGlove = async () => {
    manualDisconnectRef.current = false
    reconnectorRef.current?.stop()
    module3Ref.current?.resetTransport()
    if (isNative) {
      try {
        setConnection("connecting")
        setConnectionError("")

        // initialize() tu dong xin BLUETOOTH_SCAN/CONNECT tren Android 12+.
        await BleClient.initialize({ androidNeverForLocation: true })
        if (!(await BleClient.isEnabled())) {
          await BleClient.requestEnable()
        }

        const device = await BleClient.requestDevice({
          services: [SERVICE_UUID],
        })
        setDeviceName(device.name || "SignSpeak Glove")
        lastDeviceIdRef.current = device.deviceId
        await openNativeSession(device.deviceId)

        setConnection("connected")
        setToast("Đã cấp quyền Bluetooth, kết nối và bật nhận dữ liệu.")
        setPage("translate")
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Không thể quét Bluetooth."
        if (message.toLowerCase().includes("cancel")) {
          setConnection("disconnected")
        } else {
          setConnection("error")
          setConnectionError(
            `${message}. Hãy cấp quyền Thiết bị ở gần/Bluetooth trong Cài đặt ứng dụng.`,
          )
        }
      }
      return
    }

    const bluetooth = (navigator as Navigator & {
      bluetooth?: {
        requestDevice: (options: {
          filters: { services: string[] }[]
        }) => Promise<BluetoothDevice>
      }
    }).bluetooth

    if (!bluetooth) {
      setConnection("error")
      setConnectionError(
        "Web Bluetooth chưa được hỗ trợ. Hãy dùng Chrome hoặc Edge trên Android.",
      )
      return
    }

    try {
      setConnection("connecting")
      setConnectionError("")
      const device = await bluetooth.requestDevice({
        filters: [{ services: [SERVICE_UUID] }],
      })
      deviceRef.current = device
      setDeviceName(device.name || "SignSpeak Glove")
      device.addEventListener("gattserverdisconnected", () => {
        module3Ref.current?.resetTransport()
        controlRef.current = null
        setConnection("disconnected")
        setToast("Găng tay đã ngắt kết nối.")
      })
      const server = await device.gatt?.connect()
      if (!server) throw new Error("Không thể mở kết nối GATT.")
      const service = await server.getPrimaryService(SERVICE_UUID)
      controlRef.current = await service.getCharacteristic(CONTROL_UUID)
      const characteristic = await service.getCharacteristic(DATA_UUID)
      await characteristic.startNotifications()
      characteristic.addEventListener(
        "characteristicvaluechanged",
        (event: Event) => {
          const value = (event.target as unknown as { value?: DataView }).value
          if (!value) return
          module3Ref.current?.receive(value)
        },
      )
      setConnection("connected")
      setToast("Đã kết nối và bật nhận dữ liệu BLE.")
      setPage("translate")
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Không thể kết nối thiết bị."
      if (message.toLowerCase().includes("cancel")) {
        setConnection("disconnected")
      } else {
        setConnection("error")
        setConnectionError(message)
      }
    }
  }

  const disconnect = async () => {
    manualDisconnectRef.current = true
    reconnectorRef.current?.stop()
    lastDeviceIdRef.current = null
    module3Ref.current?.resetTransport()
    controlRef.current = null
    if (isNative && nativeDeviceIdRef.current) {
      const deviceId = nativeDeviceIdRef.current
      nativeDeviceIdRef.current = null
      try {
        await BleClient.stopNotifications(deviceId, SERVICE_UUID, DATA_UUID)
        await BleClient.disconnect(deviceId)
      } catch {
        // Trang thai UI van phai duoc reset neu thiet bi da mat ket noi.
      }
    }
    deviceRef.current?.gatt?.disconnect?.()
    deviceRef.current = null
    setConnection("disconnected")
    setToast("Đã ngắt kết nối găng tay.")
  }

  const navigate = (next: Page) => {
    setPage(next)
    setMobileNav(false)
  }

  const stopSpeaking = async () => {
    if (isNative) {
      await TextToSpeech.stop()
    } else {
      window.speechSynthesis?.cancel()
    }
    setSpeakingId(null)
  }

  const content = {
    translate: (
      <TranslationPage
        messages={messages}
        connection={connection}
        deviceName={deviceName}
        speakingId={speakingId}
        onSpeak={(message) => void speak(message.text, message.id)}
        onStop={() => void stopSpeaking()}
        onConnect={() => setPage("connect")}
        onClear={() => setMessages([])}
      />
    ),
    connect: (
      <ConnectPage
        state={connection}
        deviceName={deviceName}
        error={connectionError}
        onConnect={connectGlove}
        onDisconnect={() => void disconnect()}
      />
    ),
    test: (
      <TestPage
        settings={settings}
        voices={voices}
        speaking={speakingId === "test"}
        onSpeak={(text) => void speak(text, "test")}
        onStop={() => void stopSpeaking()}
      />
    ),
    settings: (
      <SettingsPage
        settings={settings}
        voices={voices}
        onChange={setSettings}
        onPreview={() =>
          void speak("Xin chào, đây là giọng đọc của SignSpeak.", "preview")
        }
        onReset={() => {
          setSettings(INITIAL_SETTINGS)
          setToast("Đã khôi phục cài đặt mặc định.")
        }}
      />
    ),
  }[page]

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <Icon name="wave" size={25} />
          </div>
          <div>
            <strong>SignSpeak</strong>
            <span>Glove companion</span>
          </div>
          <button
            className="icon-button sidebar-close"
            onClick={() => setMobileNav(false)}
            aria-label="Đóng menu"
          >
            <Icon name="close" />
          </button>
        </div>

        <nav className="side-nav" aria-label="Điều hướng chính">
          <p className="nav-caption">Ứng dụng</p>
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              className={page === item.id ? "nav-item active" : "nav-item"}
              onClick={() => navigate(item.id)}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
              {page === item.id && <Icon name="chevron" size={16} />}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="privacy-card">
            <span className="soft-icon">
              <Icon name="shield" size={18} />
            </span>
            <div>
              <strong>Dữ liệu riêng tư</strong>
              <p>Lịch sử được lưu cục bộ trên thiết bị này.</p>
            </div>
          </div>
          <p className="version">Module 3 · Phiên bản 1.0</p>
        </div>
      </aside>

      {mobileNav && (
        <button
          className="nav-scrim"
          onClick={() => setMobileNav(false)}
          aria-label="Đóng menu"
        />
      )}

      <main className="main">
        <header className="topbar">
          <button
            className="icon-button mobile-menu"
            onClick={() => setMobileNav(true)}
            aria-label="Mở menu"
          >
            <Icon name="menu" />
          </button>
          <div className={`connection-pill ${connection}`}>
            <span className="status-dot" />
            {connection === "connected"
              ? `Đã kết nối · ${deviceName}`
              : connection === "connecting"
                ? "Đang kết nối..."
                : connection === "error"
                  ? "Lỗi kết nối"
                  : "Chưa kết nối"}
          </div>
          <button className="avatar" aria-label="Hồ sơ người dùng">
            SS
          </button>
        </header>
        <div className="content">
          <div hidden={page !== "translate"}>
            <SentencePanel
              bridge={module3Ref}
              onSentence={processText}
              sendAck={(bytes) => {
                const nativeId = nativeDeviceIdRef.current
                const control = controlRef.current
                const task = ackQueueRef.current.catch(() => undefined).then(async () => {
                  const copy = new Uint8Array(bytes)
                  if (isNative && nativeId && nativeId === nativeDeviceIdRef.current) {
                    await BleClient.write(nativeId, SERVICE_UUID, CONTROL_UUID, new DataView(copy.buffer))
                  } else if (!isNative && control && control === controlRef.current) {
                    await control.writeValueWithResponse(copy.buffer)
                  } else throw new Error("Không thể ACK khi BLE đã ngắt.")
                })
                ackQueueRef.current = task
                return task
              }}
            />
          </div>
          {content}
        </div>
      </main>

      {toast && (
        <div className="toast" role="status">
          <span>
            <Icon name="check" size={17} />
          </span>
          {toast}
        </div>
      )}
    </div>
  )
}

function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  )
}

function TranslationPage({
  messages,
  connection,
  deviceName,
  speakingId,
  onSpeak,
  onStop,
  onConnect,
  onClear,
}: {
  messages: Message[]
  connection: ConnectionState
  deviceName: string
  speakingId: string | null
  onSpeak: (message: Message) => void
  onStop: () => void
  onConnect: () => void
  onClear: () => void
}) {
  const latest = messages[0]
  const average = messages.length
    ? Math.round(
        messages.reduce((sum, message) => sum + message.latency, 0) /
          messages.length,
      )
    : 0

  return (
    <>
      <PageTitle
        eyebrow="Trung tâm giao tiếp"
        title="Dịch cử chỉ thời gian thực"
        description="Câu nhận diện từ găng tay sẽ được hiển thị và đọc thành tiếng ngay lập tức."
        action={
          connection !== "connected" && (
            <button className="button secondary compact" onClick={onConnect}>
              <Icon name="bluetooth" size={17} /> Kết nối găng tay
            </button>
          )
        }
      />

      <section className="latest-card">
        <div className="latest-top">
          <span className="live-label">
            <i /> Câu vừa nhận
          </span>
          {latest && (
            <span className="muted">
              <Icon name="clock" size={15} /> {formatTime(latest.createdAt)}
            </span>
          )}
        </div>
        {latest ? (
          <div className="latest-content">
            <div>
              <blockquote>“{latest.text}”</blockquote>
              <div className="message-meta">
                <span className="source-badge">
                  <Icon name="bluetooth" size={14} /> {latest.source}
                </span>
                <span>Độ trễ {latest.latency || "—"} ms</span>
                <span className="success-text">
                  <Icon name="check" size={14} /> {latest.status}
                </span>
              </div>
            </div>
            <button
              className={
                speakingId === latest.id
                  ? "speak-button speaking"
                  : "speak-button"
              }
              onClick={() =>
                speakingId === latest.id ? onStop() : onSpeak(latest)
              }
              aria-label={speakingId === latest.id ? "Dừng phát" : "Phát lại"}
            >
              <Icon
                name={speakingId === latest.id ? "stop" : "speaker"}
                size={28}
              />
            </button>
          </div>
        ) : (
          <div className="empty-latest">
            <span>
              <Icon name="wave" size={26} />
            </span>
            <p>Đang chờ câu đầu tiên...</p>
          </div>
        )}
        <div className="waveform" aria-hidden="true">
          {Array.from({ length: 64 }).map((_, index) => (
            <i
              key={index}
              style={{
                height: `${7 + ((index * 13) % 24)}px`,
                opacity: latest ? 1 : 0.25,
              }}
            />
          ))}
        </div>
      </section>

      <div className="metrics-grid">
        <div className="metric">
          <span className="metric-icon lavender">
            <Icon name="history" />
          </span>
          <div>
            <strong>{messages.length}</strong>
            <span>Tổng câu đã nhận</span>
          </div>
        </div>
        <div className="metric">
          <span className="metric-icon mint">
            <Icon name="clock" />
          </span>
          <div>
            <strong>
              {average || "—"}
              <small>{average ? " ms" : ""}</small>
            </strong>
            <span>Độ trễ trung bình</span>
          </div>
        </div>
        <div className="metric">
          <span className="metric-icon blue">
            <Icon name="signal" />
          </span>
          <div>
            <strong>
              {connection === "connected" ? "Ổn định" : "Ngoại tuyến"}
            </strong>
            <span>
              {connection === "connected" ? deviceName : "Chưa có thiết bị"}
            </span>
          </div>
        </div>
      </div>

      <section className="history-section">
        <div className="section-heading">
          <div>
            <h2>Lịch sử giao tiếp</h2>
            <p>Các câu gần đây được lưu trên thiết bị</p>
          </div>
          {messages.length > 0 && (
            <button className="text-button danger" onClick={onClear}>
              <Icon name="trash" size={16} /> Xóa lịch sử
            </button>
          )}
        </div>
        <div className="history-list">
          {messages.length ? (
            messages.map((message) => (
              <article className="message-row" key={message.id}>
                <span className="row-source ble">
                  <Icon name="bluetooth" size={19} />
                </span>
                <div className="row-main">
                  <strong>{message.text}</strong>
                  <p>
                    {message.source} · {formatTime(message.createdAt)} ·{" "}
                    {message.latency
                      ? `${message.latency} ms`
                      : "Chưa đo độ trễ"}
                  </p>
                </div>
                <span className="row-status">
                  <i /> {message.status}
                </span>
                <button
                  className="icon-button row-play"
                  onClick={() =>
                    speakingId === message.id ? onStop() : onSpeak(message)
                  }
                  aria-label="Phát lại câu"
                >
                  <Icon
                    name={speakingId === message.id ? "stop" : "play"}
                    size={18}
                  />
                </button>
              </article>
            ))
          ) : (
            <div className="empty-state">
              <Icon name="history" size={28} />
              <strong>Chưa có lịch sử</strong>
              <p>Kết nối găng tay để bắt đầu nhận và phát câu.</p>
            </div>
          )}
        </div>
      </section>
    </>
  )
}

function ConnectPage({
  state,
  deviceName,
  error,
  onConnect,
  onDisconnect,
}: {
  state: ConnectionState
  deviceName: string
  error: string
  onConnect: () => void
  onDisconnect: () => void
}) {
  return (
    <>
      <PageTitle
        eyebrow="Bluetooth Low Energy"
        title="Kết nối găng tay"
        description="Ghép nối SignSpeak Glove để nhận câu đã xác nhận từ Module 2 qua GATT Notify."
      />
      <div className="connect-layout">
        <section className={`device-hero ${state}`}>
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="device-illustration">
            <span className="device-core">
              <Icon name="bluetooth" size={38} />
            </span>
          </div>
          <div className="device-copy">
            <span className="overline">Trạng thái thiết bị</span>
            <h2>
              {state === "connected"
                ? deviceName
                : state === "connecting"
                  ? "Đang tìm SignSpeak..."
                  : "Sẵn sàng kết nối"}
            </h2>
            <p>
              {state === "connected"
                ? "GATT Notify đang hoạt động. Ứng dụng sẵn sàng nhận dữ liệu UTF-8."
                : "Đặt găng tay gần điện thoại và đảm bảo Bluetooth đã được bật."}
            </p>
            {state === "connected" ? (
              <button
                className="button disconnect-button"
                onClick={onDisconnect}
              >
                Ngắt kết nối
              </button>
            ) : (
              <button
                className="button primary"
                onClick={onConnect}
                disabled={state === "connecting"}
              >
                <Icon
                  name={state === "connecting" ? "refresh" : "bluetooth"}
                  size={18}
                />
                {state === "connecting"
                  ? "Đang mở trình chọn..."
                  : state === "error"
                    ? "Thử kết nối lại"
                    : "Tìm và kết nối"}
              </button>
            )}
          </div>
        </section>

        {state === "error" && (
          <div className="alert error-alert">
            <Icon name="info" />
            <div>
              <strong>Không thể kết nối</strong>
              <p>{error}</p>
            </div>
          </div>
        )}

        <div className="connection-cards">
          <article className="info-card">
            <span className="soft-icon">
              <Icon name="signal" />
            </span>
            <h3>BLE tiết kiệm năng lượng</h3>
            <p>
              Chỉ truyền vài chục byte khi có câu mới, không chiếm tài nguyên xử
              lý trên ESP32.
            </p>
          </article>
          <article className="info-card">
            <span className="soft-icon">
              <Icon name="shield" />
            </span>
            <h3>Kết nối riêng tư</h3>
            <p>
              Nội dung được xử lý tại thiết bị. Hãy ghép đôi và mã hóa BLE khi
              dùng firmware thật.
            </p>
          </article>
          <article className="info-card">
            <span className="soft-icon">
              <Icon name="refresh" />
            </span>
            <h3>Tự động nhận dữ liệu</h3>
            <p>
              Sau khi kết nối, ứng dụng bật Notify trên Data Stream
              Characteristic và luôn lắng nghe.
            </p>
          </article>
        </div>

        <div className="technical-strip">
          <div>
            <span>Service</span>
            <code>6e400001…cca9e</code>
          </div>
          <i />
          <div>
            <span>Data Stream</span>
            <code>GATT Notify · UTF-8</code>
          </div>
          <i />
          <div>
            <span>Phạm vi đề xuất</span>
            <code>Dưới 5 mét</code>
          </div>
        </div>
      </div>
    </>
  )
}

function TestPage({
  settings,
  voices,
  speaking,
  onSpeak,
  onStop,
}: {
  settings: Settings
  voices: VoiceOption[]
  speaking: boolean
  onSpeak: (text: string) => void
  onStop: () => void
}) {
  const [text, setText] = useState("")
  const selectedVoice = resolveVoice(
    voices,
    settings.voiceGender,
    settings.voiceURI,
  )
  const examples = [
    "Tôi cần giúp đỡ",
    "Xin chào, rất vui được gặp bạn",
    "Vui lòng gọi người thân của tôi",
  ]

  return (
    <>
      <PageTitle
        eyebrow="Kiểm thử độc lập"
        title="Kiểm thử giọng nói"
        description="Nghe thử giọng Nam hoặc Nữ mà không cần kết nối găng tay. Nội dung kiểm thử không được lưu vào lịch sử BLE."
      />
      <div className="test-layout">
        <section className="test-card">
          <div className="test-card-head">
            <span className="soft-icon large">
              <Icon name="keyboard" />
            </span>
            <div>
              <h2>Nhập nội dung cần đọc</h2>
              <p>Hỗ trợ đầy đủ tiếng Việt có dấu</p>
            </div>
          </div>
          <div className="textarea-wrap">
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value.slice(0, 300))}
              placeholder="Ví dụ: Tôi cần giúp đỡ..."
            />
            <span>{text.length}/300</span>
          </div>
          <div className="suggestions">
            <span>Câu gợi ý</span>
            <div>
              {examples.map((example) => (
                <button
                  type="button"
                  key={example}
                  onClick={() => setText(example)}
                >
                  {example}
                </button>
              ))}
            </div>
          </div>
          <div className="test-actions">
            <button
              type="button"
              className="button primary large-button"
              disabled={!text.trim()}
              onClick={() => onSpeak(text.trim())}
            >
              <Icon name="speaker" /> Phát giọng nói
            </button>
            {speaking && (
              <button
                type="button"
                className="button secondary"
                onClick={onStop}
              >
                <Icon name="stop" /> Dừng
              </button>
            )}
          </div>
        </section>

        <aside className="test-summary">
          <h3>Cấu hình đang dùng</h3>
          <div className="summary-line">
            <span>
              <Icon name="speaker" /> Loại giọng
            </span>
            <strong>
              {settings.voiceGender === "male" ? "Giọng Nam" : "Giọng Nữ"}
            </strong>
          </div>
          <div className="summary-line">
            <span>
              <Icon name="phone" /> Voice
            </span>
            <strong>{selectedVoice?.name || "Mặc định tiếng Việt"}</strong>
          </div>
          <div className="summary-line">
            <span>
              <Icon name="wave" /> Tốc độ
            </span>
            <strong>{settings.rate.toFixed(1)}×</strong>
          </div>
          <div className="summary-line">
            <span>
              <Icon name="signal" /> Cao độ
            </span>
            <strong>{settings.pitch.toFixed(1)}</strong>
          </div>
          <div className="notice">
            <Icon name="info" size={18} />
            <p>
              Muốn thay loại giọng, vào Cài đặt giọng đọc rồi chọn Nam hoặc Nữ.
            </p>
          </div>
        </aside>
      </div>
    </>
  )
}

function SettingsPage({
  settings,
  voices,
  onChange,
  onPreview,
  onReset,
}: {
  settings: Settings
  voices: VoiceOption[]
  onChange: (settings: Settings) => void
  onPreview: () => void
  onReset: () => void
}) {
  const patch = (next: Partial<Settings>) => onChange({ ...settings, ...next })
  const vietnameseVoices = useMemo(() => getVietnameseVoices(voices), [voices])
  const genderVoices = useMemo(
    () =>
      vietnameseVoices.filter(
        (voice) => inferVoiceGender(voice) === settings.voiceGender,
      ),
    [settings.voiceGender, vietnameseVoices],
  )
  const shownVoices = genderVoices.length ? genderVoices : vietnameseVoices
  const hasExactGenderVoice = genderVoices.length > 0

  const selectGender = (voiceGender: VoiceGender) => {
    const firstMatch = vietnameseVoices.find(
      (voice) => inferVoiceGender(voice) === voiceGender,
    )
    patch({ voiceGender, voiceURI: firstMatch?.voiceURI ?? "" })
  }

  return (
    <>
      <PageTitle
        eyebrow="Tùy chỉnh trải nghiệm"
        title="Cài đặt giọng đọc"
        description="Điều chỉnh engine, giọng nói và cách ứng dụng phát âm thanh cho phù hợp."
        action={
          <button className="button secondary compact" onClick={onReset}>
            <Icon name="refresh" size={16} /> Mặc định
          </button>
        }
      />
      <div className="settings-layout">
        <section className="settings-card">
          <div className="settings-head">
            <span className="soft-icon">
              <Icon name="phone" />
            </span>
            <div>
              <h2>Android Text-to-Speech</h2>
              <p>Engine native trên điện thoại, hoạt động không cần Internet</p>
            </div>
          </div>
          <div className="notice">
            <Icon name="shield" size={18} />
            <p>
              Văn bản BLE được đọc trực tiếp bằng giọng tiếng Việt đã cài trên
              máy và không được gửi lên dịch vụ cloud.
            </p>
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-head">
            <span className="soft-icon">
              <Icon name="speaker" />
            </span>
            <div>
              <h2>Giọng và âm sắc</h2>
              <p>Cài đặt được áp dụng ngay cho lần phát tiếp theo</p>
            </div>
          </div>
          <div className="voice-gender-options">
            <button
              type="button"
              className={
                settings.voiceGender === "female"
                  ? "gender-option selected"
                  : "gender-option"
              }
              onClick={() => selectGender("female")}
            >
              <span>Nữ</span>
              <small>Trong trẻo, tự nhiên</small>
            </button>
            <button
              type="button"
              className={
                settings.voiceGender === "male"
                  ? "gender-option selected"
                  : "gender-option"
              }
              onClick={() => selectGender("male")}
            >
              <span>Nam</span>
              <small>Trầm và rõ ràng</small>
            </button>
          </div>
          {!hasExactGenderVoice && settings.voiceGender === "male" && (
            <div className="alert warning">
              <Icon name="info" />
              <p>
                Điện thoại chưa cung cấp voice Nam tiếng Việt riêng. App sẽ dùng
                voice tiếng Việt hiện có và hạ cao độ; bạn có thể cài thêm gói
                giọng trong Google Speech Services.
              </p>
            </div>
          )}
          <label className="field-label">
            <span>
              Voice {settings.voiceGender === "male" ? "Nam" : "Nữ"} tiếng Việt
            </span>
            <select
              value={settings.voiceURI}
              onChange={(event) => patch({ voiceURI: event.target.value })}
            >
              <option value="">Giọng mặc định của thiết bị</option>
              {shownVoices.map((voice) => (
                <option value={voice.voiceURI} key={voice.voiceURI}>
                  {voice.name} · {voice.lang}
                </option>
              ))}
            </select>
          </label>
          <RangeControl
            label="Tốc độ đọc"
            value={settings.rate}
            min={0.5}
            max={2}
            step={0.1}
            suffix="×"
            onChange={(rate) => patch({ rate })}
          />
          <RangeControl
            label="Cao độ"
            value={settings.pitch}
            min={0.5}
            max={2}
            step={0.1}
            onChange={(pitch) => patch({ pitch })}
          />
          <RangeControl
            label="Âm lượng"
            value={settings.volume}
            min={0}
            max={1}
            step={0.1}
            suffix="%"
            displayValue={Math.round(settings.volume * 100)}
            onChange={(volume) => patch({ volume })}
          />
          <button className="button preview-button" onClick={onPreview}>
            <Icon name="play" /> Nghe thử giọng đọc
          </button>
        </section>

        <section className="settings-card behavior-card">
          <div className="settings-head">
            <span className="soft-icon">
              <Icon name="settings" />
            </span>
            <div>
              <h2>Hành vi phát</h2>
              <p>Điều phối câu nhận từ găng tay</p>
            </div>
          </div>
          <label className="toggle-row">
            <div>
              <strong>Tự động đọc câu mới</strong>
              <p>Ngắt câu cũ và ưu tiên câu mới nhất</p>
            </div>
            <input
              type="checkbox"
              checked={settings.autoSpeak}
              onChange={(event) => patch({ autoSpeak: event.target.checked })}
            />
            <span className="toggle" />
          </label>
          <div className="fixed-setting">
            <span>
              <Icon name="shield" /> Xác nhận ACK
            </span>
            <strong>Protocol ứng viên v1</strong>
          </div>
        </section>
      </div>
    </>
  )
}

function RangeControl({
  label,
  value,
  min,
  max,
  step,
  suffix = "",
  displayValue,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  suffix?: string
  displayValue?: number
  onChange: (value: number) => void
}) {
  const percent = ((value - min) / (max - min)) * 100
  return (
    <label className="range-control">
      <span>
        <strong>{label}</strong>
        <output>
          {displayValue ?? value.toFixed(1)}
          {suffix}
        </output>
      </span>
      <input
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(Number(event.target.value))}
        style={{ "--range-progress": `${percent}%` } as React.CSSProperties}
      />
      <small>
        <span>
          {min}
          {suffix}
        </span>
        <span>
          {max}
          {suffix}
        </span>
      </small>
    </label>
  )
}
