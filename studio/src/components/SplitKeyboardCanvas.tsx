import { useEffect, useRef } from "react";
import { KEYS_82, type KeyGeo } from "../lib/layout82";
import { LCD_H, LCD_W } from "../lib/mediaEncoder";
import type { WidgetLayoutCfg } from "../lib/protocol";

export interface LedPreviewState {
  on: boolean;
  hue: number;
  sat: number;
  brt: number;
  effect: number;
}

interface SplitKeyboardCanvasProps {
  selectedPos: number | null;
  onSelectKey: (pos: number) => void;
  bindingLabels?: Map<number, string>;
  comboHighlightPair?: [number, number] | null;
  comboPickTarget?: 1 | 2 | null;
  pressedPositions?: ReadonlySet<number>;
  testedPositions?: ReadonlySet<number>;
  ledPreview: LedPreviewState;
  lcdFrames: Uint8ClampedArray[] | null;
  lcdFrameIdx: number;
  builtinEcgFrame?: Uint8ClampedArray | null;
  liveCpm?: number | null;
  widgets: WidgetLayoutCfg;
  activeLayerIndex: number;
  onClickLcdBay?: () => void;
  onClickLedBar?: () => void;
}

const UNIT_PX = 50;
const GAP_PX = 4;
const RIGHT_SHIFT_U = 0.85;

export function SplitKeyboardCanvas({
  selectedPos,
  onSelectKey,
  bindingLabels,
  comboHighlightPair,
  comboPickTarget,
  pressedPositions,
  testedPositions,
  ledPreview,
  lcdFrames,
  lcdFrameIdx,
  builtinEcgFrame,
  liveCpm,
  widgets,
  activeLayerIndex,
  onClickLcdBay,
  onClickLedBar,
}: SplitKeyboardCanvasProps) {
  const miniCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const cvs = miniCanvasRef.current;
    if (!cvs) return;
    const ctx = cvs.getContext("2d");
    if (!ctx) return;

    if (lcdFrames && lcdFrames.length > 0) {
      const frame = lcdFrames[lcdFrameIdx % lcdFrames.length];
      const img = new ImageData(new Uint8ClampedArray(frame), LCD_W, LCD_H);
      ctx.putImageData(img, 0, 0);
    } else if (builtinEcgFrame) {
      const img = new ImageData(new Uint8ClampedArray(builtinEcgFrame), LCD_W, LCD_H);
      ctx.putImageData(img, 0, 0);
    } else {
      const grad = ctx.createLinearGradient(0, 0, 0, LCD_H);
      grad.addColorStop(0, "#0a0e1c");
      grad.addColorStop(1, "#1a1a46");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, LCD_W, LCD_H);
      ctx.fillStyle = "#fad65a";
      for (let i = 0; i < 12; i++) {
        const sx = (i * 19 + 7) % 74 + 3;
        const sy = (i * 29 + 13) % 120 + 6;
        ctx.fillRect(sx, sy, 1.5, 1.5);
      }
      ctx.fillStyle = "#090b12";
      ctx.fillRect(0, 134, LCD_W, 26);
    }
  }, [lcdFrames, lcdFrameIdx, builtinEcgFrame]);

  const totalWidth = Math.round((16.75 + RIGHT_SHIFT_U) * UNIT_PX);
  const totalHeight = Math.round(6.05 * UNIT_PX);

  const ledCssColor = ledPreview.on
    ? `hsl(${ledPreview.hue}deg ${ledPreview.sat}% ${Math.max(
        22,
        Math.min(68, 18 + ledPreview.brt * 0.5)
      )}%)`
    : "#222730";

  const renderKey = (k: KeyGeo) => {
    const xBase = k.side === "right" ? k.xU + RIGHT_SHIFT_U : k.xU;
    const left = Math.round(xBase * UNIT_PX);
    const top = Math.round(k.yU * UNIT_PX);
    const width = Math.round(k.wU * UNIT_PX - GAP_PX);
    const height = Math.round(k.hU * UNIT_PX - GAP_PX);

    const isTesterMode = pressedPositions != null || testedPositions != null;
    const isPressed = pressedPositions?.has(k.pos) ?? false;
    const isTested = testedPositions?.has(k.pos) ?? false;
    const isSelected = !isTesterMode && selectedPos === k.pos;
    const isComboPartner =
      !isTesterMode &&
      comboHighlightPair != null &&
      (comboHighlightPair[0] === k.pos || comboHighlightPair[1] === k.pos);

    const liveLabel = bindingLabels?.get(k.pos);
    const primaryText = liveLabel ?? k.label;
    const showSub = !liveLabel && k.subLabel;

    const stateClass = isPressed
      ? "woong-keycap-pressed"
      : isTested
      ? "woong-keycap-tested"
      : isSelected
      ? "woong-keycap-selected"
      : isComboPartner
      ? "woong-keycap-combo"
      : "";

    const labelColorClass = isPressed
      ? "text-[#e0f2fe]"
      : isTested
      ? "text-[#6ee7b7]"
      : isSelected
      ? "text-[#f5c96b]"
      : isComboPartner
      ? "text-[#7cc4fa]"
      : "text-[#eceef2]";

    return (
      <button
        key={k.pos}
        type="button"
        onClick={() => onSelectKey(k.pos)}
        style={{ left, top, width, height }}
        title={`Position #${k.pos} (${k.label})`}
        className={`woong-keycap absolute flex flex-col justify-between p-1.5 text-left select-none cursor-pointer ${stateClass}`}
      >
        <div className="flex items-start justify-between w-full leading-none">
          <span className={`text-[11px] font-medium tracking-tight truncate ${labelColorClass}`}>
            {primaryText}
          </span>
          <span className="font-mono-num text-[9px] text-[#5c6574]">
            {k.pos}
          </span>
        </div>
        <div className="flex items-end justify-between w-full leading-none">
          <span className="text-[10px] text-[#8b95a5]">
            {showSub ? k.subLabel : ""}
          </span>
          {isTested && !isPressed && (
            <span className="font-mono-num text-[9px] text-emerald-400 font-bold">
              ✓
            </span>
          )}
          {isComboPartner && (
            <span className="font-mono-num text-[9px] px-1 py-0.5 rounded bg-[#3ba4f6]/20 text-[#7cc4fa]">
              {comboHighlightPair?.[0] === k.pos ? "K1" : "K2"}
            </span>
          )}
        </div>
      </button>
    );
  };

  // Embedded 0.96" 80x160 portrait LCD sits at Right xU=15.75, yU=2.05 (1U wide x 2U tall!)
  const lcdLeft = Math.round((15.75 + RIGHT_SHIFT_U) * UNIT_PX);
  const lcdTop = Math.round(2.05 * UNIT_PX);
  const lcdWidth = Math.round(1.0 * UNIT_PX - GAP_PX);
  const lcdHeight = Math.round(2.0 * UNIT_PX - GAP_PX);

  // Embedded 3-pixel vertical RGB LED bar sits between RCtrl (12..13U) and Left Arrow (13.75U)
  const ledLeft = Math.round((13.18 + RIGHT_SHIFT_U) * UNIT_PX);
  const ledTop = Math.round(5.12 * UNIT_PX);
  const ledWidth = Math.round(0.38 * UNIT_PX);
  const ledHeight = Math.round(0.82 * UNIT_PX);

  return (
    <section className="w-full rounded-xl bg-[#181b20] border border-[#282e38] p-4 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 px-1">
        <div className="flex items-center gap-3">
          <span className="text-xs font-medium uppercase tracking-wider text-[#98a1ae]">
            Woong Split65 물리 배치도 (82 Keys)
          </span>
          {comboPickTarget && (
            <span className="text-xs px-2 py-0.5 rounded bg-[#3ba4f6]/20 border border-[#3ba4f6]/50 text-[#7cc4fa]">
              콤보 {comboPickTarget === 1 ? "첫 번째 키" : "두 번째 키"}를 위 키보드에서 클릭하세요
            </span>
          )}
        </div>
        <div className="flex items-center gap-4 text-[11px] text-[#7c8696]">
          {pressedPositions != null || testedPositions != null ? (
            <>
              <span className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#38bdf8]" />
                누르는 중
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#10b981]" />
                입력 확인됨 ({testedPositions?.size ?? 0}/82)
              </span>
            </>
          ) : (
            <>
              <span className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#d8a648]" />
                선택된 키
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#3ba4f6]" />
                동시입력 파트너
              </span>
            </>
          )}
        </div>
      </div>

      <div className="w-full overflow-x-auto pb-2">
        <div
          className="relative mx-auto"
          style={{ width: totalWidth + 24, height: totalHeight + 24 }}
        >
          {/* Left & Right split housing silhouettes */}
          <div
            className="absolute rounded-xl bg-[#13161b] border border-[#252b35]"
            style={{
              left: 2,
              top: 2,
              width: Math.round(7.25 * UNIT_PX) + 16,
              height: totalHeight + 20,
            }}
          />
          <div
            className="absolute rounded-xl bg-[#13161b] border border-[#252b35]"
            style={{
              left: Math.round((7.25 + RIGHT_SHIFT_U) * UNIT_PX) + 4,
              top: 2,
              width: Math.round(9.5 * UNIT_PX) + 16,
              height: totalHeight + 20,
            }}
          />

          <div className="absolute left-3 top-3" style={{ width: totalWidth, height: totalHeight }}>
            {KEYS_82.map(renderKey)}

            {/* 0.96" 80x160 Portrait IPS LCD Bay */}
            <button
              type="button"
              onClick={onClickLcdBay}
              title="80×160 IPS LCD 스튜디오 열기"
              style={{ left: lcdLeft, top: lcdTop, width: lcdWidth, height: lcdHeight }}
              className="absolute rounded-md bg-[#090b0f] border border-[#3ba4f6]/60 overflow-hidden cursor-pointer group shadow-[0_0_12px_rgba(59,164,246,0.14)]"
            >
              <canvas
                ref={miniCanvasRef}
                width={LCD_W}
                height={LCD_H}
                className="w-full h-full object-cover pixelated"
              />
              {widgets.bat.visible && (
                <span
                  style={{
                    left: `${(widgets.bat.x / LCD_W) * 100}%`,
                    top: `${(widgets.bat.y / LCD_H) * 100}%`,
                    color: widgets.bat.colorHex,
                  }}
                  className="absolute text-[7px] font-mono-num leading-none px-0.5 rounded bg-black/65 pointer-events-none"
                >
                  88%
                </span>
              )}
              {widgets.ble.visible && (
                <span
                  style={{
                    left: `${(widgets.ble.x / LCD_W) * 100}%`,
                    top: `${(widgets.ble.y / LCD_H) * 100}%`,
                    color: widgets.ble.colorHex,
                  }}
                  className="absolute text-[7px] font-mono-num leading-none px-0.5 rounded bg-black/65 pointer-events-none"
                >
                  OK
                </span>
              )}
              {widgets.layer.visible && (
                <span
                  style={{
                    left: `${(widgets.layer.x / LCD_W) * 100}%`,
                    top: `${(widgets.layer.y / LCD_H) * 100}%`,
                    color: widgets.layer.colorHex,
                  }}
                  className="absolute text-[7px] font-mono-num leading-none px-0.5 rounded bg-black/65 pointer-events-none"
                >
                  {activeLayerIndex === 0
                    ? liveCpm != null && !lcdFrames
                      ? String(liveCpm)
                      : "Base"
                    : `L${activeLayerIndex}`}
                </span>
              )}
              <span className="absolute inset-0 bg-[#3ba4f6]/0 group-hover:bg-[#3ba4f6]/15 transition-colors" />
            </button>

            {/* 3-Pixel Vertical SK6812 RGB Bar */}
            <button
              type="button"
              onClick={onClickLedBar}
              title="우측 3픽셀 RGB LED 조명 설정 열기"
              style={{ left: ledLeft, top: ledTop, width: ledWidth, height: ledHeight }}
              className="absolute rounded-md bg-[#0f1217] border border-[#2f3744] hover:border-[#d8a648] flex flex-col items-center justify-around py-1 cursor-pointer transition-colors"
            >
              {[0, 1, 2].map((idx) => (
                <span
                  key={idx}
                  style={{
                    backgroundColor: ledCssColor,
                    boxShadow: ledPreview.on ? `0 0 8px ${ledCssColor}` : "none",
                  }}
                  className="w-2.5 h-2 rounded-[2px] transition-all"
                />
              ))}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
