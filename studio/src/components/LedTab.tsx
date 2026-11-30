import { useState } from "react";
import { Power, Sparkles, Sun } from "lucide-react";
import { buildRgbPacket, type HidDeviceHandle } from "../lib/protocol";
import type { LedPreviewState } from "./SplitKeyboardCanvas";

interface LedTabProps {
  ledState: LedPreviewState;
  onChangeLedState: (next: LedPreviewState) => void;
  dongleHid: HidDeviceHandle | null;
  onConnectDongleHid: () => Promise<HidDeviceHandle | null>;
  onNotify: (msg: string, tone?: "ok" | "err") => void;
}

const PRESETS = [
  { name: "웜 브라스", hue: 39, sat: 82, brt: 50, hex: "#d8a648" },
  { name: "아이스 화이트", hue: 210, sat: 12, brt: 55, hex: "#dce6f2" },
  { name: "IPS 시그널 블루", hue: 205, sat: 92, brt: 55, hex: "#3ba4f6" },
  { name: "에메랄드 그린", hue: 145, sat: 80, brt: 48, hex: "#34d399" },
  { name: "산호 앰버", hue: 16, sat: 88, brt: 50, hex: "#fb7185" },
  { name: "딥 바이올렛", hue: 268, sat: 78, brt: 50, hex: "#a78bfa" },
];

const EFFECTS = [
  { id: 0, label: "단색 고정 (Solid)" },
  { id: 1, label: "숨쉬기 (Breathe)" },
  { id: 2, label: "스펙트럼 순환" },
  { id: 3, label: "스월 웨이브" },
];

const TARGETS = [
  { id: 3, label: "동글 + 우측 3픽셀 바 동시" },
  { id: 2, label: "우측 키보드 3픽셀 바만" },
  { id: 1, label: "무선 동글 단독" },
];

export function LedTab({
  ledState,
  onChangeLedState,
  dongleHid,
  onConnectDongleHid,
  onNotify,
}: LedTabProps) {
  const [target, setTarget] = useState<number>(3);
  const [busy, setBusy] = useState(false);

  const sendRgbCommand = async (nextState: LedPreviewState, subOverride?: number) => {
    const dev = dongleHid ?? (await onConnectDongleHid());
    if (!dev) return;
    try {
      setBusy(true);
      const pkt = buildRgbPacket({
        sub: subOverride ?? (nextState.on ? 3 : 0),
        effect: nextState.effect,
        hue: nextState.hue,
        sat: nextState.sat,
        brt: nextState.brt,
        target,
      });
      await dev.sendAndWaitAck(pkt);
      onNotify("RGB LED 조명 설정이 적용되었습니다.");
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : "LED 제어 전송에 실패했습니다.", "err");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-5 rounded-xl bg-[#1c2026] border border-[#2b313b] p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-[#eceef2]">조명 대상 및 이펙트</h3>
            <p className="text-[11px] text-[#7c8696]">
              우측 키보드 3픽셀 SK6812 바까지 무선으로 동기화됩니다
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const toggled = { ...ledState, on: !ledState.on };
              onChangeLedState(toggled);
              void sendRgbCommand(toggled, toggled.on ? 1 : 0);
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border ${
              ledState.on
                ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-300"
                : "bg-[#232830] border-[#323946] text-[#98a1ae]"
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            {ledState.on ? "조명 켜짐" : "조명 꺼짐"}
          </button>
        </div>

        <div className="space-y-2">
          <span className="text-xs text-[#98a1ae]">적용 대상 선택</span>
          <div className="grid grid-cols-1 gap-1.5">
            {TARGETS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTarget(t.id)}
                className={`py-2 px-3 rounded-lg text-xs font-medium text-left border cursor-pointer transition-colors ${
                  target === t.id
                    ? "bg-[#d8a648]/15 border-[#d8a648] text-[#f5c96b]"
                    : "bg-[#15181d] border-[#262c36] text-[#98a1ae] hover:border-[#384150]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <span className="text-xs text-[#98a1ae]">발광 패턴</span>
          <div className="grid grid-cols-2 gap-2">
            {EFFECTS.map((ef) => (
              <button
                key={ef.id}
                type="button"
                onClick={() => onChangeLedState({ ...ledState, on: true, effect: ef.id })}
                className={`py-2 px-3 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                  ledState.effect === ef.id
                    ? "bg-[#3ba4f6]/15 border-[#3ba4f6] text-[#7cc4fa]"
                    : "bg-[#15181d] border-[#262c36] text-[#98a1ae] hover:border-[#384150]"
                }`}
              >
                {ef.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="lg:col-span-7 rounded-xl bg-[#1c2026] border border-[#2b313b] p-4 space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-[#eceef2]">컬러 프리셋 및 미세 조절</span>
          <button
            type="button"
            disabled={busy}
            onClick={() => sendRgbCommand({ ...ledState, on: true }, 3)}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#d8a648] hover:bg-[#e2b358] text-[#131518] font-semibold text-xs cursor-pointer transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            LED 설정 키보드에 즉시 적용
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() =>
                onChangeLedState({
                  ...ledState,
                  on: true,
                  hue: p.hue,
                  sat: p.sat,
                  brt: p.brt,
                })
              }
              className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#15181d] hover:bg-[#1f242c] border border-[#262c36] text-xs text-[#eceef2] cursor-pointer"
            >
              <span
                style={{ backgroundColor: p.hex }}
                className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/20"
              />
              <span className="truncate">{p.name}</span>
            </button>
          ))}
        </div>

        <div className="space-y-3 pt-1">
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-[#98a1ae]">색상 (Hue)</span>
              <span className="font-mono-num text-[#eceef2]">{ledState.hue}°</span>
            </div>
            <input
              type="range"
              min={0}
              max={359}
              value={ledState.hue}
              onChange={(e) =>
                onChangeLedState({ ...ledState, on: true, hue: Number(e.target.value) })
              }
              className="w-full accent-[#d8a648] cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="text-[#98a1ae]">채도 (Saturation)</span>
              <span className="font-mono-num text-[#eceef2]">{ledState.sat}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={ledState.sat}
              onChange={(e) =>
                onChangeLedState({ ...ledState, on: true, sat: Number(e.target.value) })
              }
              className="w-full accent-[#d8a648] cursor-pointer"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="flex items-center gap-1 text-[#98a1ae]">
                <Sun className="w-3.5 h-3.5" /> 밝기 (배터리 보호 권장 35~60%)
              </span>
              <span className="font-mono-num text-[#f5c96b]">{ledState.brt}%</span>
            </div>
            <input
              type="range"
              min={5}
              max={100}
              value={ledState.brt}
              onChange={(e) =>
                onChangeLedState({ ...ledState, on: true, brt: Number(e.target.value) })
              }
              className="w-full accent-[#d8a648] cursor-pointer"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
