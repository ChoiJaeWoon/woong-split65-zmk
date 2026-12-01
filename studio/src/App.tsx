import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Cpu,
  Download,
  ExternalLink,
  Keyboard,
  Layers,
  MonitorPlay,
  Plug,
  SunMedium,
  X,
} from "lucide-react";
import {
  DONGLE_USB_PID,
  RIGHT_LCD_USB_PID,
  WOONG_THEME_ECG,
  WOONG_THEME_STARFIELD,
  buildBootloaderPacket,
  buildGetCombosPacket,
  getSecureRedirectUrl,
  openWoongHidDevice,
  parseComboPageResponse,
  type BuiltinThemeId,
  type ComboEntry,
  type HidDeviceHandle,
  type WidgetLayoutCfg,
} from "./lib/protocol";
import { EcgMonitorSim } from "./lib/ecgPreview";
import {
  connectZmkStudioDongle,
  formatBindingLabel,
  type ZmkStudioSession,
} from "./lib/zmkStudioClient";
import type { Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";
import { SplitKeyboardCanvas, type LedPreviewState } from "./components/SplitKeyboardCanvas";
import { KeymapTab } from "./components/KeymapTab";
import { ComboTab } from "./components/ComboTab";
import { LedTab } from "./components/LedTab";
import { LcdStudioTab } from "./components/LcdStudioTab";
import { KeyTesterTab, type KeyHistoryItem } from "./components/KeyTesterTab";
import { mapKeyEventToPositions } from "./lib/keyTesterMap";

type TabId = "keymap" | "combo" | "tester" | "led" | "lcd";

function createDefaultCombos(): ComboEntry[] {
  return Array.from({ length: 16 }, (_, idx) =>
    idx === 0
      ? {
          enabled: true,
          key1: 64, // N (ㅜ)
          key2: 65, // M (ㅡ)
          layerMask: 0xff,
          hidUsage: 0x05, // B (ㅠ)
          timeoutMs: 38,
        }
      : {
          enabled: false,
          key1: 64,
          key2: 65,
          layerMask: 0xff,
          hidUsage: 0x05,
          timeoutMs: 38,
        }
  );
}

const DEFAULT_WIDGETS: WidgetLayoutCfg = {
  bat: { visible: true, darkPill: true, x: 4, y: 4, colorHex: "#4ee94a" },
  ble: { visible: true, darkPill: true, x: 48, y: 4, colorHex: "#3ba4f6" },
  layer: { visible: true, darkPill: true, x: 4, y: 140, colorHex: "#f5c96b" },
};

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>("keymap");
  const [selectedPos, setSelectedPos] = useState<number>(64);
  const [activeLayerIdx, setActiveLayerIdx] = useState<number>(0);

  // ZMK Studio WebSerial state (82-key remapping)
  const [zmkSession, setZmkSession] = useState<ZmkStudioSession | null>(null);
  const [keymap, setKeymap] = useState<Keymap | null>(null);

  // Woong Raw WebHID state (Combos, RGB sync, LCD Studio)
  const [dongleHid, setDongleHid] = useState<HidDeviceHandle | null>(null);
  const [combos, setCombos] = useState<ComboEntry[]>(createDefaultCombos);
  const [activeComboSlot, setActiveComboSlot] = useState<number>(0);
  const [comboPickTarget, setComboPickTarget] = useState<1 | 2 | null>(null);

  // LED & LCD preview states
  const [ledState, setLedState] = useState<LedPreviewState>({
    on: true,
    hue: 39,
    sat: 82,
    brt: 48,
    effect: 0,
  });
  const [lcdFrames, setLcdFrames] = useState<Uint8ClampedArray[] | null>(null);
  const [lcdFrameMs, setLcdFrameMs] = useState<number>(100);
  const [lcdFrameIdx, setLcdFrameIdx] = useState<number>(0);
  const [builtinTheme, setBuiltinTheme] = useState<BuiltinThemeId>(WOONG_THEME_STARFIELD);
  const [ecgPreviewFrame, setEcgPreviewFrame] = useState<Uint8ClampedArray | null>(null);
  const [livePreviewCpm, setLivePreviewCpm] = useState<number>(0);
  const ecgSimRef = useRef<EcgMonitorSim | null>(null);
  const previewCpmRef = useRef<number>(0);
  const [widgets, setWidgets] = useState<WidgetLayoutCfg>(DEFAULT_WIDGETS);

  // Toast & Firmware Modal
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "err" } | null>(null);
  const [showFwModal, setShowFwModal] = useState(false);

  // Live 82-Key Tester state
  const [pressedPositions, setPressedPositions] = useState<Set<number>>(() => new Set());
  const [testedPositions, setTestedPositions] = useState<Set<number>>(() => new Set());
  const [testerHistory, setTesterHistory] = useState<KeyHistoryItem[]>([]);
  const historySeqRef = useRef<number>(1);
  const lastKeyUpAtRef = useRef<Map<string, number>>(new Map());

  const notify = (msg: string, tone: "ok" | "err" = "ok") => {
    setToast({ msg, tone });
  };

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4800);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Animate LCD frames at exact frameMs
  useEffect(() => {
    if (!lcdFrames || lcdFrames.length <= 1) {
      setLcdFrameIdx(0);
      return;
    }
    const iv = window.setInterval(() => {
      setLcdFrameIdx((prev) => (prev + 1) % lcdFrames.length);
    }, Math.max(40, lcdFrameMs));
    return () => window.clearInterval(iv);
  }, [lcdFrames, lcdFrameMs]);

  // Live procedural preview for Heartbeat ECG theme (reacts to real browser typing & decays to 0)
  useEffect(() => {
    if (lcdFrames !== null || builtinTheme !== WOONG_THEME_ECG) {
      setEcgPreviewFrame(null);
      return;
    }
    if (!ecgSimRef.current) {
      ecgSimRef.current = new EcgMonitorSim();
    }

    const onAnyKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      previewCpmRef.current = Math.min(999, Math.round(previewCpmRef.current * 0.85 + 78));
    };
    window.addEventListener("keydown", onAnyKey);

    const iv = window.setInterval(() => {
      previewCpmRef.current =
        previewCpmRef.current < 5 ? 0 : Math.round(previewCpmRef.current * 0.94);
      const cpm = previewCpmRef.current;
      setLivePreviewCpm(cpm);
      const nextBuf = ecgSimRef.current!.step(cpm);
      setEcgPreviewFrame(new Uint8ClampedArray(nextBuf));
    }, 45);

    return () => {
      window.removeEventListener("keydown", onAnyKey);
      window.clearInterval(iv);
    };
  }, [lcdFrames, builtinTheme]);

  const redirectHttpsUrl = useMemo(() => {
    if (typeof window === "undefined") return null;
    if (window.isSecureContext) return null;
    return getSecureRedirectUrl(
      window.location.protocol,
      window.location.hostname,
      window.location.pathname
    );
  }, []);

  const bindingLabels = useMemo(() => {
    const map = new Map<number, string>();
    const layer = keymap?.layers[activeLayerIdx];
    if (!zmkSession || !layer) return undefined;
    layer.bindings.forEach((b, pos) => {
      map.set(
        pos,
        formatBindingLabel(
          b,
          zmkSession.behaviors,
          zmkSession.kpBehaviorId,
          zmkSession.moBehaviorId,
          zmkSession.transBehaviorId
        )
      );
    });
    return map;
  }, [zmkSession, keymap, activeLayerIdx]);

  const handleConnectSerial = async () => {
    try {
      const s = await connectZmkStudioDongle();
      setZmkSession(s);
      setKeymap(s.keymap);
      notify(`${s.deviceName} 시리얼 연결 완료 (${s.keymap.layers.length}개 레이어 로드됨)`);
    } catch (err: unknown) {
      notify(
        err instanceof Error
          ? err.message
          : "동글 시리얼 연결에 실패했습니다. Chrome/Edge 브라우저와 HTTPS 주소를 확인해 주세요.",
        "err"
      );
    }
  };

  const handleConnectDongleHid = async (): Promise<HidDeviceHandle | null> => {
    try {
      const dev = await openWoongHidDevice(DONGLE_USB_PID, () => {
        setDongleHid(null);
      });
      setDongleHid(dev);
      // Automatically pull current 16 combo slots
      try {
        const loaded: ComboEntry[] = [];
        for (let page = 0; page < 3; page++) {
          const r = await dev.sendAndWaitAck(buildGetCombosPacket(page));
          loaded.push(...parseComboPageResponse(r));
        }
        if (loaded.length === 16) {
          setCombos(loaded);
        }
      } catch {
        // Ignore initial sync failure if Right is asleep
      }
      notify(`${dev.productName} 확장 HID 연결 완료`);
      return dev;
    } catch (err: unknown) {
      notify(
        err instanceof Error
          ? err.message
          : "확장 WebHID 연결에 실패했습니다. Studio 확장 펌웨어가 적용되어 있는지 확인해 주세요.",
        "err"
      );
      return null;
    }
  };

  const handleKeyCanvasClick = (pos: number) => {
    setSelectedPos(pos);
    if (activeTab === "combo" && comboPickTarget !== null) {
      setCombos((prev) =>
        prev.map((c, idx) => {
          if (idx !== activeComboSlot) return c;
          return comboPickTarget === 1
            ? { ...c, enabled: true, key1: pos }
            : { ...c, enabled: true, key2: pos };
        })
      );
      setComboPickTarget(null);
    }
  };

  const activeComboHighlight: [number, number] | null =
    activeTab === "combo" && combos[activeComboSlot]
      ? [combos[activeComboSlot].key1, combos[activeComboSlot].key2]
      : null;

  // Global key listener when Keyboard Tester tab is active
  useEffect(() => {
    if (activeTab !== "tester" || showFwModal) {
      setPressedPositions((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }

    const pulseTimers = new Set<number>();

    const scheduleAutoRelease = (positions: readonly number[], ms: number) => {
      const tid = window.setTimeout(() => {
        pulseTimers.delete(tid);
        setPressedPositions((prev) => {
          const next = new Set(prev);
          for (const p of positions) next.delete(p);
          return next;
        });
      }, ms);
      pulseTimers.add(tid);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.repeat) return;

      const positions = mapKeyEventToPositions(e.code, e.key);
      const now = performance.now();
      const prevUp = lastKeyUpAtRef.current.get(e.code);
      const deltaMs = prevUp !== undefined ? Math.round(now - prevUp) : null;

      if (positions.length > 0) {
        setPressedPositions((prev) => {
          const next = new Set(prev);
          for (const p of positions) next.add(p);
          return next;
        });
        setTestedPositions((prev) => {
          const next = new Set(prev);
          for (const p of positions) next.add(p);
          return next;
        });

        // OS toggle/IME keys frequently omit matching keyup events
        if (
          e.code === "CapsLock" ||
          e.code === "Lang1" ||
          e.code === "Lang2" ||
          e.code === "KanaMode" ||
          e.key === "HangulMode" ||
          e.key === "HanjaMode"
        ) {
          scheduleAutoRelease(positions, 220);
        }
      }

      const id = historySeqRef.current++;
      setTesterHistory((prev) => [
        { id, code: e.code || e.key, key: e.key, positions, deltaMs },
        ...prev.slice(0, 29),
      ]);
    };

    const onKeyUp = (e: KeyboardEvent) => {
      e.preventDefault();
      lastKeyUpAtRef.current.set(e.code, performance.now());
      const positions = mapKeyEventToPositions(e.code, e.key);
      if (positions.length === 0) return;

      // Windows PrintScreen fires keyup without keydown
      if (e.code === "PrintScreen") {
        setPressedPositions((prev) => {
          const next = new Set(prev);
          for (const p of positions) next.add(p);
          return next;
        });
        setTestedPositions((prev) => {
          const next = new Set(prev);
          for (const p of positions) next.add(p);
          return next;
        });
        const id = historySeqRef.current++;
        setTesterHistory((prev) => [
          { id, code: e.code, key: e.key, positions, deltaMs: null },
          ...prev.slice(0, 29),
        ]);
        scheduleAutoRelease(positions, 180);
        return;
      }

      setPressedPositions((prev) => {
        const next = new Set(prev);
        for (const p of positions) next.delete(p);
        return next;
      });
    };

    const onBlur = () => {
      setPressedPositions(new Set());
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      for (const tid of pulseTimers) window.clearTimeout(tid);
    };
  }, [activeTab, showFwModal]);

  const tabs: Array<{ id: TabId; label: string; icon: typeof Keyboard }> = [
    { id: "keymap", label: "키맵 편집", icon: Keyboard },
    { id: "combo", label: "동시입력 콤보 (N+M=ㅠ)", icon: Layers },
    { id: "tester", label: "키 입력 테스트", icon: Activity },
    { id: "led", label: "LED 조명", icon: SunMedium },
    { id: "lcd", label: "80×160 LCD 스튜디오", icon: MonitorPlay },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#131518] text-[#eceef2]">
      {/* Non-HTTPS Visitor Redirect Banner (Review Focus #5) */}
      {redirectHttpsUrl && (
        <div className="bg-[#3a2a10] border-b border-[#d8a648]/60 px-4 py-2.5">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-[#f7d894]">
              <AlertTriangle className="w-4 h-4 shrink-0 text-[#d8a648]" />
              <span>
                현재 일반 HTTP로 접속되어 브라우저 보안 정책상 USB 키보드 연결(WebSerial·WebHID)이 비활성화되어 있습니다.
              </span>
            </div>
            <a
              href={redirectHttpsUrl}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#d8a648] text-[#131518] font-semibold hover:bg-[#e5b55a]"
            >
              HTTPS 보안 주소(:8443)로 바로 이동
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      )}

      {/* Top Hardware Bench Header */}
      <header className="border-b border-[#252b35] bg-[#16191f]/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-[#232830] border border-[#363f4d] flex items-center justify-center text-[#d8a648] font-mono-num font-bold text-sm">
              W65
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-[#eceef2]">
                Woong Split65 Studio
              </h1>
              <p className="text-[11px] text-[#7c8696]">
                무선 동글 키맵 · 동시입력 콤보 · 3픽셀 RGB · 80×160 IPS LCD 통합 설정기
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleConnectSerial}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                zmkSession
                  ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                  : "bg-[#222730] hover:bg-[#2b323d] border-[#323946] text-[#eceef2]"
              }`}
            >
              <Plug className="w-3.5 h-3.5" />
              {zmkSession ? "키맵 시리얼 연결됨" : "키맵 시리얼 연결"}
            </button>

            <button
              type="button"
              onClick={() => void handleConnectDongleHid()}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                dongleHid
                  ? "bg-[#3ba4f6]/15 border-[#3ba4f6]/50 text-[#7cc4fa]"
                  : "bg-[#222730] hover:bg-[#2b323d] border-[#323946] text-[#eceef2]"
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              {dongleHid ? "확장 HID 연결됨" : "확장 HID 연결"}
            </button>

            <button
              type="button"
              onClick={() => setShowFwModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#1c2026] hover:bg-[#252b34] border border-[#2f3744] text-[#d8a648] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              펌웨어 파일 (.uf2)
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="max-w-6xl w-full mx-auto px-4 py-5 space-y-4 flex-1">
        {/* Toast notification */}
        {toast && (
          <div
            className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border text-xs ${
              toast.tone === "err"
                ? "bg-rose-950/50 border-rose-500/40 text-rose-200"
                : "bg-[#1e2622] border-emerald-500/40 text-emerald-200"
            }`}
          >
            <span>{toast.msg}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Interactive Split 82-Key Deck */}
        <SplitKeyboardCanvas
          selectedPos={selectedPos}
          onSelectKey={handleKeyCanvasClick}
          bindingLabels={bindingLabels}
          comboHighlightPair={activeComboHighlight}
          comboPickTarget={activeTab === "combo" ? comboPickTarget : null}
          pressedPositions={activeTab === "tester" ? pressedPositions : undefined}
          testedPositions={activeTab === "tester" ? testedPositions : undefined}
          ledPreview={ledState}
          lcdFrames={lcdFrames}
          lcdFrameIdx={lcdFrameIdx}
          builtinEcgFrame={builtinTheme === WOONG_THEME_ECG ? ecgPreviewFrame : null}
          liveCpm={builtinTheme === WOONG_THEME_ECG ? livePreviewCpm : null}
          widgets={widgets}
          activeLayerIndex={activeLayerIdx}
          onClickLcdBay={() => setActiveTab("lcd")}
          onClickLedBar={() => setActiveTab("led")}
        />

        {/* Navigation Tabs */}
        <nav className="flex flex-wrap items-center gap-1.5 border-b border-[#252b35] pb-2">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setActiveTab(t.id);
                  setComboPickTarget(null);
                }}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  active
                    ? "bg-[#d8a648] text-[#131518]"
                    : "bg-[#191d23] text-[#98a1ae] hover:text-[#eceef2] border border-[#262c36]"
                }`}
              >
                <Icon className="w-4 h-4" />
                {t.label}
              </button>
            );
          })}
        </nav>

        {/* Active Tab Panel */}
        <section>
          {activeTab === "keymap" && (
            <KeymapTab
              session={zmkSession}
              keymap={keymap}
              activeLayerIdx={activeLayerIdx}
              onSelectLayer={setActiveLayerIdx}
              selectedPos={selectedPos}
              onConnectSerial={handleConnectSerial}
              onKeymapUpdated={setKeymap}
              onNotify={notify}
            />
          )}

          {activeTab === "combo" && (
            <ComboTab
              dongleHid={dongleHid}
              onConnectDongleHid={handleConnectDongleHid}
              combos={combos}
              onCombosChange={setCombos}
              activeSlot={activeComboSlot}
              onSelectSlot={setActiveComboSlot}
              pickTarget={comboPickTarget}
              onSetPickTarget={setComboPickTarget}
              onNotify={notify}
            />
          )}

          {activeTab === "tester" && (
            <KeyTesterTab
              pressedPositions={pressedPositions}
              testedPositions={testedPositions}
              history={testerHistory}
              onReset={() => {
                setPressedPositions(new Set());
                setTestedPositions(new Set());
                setTesterHistory([]);
                lastKeyUpAtRef.current.clear();
              }}
            />
          )}

          {activeTab === "led" && (
            <LedTab
              ledState={ledState}
              onChangeLedState={setLedState}
              dongleHid={dongleHid}
              onConnectDongleHid={handleConnectDongleHid}
              onNotify={notify}
            />
          )}

          {activeTab === "lcd" && (
            <LcdStudioTab
              frames={lcdFrames}
              frameIdx={lcdFrameIdx}
              frameMs={lcdFrameMs}
              onChangeMedia={(nextFrames, nextMs) => {
                setLcdFrames(nextFrames);
                setLcdFrameMs(nextMs);
                setLcdFrameIdx(0);
              }}
              builtinTheme={builtinTheme}
              onChangeBuiltinTheme={setBuiltinTheme}
              builtinEcgFrame={ecgPreviewFrame}
              liveCpm={livePreviewCpm}
              widgets={widgets}
              onChangeWidgets={setWidgets}
              dongleHid={dongleHid}
              onConnectDongleHid={handleConnectDongleHid}
              onNotify={notify}
            />
          )}
        </section>
      </main>

      {/* Firmware Download & Guide Modal */}
      {showFwModal && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-2xl bg-[#1c2026] border border-[#323946] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#eceef2]">
                Woong Studio 전용 펌웨어 (.uf2) 다운로드
              </h2>
              <button
                type="button"
                onClick={() => setShowFwModal(false)}
                className="p-1 text-[#98a1ae] hover:text-[#eceef2] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-[#98a1ae] leading-relaxed">
              <strong className="text-[#eceef2]">[키맵 편집]</strong> 탭은 기존 ZMK 동글 펌웨어에서도 즉시 작동합니다.{" "}
              <strong className="text-[#f5c96b]">[동시입력 콤보 · LED 무선 동기화 · 80×160 LCD 움짤 업로드]</strong> 기능을 쓰려면 아래 Studio 확장 펌웨어를 동글과 우측 기판에 1회 드래그해 넣어 주세요. 이후에는 부트로더 진입 없이 웹에서 바로 변경됩니다.
            </p>

            <div className="space-y-2">
              {[
                {
                  file: "5_right_led_pure_test.uf2",
                  title: "★ 우측 3픽셀 LED 순수 점등 진단용 (ZMK 설정 우회 · 빨/초/파/흰 자동 순환)",
                },
                {
                  file: "4_settings_reset.uf2",
                  title: "4. 설정 완전 초기화용 (LED·전원·페어링 NVS 초기화)",
                },
                {
                  file: "3_nocfree_right_peripheral.uf2",
                  title: "3. 우측 키보드 정식 펌웨어 (80×160 LCD 408KB 앨범 + 3픽셀 LED)",
                },
                {
                  file: "1_nocfree_dongle_central.uf2",
                  title: "1. 무선 동글 정식 펌웨어 (Central + 동시입력 콤보 + 무선 브리지)",
                },
                {
                  file: "2_nocfree_left_peripheral.uf2",
                  title: "2. 좌측 키보드 정식 펌웨어 (Left Peripheral)",
                },
              ].map((fw) => (
                <a
                  key={fw.file}
                  href={`/firmware/${fw.file}`}
                  download={fw.file}
                  className="flex items-center justify-between p-3 rounded-xl bg-[#14171c] hover:bg-[#222730] border border-[#282e38] text-xs text-[#eceef2] transition-colors"
                >
                  <span>{fw.title}</span>
                  <span className="font-mono-num text-[11px] text-[#d8a648] flex items-center gap-1 shrink-0 ml-2">
                    <Download className="w-3.5 h-3.5" />
                    다운로드
                  </span>
                </a>
              ))}
            </div>

            <div className="pt-2 border-t border-[#282e38] space-y-2">
              <div className="text-[11px] text-[#98a1ae]">
                핀셋·분해 없이 USB 연결된 기기를 바로 부트로더(NICENANO)로 전환:
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const d =
                        dongleHid && dongleHid.isOpened()
                          ? dongleHid
                          : await openWoongHidDevice(DONGLE_USB_PID);
                      await d.sendFireAndForget(buildBootloaderPacket());
                      setDongleHid(null);
                      notify("동글이 NICENANO 부트로더 모드로 전환되었습니다.");
                    } catch (err: unknown) {
                      notify(err instanceof Error ? err.message : "부트로더 진입 실패", "err");
                    }
                  }}
                  className="py-2 px-3 rounded-lg bg-[#232830] hover:bg-[#2e3540] border border-[#363f4d] text-xs text-[#eceef2] cursor-pointer"
                >
                  동글 부트로더 진입
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const r = await openWoongHidDevice(RIGHT_LCD_USB_PID);
                      await r.sendFireAndForget(buildBootloaderPacket());
                      notify("우측 기판이 NICENANO 부트로더 모드로 전환되었습니다.");
                    } catch (err: unknown) {
                      notify(err instanceof Error ? err.message : "부트로더 진입 실패", "err");
                    }
                  }}
                  className="py-2 px-3 rounded-lg bg-[#232830] hover:bg-[#2e3540] border border-[#363f4d] text-xs text-[#eceef2] cursor-pointer"
                >
                  우측 기판 부트로더 진입
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
