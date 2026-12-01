import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Grid,
  ImagePlus,
  Radio,
  RefreshCw,
  Sliders,
  Sparkles,
  Zap,
} from "lucide-react";
import {
  ALBUM_MAX_PAYLOAD,
  RIGHT_LCD_USB_PID,
  WOONG_CHUNK_NO_ACK,
  WOONG_FMT_PAL8,
  WOONG_FMT_RGB565,
  WOONG_OP_MEDIA_CHUNK,
  WOONG_THEME_ECG,
  WOONG_THEME_STARFIELD,
  buildClearMediaPacket,
  buildGetStatePacket,
  buildMediaUploadPackets,
  buildSetWidgetsPacket,
  clampWidgetConfig,
  openWoongHidDevice,
  parseGetStateResponse,
  resolveSyncedBuiltinTheme,
  type BuiltinThemeId,
  type HidDeviceHandle,
  type MediaUploadSpec,
  type WidgetItemCfg,
  type WidgetLayoutCfg,
} from "../lib/protocol";
import {
  LCD_H,
  LCD_W,
  decodeMediaFileTo80x160,
  encodeRgbaFramesToAlbum,
} from "../lib/mediaEncoder";

interface LcdStudioTabProps {
  frames: Uint8ClampedArray[] | null;
  frameIdx: number;
  frameMs: number;
  onChangeMedia: (frames: Uint8ClampedArray[] | null, frameMs: number) => void;
  builtinTheme: BuiltinThemeId;
  onChangeBuiltinTheme: (theme: BuiltinThemeId) => void;
  builtinEcgFrame: Uint8ClampedArray | null;
  liveCpm: number;
  widgets: WidgetLayoutCfg;
  onChangeWidgets: (next: WidgetLayoutCfg) => void;
  dongleHid: HidDeviceHandle | null;
  onConnectDongleHid: () => Promise<HidDeviceHandle | null>;
  onNotify: (msg: string, tone?: "ok" | "err") => void;
}

type WidgetKey = keyof WidgetLayoutCfg;

const SCALE = 3; // 240 x 480 interactive stage

function buildSampleAnimation(kind: "brass" | "wave"): {
  frames: Uint8ClampedArray[];
  frameMs: number;
} {
  const count = kind === "brass" ? 10 : 12;
  const frames: Uint8ClampedArray[] = [];

  for (let f = 0; f < count; f++) {
    const buf = new Uint8ClampedArray(LCD_W * LCD_H * 4);
    const phase = (f / count) * Math.PI * 2;
    for (let y = 0; y < LCD_H; y++) {
      for (let x = 0; x < LCD_W; x++) {
        const i = (y * LCD_W + x) * 4;
        if (kind === "brass") {
          const glow =
            Math.sin(y * 0.09 - phase) * 0.5 +
            Math.cos(x * 0.12 + phase) * 0.5;
          const v = Math.max(0, glow);
          buf[i] = Math.min(255, Math.round(16 + v * 195));
          buf[i + 1] = Math.min(255, Math.round(18 + v * 140));
          buf[i + 2] = Math.min(255, Math.round(24 + v * 52));
          buf[i + 3] = 255;
        } else {
          const wave =
            Math.sin(x * 0.11 + phase) * 14 +
            Math.cos(y * 0.06 - phase) * 10;
          const band = Math.abs((y + wave) - 82);
          const intensity = Math.max(0, 1 - band / 48);
          buf[i] = Math.round(10 + intensity * 45);
          buf[i + 1] = Math.round(18 + intensity * 145);
          buf[i + 2] = Math.round(36 + intensity * 210);
          buf[i + 3] = 255;
        }
      }
    }
    frames.push(buf);
  }
  return { frames, frameMs: 90 };
}

export function LcdStudioTab({
  frames,
  frameIdx,
  frameMs,
  onChangeMedia,
  builtinTheme,
  onChangeBuiltinTheme,
  builtinEcgFrame,
  liveCpm,
  widgets,
  onChangeWidgets,
  dongleHid,
  onConnectDongleHid,
  onNotify,
}: LcdStudioTabProps) {
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageBoxRef = useRef<HTMLDivElement | null>(null);
  const rightHidRef = useRef<HidDeviceHandle | null>(null);

  const [snapGrid, setSnapGrid] = useState(true);
  const [draggingKey, setDraggingKey] = useState<WidgetKey | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    mode: "wireless" | "wired";
    pct: number;
    detail: string;
  } | null>(null);
  const [rightStatus, setRightStatus] = useState<{
    batteryPct: number;
    bleConnected: boolean;
    albumValid: boolean;
  } | null>(null);

  const encodedSpec = useMemo<MediaUploadSpec | null>(() => {
    if (!frames || frames.length === 0) return null;
    try {
      return encodeRgbaFramesToAlbum(frames, frameMs);
    } catch {
      return null;
    }
  }, [frames, frameMs]);

  // Draw current 80x160 frame onto 240x480 stage canvas
  useEffect(() => {
    const cvs = stageCanvasRef.current;
    if (!cvs) return;
    const ctx = cvs.getContext("2d");
    if (!ctx) return;

    if (frames && frames.length > 0) {
      const f = frames[frameIdx % frames.length];
      const img = new ImageData(new Uint8ClampedArray(f), LCD_W, LCD_H);
      ctx.putImageData(img, 0, 0);
    } else if (builtinTheme === WOONG_THEME_ECG && builtinEcgFrame) {
      const img = new ImageData(new Uint8ClampedArray(builtinEcgFrame), LCD_W, LCD_H);
      ctx.putImageData(img, 0, 0);
    } else {
      const grad = ctx.createLinearGradient(0, 0, 0, LCD_H);
      grad.addColorStop(0, "#0a0e1c");
      grad.addColorStop(1, "#1a1c46");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, LCD_W, LCD_H);
      ctx.fillStyle = "#fad65a";
      for (let i = 0; i < 16; i++) {
        const sx = (i * 19 + 7) % 76 + 2;
        const sy = (i * 29 + 13) % 126 + 4;
        ctx.fillRect(sx, sy, 1, 1);
      }
      ctx.fillStyle = "#090b12";
      ctx.fillRect(0, 134, LCD_W, 26);
    }
  }, [frames, frameIdx, builtinTheme, builtinEcgFrame]);

  const handleFilePicked = async (file: File | undefined) => {
    if (!file) return;
    try {
      const decoded = await decodeMediaFileTo80x160(file);
      onChangeMedia(decoded.frames, decoded.frameMs);
      onNotify(
        `'${file.name}' 이미지를 80×160 비율로 최적화했습니다 (${decoded.frames.length}프레임).`
      );
    } catch (err: unknown) {
      onNotify(
        err instanceof Error ? err.message : "이미지/GIF 디코딩에 실패했습니다.",
        "err"
      );
    }
  };

  const updateWidgetItem = (key: WidgetKey, patch: Partial<WidgetItemCfg>) => {
    const next = clampWidgetConfig({
      ...widgets,
      [key]: { ...widgets[key], ...patch },
    });
    onChangeWidgets(next);
  };

  const handlePointerMoveStage = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingKey || !stageBoxRef.current) return;
    const rect = stageBoxRef.current.getBoundingClientRect();
    let rawX = (e.clientX - rect.left) / SCALE - 12;
    let rawY = (e.clientY - rect.top) / SCALE - 5;
    if (snapGrid && !e.shiftKey) {
      rawX = Math.round(rawX / 8) * 8;
      rawY = Math.round(rawY / 8) * 8;
    }
    updateWidgetItem(draggingKey, { x: rawX, y: rawY });
  };

  const applyWidgetsOnly = async () => {
    const dev = rightHidRef.current ?? dongleHid ?? (await onConnectDongleHid());
    if (!dev) return;
    try {
      await dev.sendAndWaitAck(buildSetWidgetsPacket(widgets));
      onNotify("위젯 배치 및 색상이 우측 LCD에 즉시 반영되었습니다.");
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : "위젯 배치 전송에 실패했습니다.", "err");
    }
  };

  const syncRightState = async () => {
    const dev = rightHidRef.current ?? dongleHid ?? (await onConnectDongleHid());
    if (!dev) return;
    try {
      const resp = await dev.sendAndWaitAck(buildGetStatePacket());
      const parsed = parseGetStateResponse(resp);
      if (parsed) {
        setRightStatus({
          batteryPct: parsed.batteryPct,
          bleConnected: parsed.bleConnected,
          albumValid: parsed.albumValid,
        });
        onChangeWidgets(parsed.widgets);
        onChangeBuiltinTheme(resolveSyncedBuiltinTheme(parsed));
        if (!parsed.albumValid) {
          onChangeMedia(null, 120);
        }
        onNotify(`우측 키보드 상태 동기화 완료 (배터리 ${parsed.batteryPct}%)`);
      }
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : "우측 상태 조회에 실패했습니다.", "err");
    }
  };

  const runMediaUpload = async (mode: "wireless" | "wired") => {
    let dev: HidDeviceHandle | null = null;
    try {
      if (mode === "wired") {
        if (!rightHidRef.current || !rightHidRef.current.isOpened()) {
          rightHidRef.current = await openWoongHidDevice(RIGHT_LCD_USB_PID, () => {
            rightHidRef.current = null;
          });
        }
        dev = rightHidRef.current;
      } else {
        dev = dongleHid && dongleHid.isOpened() ? dongleHid : await onConnectDongleHid();
      }
    } catch (err: unknown) {
      onNotify(
        err instanceof Error
          ? err.message
          : mode === "wired"
          ? "우측 키보드 USB 연결을 찾지 못했습니다."
          : "무선 동글 연결을 찾지 못했습니다.",
        "err"
      );
      return;
    }

    if (!dev) return;

    const startedAt = performance.now();
    try {
      /* If frames === null, activate selected built-in procedural theme via OP_MEDIA_CLEAR */
      if (!encodedSpec) {
        const isEcg = builtinTheme === WOONG_THEME_ECG;
        setUploadProgress({
          mode,
          pct: 50,
          detail: isEcg
            ? "심전도(ECG) 모니터 테마 및 위젯 배치 적용 중..."
            : "기본 별빛 야경 배경 및 위젯 배치 적용 중...",
        });
        await dev.sendAndWaitAck(buildSetWidgetsPacket(widgets), 4000);
        await dev.sendAndWaitAck(buildClearMediaPacket(builtinTheme), 5000);
        setRightStatus((prev) => (prev ? { ...prev, albumValid: false } : prev));
        onNotify(
          isEcg
            ? "심전도(ECG) 모니터 테마와 위젯 배치가 적용되었습니다."
            : "기본 별빛 야경 배경과 위젯 배치가 적용되었습니다."
        );
        return;
      }

      const packets = buildMediaUploadPackets(encodedSpec);
      setUploadProgress({
        mode,
        pct: 1,
        detail: "위젯 배치 동기화 및 플래시 영역 준비 중...",
      });

      await dev.sendAndWaitAck(buildSetWidgetsPacket(widgets), 4000);

      for (let i = 0; i < packets.length; i++) {
        const pkt = packets[i];
        const noAckChunk =
          pkt[0] === WOONG_OP_MEDIA_CHUNK && (pkt[3] & WOONG_CHUNK_NO_ACK) !== 0;

        if (noAckChunk) {
          await dev.sendFireAndForget(pkt);
        } else {
          const isHeavyStep = i === 0 || i === packets.length - 1;
          await dev.sendAndWaitAck(pkt, isHeavyStep ? 6000 : 4000);
        }

        if (i % 8 === 0 || i === packets.length - 1) {
          const pct = Math.max(2, Math.round(((i + 1) / packets.length) * 100));
          setUploadProgress({
            mode,
            pct,
            detail:
              i === packets.length - 1
                ? "CRC32 무결성 검증 및 화면 전환 중..."
                : `${i + 1} / ${packets.length} 패킷 전송 중 (${pct}%)`,
          });
        }
      }

      const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1);
      setRightStatus((prev) => (prev ? { ...prev, albumValid: true } : prev));
      onNotify(
        `${
          mode === "wired" ? "유선 직결" : "무선 동글 경유"
        } 전송 완료 (${elapsedSec}초, CRC32 검증 통과)`
      );
    } catch (err: unknown) {
      if (mode === "wired") {
        rightHidRef.current = null;
      }
      onNotify(
        err instanceof Error
          ? err.message
          : "미디어 전송이 중단되었습니다. 기존 화면은 안전하게 유지됩니다.",
        "err"
      );
    } finally {
      setUploadProgress(null);
    }
  };

  const usedBytes = encodedSpec?.payload.byteLength ?? 0;
  const usedPct = Math.min(100, Math.round((usedBytes / ALBUM_MAX_PAYLOAD) * 100));

  const widgetRows: Array<{ key: WidgetKey; title: string; sample: string }> = [
    {
      key: "bat",
      title: "배터리 잔량",
      sample: rightStatus ? `⚡${rightStatus.batteryPct}%` : "⚡88%",
    },
    {
      key: "ble",
      title: "무선 연결 상태",
      sample: rightStatus && !rightStatus.bleConnected ? "🛜 --" : "🛜 OK",
    },
    {
      key: "layer",
      title: !frames && builtinTheme === WOONG_THEME_ECG ? "타자속도 / 레이어" : "현재 레이어",
      sample: !frames && builtinTheme === WOONG_THEME_ECG ? String(liveCpm) : "Base",
    },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Center-Left: True-Ratio 80x160 Interactive Preview Stage */}
      <div className="lg:col-span-5 rounded-xl bg-[#1c2026] border border-[#2b313b] p-4 flex flex-col items-center justify-between gap-4">
        <div className="w-full flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-[#eceef2]">
              0.96&quot; 80×160 LCD 실시간 편집기
            </h3>
            <p className="text-[11px] text-[#7c8696]">
              상태 알약을 마우스로 드래그해 원하는 위치에 배치하세요
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSnapGrid((v) => !v)}
              title="8px 스냅 격자 표시 (Shift 누른 채 드래그 시 1px 미세 이동)"
              className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer border ${
                snapGrid
                  ? "bg-[#3ba4f6]/15 border-[#3ba4f6]/50 text-[#7cc4fa]"
                  : "bg-[#15181d] border-[#282e38] text-[#98a1ae]"
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
              격자 스냅
            </button>
            <button
              type="button"
              onClick={syncRightState}
              title="우측 키보드 배터리 및 위젯 설정 불러오기"
              className="p-1.5 rounded bg-[#232830] hover:bg-[#2d3440] border border-[#323946] text-[#eceef2] cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Physical Bezel + 240x480 Canvas */}
        <div className="p-3 rounded-2xl bg-[#101317] border-2 border-[#2a313d] shadow-inner">
          <div
            ref={stageBoxRef}
            onPointerMove={handlePointerMoveStage}
            onPointerUp={() => setDraggingKey(null)}
            onPointerCancel={() => setDraggingKey(null)}
            style={{ width: LCD_W * SCALE, height: LCD_H * SCALE }}
            className="relative overflow-hidden rounded-md bg-black select-none touch-none"
          >
            <canvas
              ref={stageCanvasRef}
              width={LCD_W}
              height={LCD_H}
              className="w-full h-full pixelated block"
            />

            {snapGrid && (
              <div
                className="absolute inset-0 pointer-events-none opacity-25"
                style={{
                  backgroundImage:
                    "linear-gradient(to right, rgba(255,255,255,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.22) 1px, transparent 1px)",
                  backgroundSize: `${8 * SCALE}px ${8 * SCALE}px`,
                }}
              />
            )}

            {widgetRows.map(({ key, sample }) => {
              const cfg = widgets[key];
              if (!cfg.visible) return null;
              return (
                <div
                  key={key}
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDraggingKey(key);
                  }}
                  style={{
                    left: cfg.x * SCALE,
                    top: cfg.y * SCALE,
                    color: cfg.colorHex,
                    backgroundColor: cfg.darkPill ? "rgba(8, 10, 14, 0.72)" : "transparent",
                  }}
                  className={`absolute font-mono-num text-[13px] font-semibold leading-none px-1.5 py-1 rounded cursor-grab active:cursor-grabbing border ${
                    draggingKey === key ? "border-[#d8a648]" : "border-transparent hover:border-white/30"
                  }`}
                >
                  {sample}
                </div>
              );
            })}
          </div>
        </div>

        <div className="w-full flex items-center justify-between text-[11px] text-[#8b95a5] px-1">
          <span>해상도: 80 × 160 px (세로형 IPS)</span>
          {rightStatus && (
            <span className="font-mono-num text-emerald-300">
              우측 배터리 {rightStatus.batteryPct}% · {rightStatus.bleConnected ? "BLE 정상" : "대기"}
            </span>
          )}
        </div>
      </div>

      {/* Right Column: File/Sample Picker + Widget Controls + Two Explicit Upload Buttons */}
      <div className="lg:col-span-7 flex flex-col gap-4">
        {/* 1. Media Upload & Compression Budget */}
        <div className="rounded-xl bg-[#1c2026] border border-[#2b313b] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#eceef2]">배경 이미지 / 움짤(GIF) 선택</h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onChangeBuiltinTheme(WOONG_THEME_STARFIELD);
                  onChangeMedia(null, 120);
                }}
                className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer transition-colors ${
                  !frames && builtinTheme === WOONG_THEME_STARFIELD
                    ? "bg-[#232830] border-[#d8a648] text-[#eceef2]"
                    : "bg-[#16191e] hover:bg-[#232830] border-[#2b313b] text-[#98a1ae]"
                }`}
              >
                기본 별빛 배경
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeBuiltinTheme(WOONG_THEME_ECG);
                  onChangeMedia(null, 45);
                }}
                className={`flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] cursor-pointer transition-colors ${
                  !frames && builtinTheme === WOONG_THEME_ECG
                    ? "bg-[#11261b] border-[#38fa7c] text-[#6ee7b7]"
                    : "bg-[#16191e] hover:bg-[#232830] border-[#2b313b] text-[#38fa7c]"
                }`}
              >
                <Activity className="w-3 h-3" />
                심전도 모니터
              </button>
              <button
                type="button"
                onClick={() => {
                  const s = buildSampleAnimation("brass");
                  onChangeMedia(s.frames, s.frameMs);
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#16191e] hover:bg-[#232830] border border-[#2b313b] text-[11px] text-[#f5c96b] cursor-pointer"
              >
                <Sparkles className="w-3 h-3" />
                브라스 파동 샘플
              </button>
              <button
                type="button"
                onClick={() => {
                  const s = buildSampleAnimation("wave");
                  onChangeMedia(s.frames, s.frameMs);
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#16191e] hover:bg-[#232830] border border-[#2b313b] text-[11px] text-[#7cc4fa] cursor-pointer"
              >
                <Sparkles className="w-3 h-3" />
                블루 오로라 샘플
              </button>
            </div>
          </div>

          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void handleFilePicked(e.dataTransfer.files?.[0]);
            }}
            className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3.5 rounded-xl border border-dashed border-[#3a4250] hover:border-[#d8a648] bg-[#14171c] cursor-pointer transition-colors"
          >
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-[#222730] text-[#d8a648]">
                <ImagePlus className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xs font-semibold text-[#eceef2]">
                  PNG · JPG · WebP · 움직이는 GIF 끌어놓기 또는 파일 선택
                </div>
                <div className="text-[11px] text-[#7c8696]">
                  80×160 중앙 크롭 및 408KB 플래시 용량에 맞춰 무손실 RGB565 / 256색 팔레트로 자동 최적화됩니다
                </div>
              </div>
            </div>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(e) => void handleFilePicked(e.target.files?.[0])}
              className="hidden"
            />
            <span className="shrink-0 px-3 py-1.5 rounded-lg bg-[#232830] border border-[#323946] text-xs text-[#eceef2]">
              파일 찾기
            </span>
          </label>

          {/* Compression & Flash Capacity Meter */}
          <div className="p-3 rounded-lg bg-[#14171c] border border-[#262c36] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-[#98a1ae]">인코딩 포맷:</span>
                {encodedSpec ? (
                  <span className="font-mono-num px-2 py-0.5 rounded bg-[#232830] text-[#eceef2]">
                    {encodedSpec.format === WOONG_FMT_RGB565
                      ? "RGB565 16비트 무손실"
                      : encodedSpec.format === WOONG_FMT_PAL8
                      ? "PAL8 256색 고밀도 압축"
                      : "RAW"}
                    {" · "}
                    {encodedSpec.frameCount}프레임
                  </span>
                ) : (
                  <span className="text-[#66707f]">
                    {builtinTheme === WOONG_THEME_ECG
                      ? "내장 심전도(ECG) 실시간 엔진"
                      : "내장 기본 별빛 배경 사용 중"}
                  </span>
                )}
              </div>
              <span className="font-mono-num text-xs text-[#eceef2]">
                {(usedBytes / 1024).toFixed(1)} KB / {(ALBUM_MAX_PAYLOAD / 1024).toFixed(0)} KB ({usedPct}%)
              </span>
            </div>

            <div className="w-full h-2 rounded-full bg-[#222730] overflow-hidden">
              <div
                style={{ width: `${usedPct}%` }}
                className="h-full bg-gradient-to-r from-[#3ba4f6] to-[#d8a648] transition-all"
              />
            </div>

            {frames && frames.length > 1 && (
              <div className="flex items-center justify-between gap-4 pt-1">
                <span className="text-[11px] text-[#98a1ae]">움짤 재생 간격 (프레임 속도)</span>
                <div className="flex items-center gap-2 flex-1 max-w-[240px]">
                  <input
                    type="range"
                    min={45}
                    max={400}
                    step={5}
                    value={frameMs}
                    onChange={(e) => onChangeMedia(frames, Number(e.target.value))}
                    className="w-full accent-[#d8a648] cursor-pointer"
                  />
                  <span className="font-mono-num text-xs text-[#f5c96b] w-14 text-right">
                    {frameMs}ms
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 2. Overlay Status Widgets Fine Control */}
        <div className="rounded-xl bg-[#1c2026] border border-[#2b313b] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#d8a648]" />
              <h3 className="text-sm font-semibold text-[#eceef2]">상단/하단 오버레이 위젯 설정</h3>
            </div>
            <button
              type="button"
              onClick={applyWidgetsOnly}
              className="px-3 py-1.5 rounded-lg bg-[#232830] hover:bg-[#2e3540] border border-[#363f4d] text-xs font-medium text-[#eceef2] cursor-pointer"
            >
              위젯 배치만 즉시 적용
            </button>
          </div>

          <div className="space-y-2">
            {widgetRows.map(({ key, title }) => {
              const item = widgets[key];
              return (
                <div
                  key={key}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#14171c] border border-[#262c36]"
                >
                  <label className="flex items-center gap-2 text-xs font-medium text-[#eceef2] min-w-[125px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={item.visible}
                      onChange={(e) => updateWidgetItem(key, { visible: e.target.checked })}
                      className="accent-[#d8a648] rounded cursor-pointer"
                    />
                    {title}
                  </label>

                  <label className="flex items-center gap-1.5 text-[11px] text-[#98a1ae] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={item.darkPill}
                      onChange={(e) => updateWidgetItem(key, { darkPill: e.target.checked })}
                      className="accent-[#3ba4f6] rounded cursor-pointer"
                    />
                    반투명 배경
                  </label>

                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={item.colorHex}
                      onChange={(e) => updateWidgetItem(key, { colorHex: e.target.value })}
                      title="텍스트 색상"
                      className="w-6 h-6 rounded bg-transparent border border-[#363f4d] cursor-pointer"
                    />
                    <div className="flex items-center gap-1 font-mono-num text-[11px] text-[#98a1ae]">
                      <span>X</span>
                      <input
                        type="number"
                        min={0}
                        max={72}
                        value={item.x}
                        onChange={(e) => updateWidgetItem(key, { x: Number(e.target.value) })}
                        className="w-12 px-1.5 py-0.5 rounded bg-[#1c2026] border border-[#2b313b] text-[#eceef2]"
                      />
                      <span>Y</span>
                      <input
                        type="number"
                        min={0}
                        max={148}
                        value={item.y}
                        onChange={(e) => updateWidgetItem(key, { y: Number(e.target.value) })}
                        className="w-12 px-1.5 py-0.5 rounded bg-[#1c2026] border border-[#2b313b] text-[#eceef2]"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. Two Explicit Upload Actions: Wireless via Dongle vs 1-Second Wired USB */}
        <div className="rounded-xl bg-[#1c2026] border border-[#2b313b] p-4 space-y-3">
          {uploadProgress && (
            <div className="p-3 rounded-lg bg-[#14171c] border border-[#3ba4f6]/40 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#7cc4fa] font-medium">{uploadProgress.detail}</span>
                <span className="font-mono-num text-[#eceef2]">{uploadProgress.pct}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-[#222730] overflow-hidden">
                <div
                  style={{ width: `${uploadProgress.pct}%` }}
                  className="h-full bg-[#3ba4f6] transition-all duration-150"
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={uploadProgress !== null}
              onClick={() => void runMediaUpload("wireless")}
              className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#232b36] hover:bg-[#2c3644] border border-[#3ba4f6]/50 text-[#eceef2] font-semibold text-xs cursor-pointer transition-colors disabled:opacity-50"
            >
              <Radio className="w-4 h-4 text-[#3ba4f6]" />
              <span>📡 무선 전송 (동글 경유)</span>
            </button>

            <button
              type="button"
              disabled={uploadProgress !== null}
              onClick={() => void runMediaUpload("wired")}
              className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#d8a648] hover:bg-[#e3b458] text-[#131518] font-semibold text-xs cursor-pointer transition-colors disabled:opacity-50"
            >
              <Zap className="w-4 h-4" />
              <span>⚡ 유선 1초 전송 (우측 USB 직결)</span>
            </button>
          </div>

          <p className="text-[11px] text-[#7c8696] leading-relaxed">
            정지 이미지 및 위젯 변경은 무선 전송으로도 수 초 내 완료되며, 대용량 움짤(GIF)은 우측 키보드에 USB-C 케이블을 잠시 꽂고 [⚡ 유선 1초 전송]을 누르면 약 1~2초 만에 플래시에 기록됩니다.
          </p>
        </div>
      </div>
    </div>
  );
}
