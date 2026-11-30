import { useMemo, useState } from "react";
import { Check, Crosshair, PlugZap, RefreshCw } from "lucide-react";
import { findKeyByPos } from "../lib/layout82";
import {
  DONGLE_USB_PID,
  buildGetCombosPacket,
  buildSetComboPacket,
  parseComboPageResponse,
  type ComboEntry,
  type HidDeviceHandle,
} from "../lib/protocol";
import { KEY_CATALOG } from "../lib/zmkStudioClient";

interface ComboTabProps {
  dongleHid: HidDeviceHandle | null;
  onConnectDongleHid: () => Promise<HidDeviceHandle | null>;
  combos: ComboEntry[];
  onCombosChange: (next: ComboEntry[]) => void;
  activeSlot: number;
  onSelectSlot: (slot: number) => void;
  pickTarget: 1 | 2 | null;
  onSetPickTarget: (target: 1 | 2 | null) => void;
  onNotify: (msg: string, tone?: "ok" | "err") => void;
}

const KEYBOARD_PAGE_OPTIONS = KEY_CATALOG.filter((k) => (k.code >>> 16) === 0x07);

function usageLabel(hidUsage: number): string {
  const match = KEYBOARD_PAGE_OPTIONS.find((k) => (k.code & 0xffff) === (hidUsage & 0xffff));
  return match ? match.label : `0x${hidUsage.toString(16).toUpperCase()}`;
}

export function ComboTab({
  dongleHid,
  onConnectDongleHid,
  combos,
  onCombosChange,
  activeSlot,
  onSelectSlot,
  pickTarget,
  onSetPickTarget,
  onNotify,
}: ComboTabProps) {
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");

  const current = combos[activeSlot] ?? {
    enabled: false,
    key1: 64,
    key2: 65,
    layerMask: 0xff,
    hidUsage: 0x05,
    timeoutMs: 38,
  };

  const updateCurrent = (patch: Partial<ComboEntry>) => {
    const next = combos.map((c, idx) => (idx === activeSlot ? { ...c, ...patch } : c));
    onCombosChange(next);
  };

  const filteredKeys = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return KEYBOARD_PAGE_OPTIONS;
    return KEYBOARD_PAGE_OPTIONS.filter((k) => k.label.toLowerCase().includes(q));
  }, [search]);

  const loadFromDongle = async (handle?: HidDeviceHandle | null) => {
    const dev = handle ?? dongleHid ?? (await onConnectDongleHid());
    if (!dev) return;
    try {
      setBusy(true);
      const loaded: ComboEntry[] = [];
      for (let page = 0; page < 3; page++) {
        const resp = await dev.sendAndWaitAck(buildGetCombosPacket(page));
        loaded.push(...parseComboPageResponse(resp));
      }
      if (loaded.length === 16) {
        onCombosChange(loaded);
        onNotify("동글에서 16개 동시입력 콤보 슬롯을 불러왔습니다.");
      }
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : "콤보 목록 읽기에 실패했습니다.", "err");
    } finally {
      setBusy(false);
    }
  };

  const saveSlotToDongle = async () => {
    if (current.key1 === current.key2) {
      onNotify("첫 번째 키와 두 번째 키는 서로 다른 스위치여야 합니다.", "err");
      return;
    }
    const dev = dongleHid ?? (await onConnectDongleHid());
    if (!dev) return;
    if (dev.productId && dev.productId !== DONGLE_USB_PID) {
      onNotify("동시입력 콤보는 무선 동글(Woong Split65)에서 처리됩니다. 동글을 선택해 주세요.", "err");
      return;
    }
    try {
      setBusy(true);
      await dev.sendAndWaitAck(buildSetComboPacket(activeSlot, current));
      const k1Name = findKeyByPos(current.key1)?.label ?? `#${current.key1}`;
      const k2Name = findKeyByPos(current.key2)?.label ?? `#${current.key2}`;
      onNotify(
        `슬롯 #${activeSlot + 1} (${k1Name} + ${k2Name} → ${usageLabel(
          current.hidUsage
        )}) 설정이 동글에 즉시 적용 및 저장되었습니다.`
      );
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : "콤보 저장에 실패했습니다.", "err");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Slot List (16 slots) */}
      <div className="lg:col-span-4 rounded-xl bg-[#1c2026] border border-[#2b313b] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-[#eceef2]">동시입력 콤보 슬롯 (16개)</h3>
            <p className="text-[11px] text-[#7c8696]">두 키를 동시에 눌렀을 때 지정한 키를 출력합니다</p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => loadFromDongle()}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#232830] hover:bg-[#2d3440] border border-[#323946] text-xs text-[#eceef2] cursor-pointer"
          >
            {dongleHid ? <RefreshCw className="w-3.5 h-3.5" /> : <PlugZap className="w-3.5 h-3.5 text-[#d8a648]" />}
            {dongleHid ? "동기화" : "동글 연결"}
          </button>
        </div>

        <div className="space-y-1.5 max-h-[360px] overflow-y-auto pr-1">
          {combos.map((slot, idx) => {
            const k1 = findKeyByPos(slot.key1)?.label ?? `#${slot.key1}`;
            const k2 = findKeyByPos(slot.key2)?.label ?? `#${slot.key2}`;
            const isSelected = idx === activeSlot;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  onSelectSlot(idx);
                  onSetPickTarget(null);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-left cursor-pointer transition-colors ${
                  isSelected
                    ? "bg-[#3ba4f6]/12 border-[#3ba4f6] text-[#eceef2]"
                    : "bg-[#15181d] border-[#262c36] text-[#98a1ae] hover:border-[#384150]"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="font-mono-num text-[11px] text-[#66707f] w-5">
                    #{idx + 1}
                  </span>
                  <span className="text-xs font-medium truncate">
                    {slot.enabled ? `${k1} + ${k2} → ${usageLabel(slot.hidUsage)}` : "비어 있음 (비활성)"}
                  </span>
                </div>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded font-mono-num ${
                    slot.enabled
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-[#222730] text-[#66707f]"
                  }`}
                >
                  {slot.enabled ? `${slot.timeoutMs}ms` : "OFF"}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Slot Editor */}
      <div className="lg:col-span-8 rounded-xl bg-[#1c2026] border border-[#2b313b] p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#282e38]">
          <div className="flex items-center gap-3">
            <span className="font-mono-num text-xs px-2 py-1 rounded bg-[#14171c] border border-[#2b313b] text-[#7cc4fa]">
              SLOT #{activeSlot + 1}
            </span>
            <label className="flex items-center gap-2 text-xs font-medium text-[#eceef2] cursor-pointer">
              <input
                type="checkbox"
                checked={current.enabled}
                onChange={(e) => updateCurrent({ enabled: e.target.checked })}
                className="accent-[#d8a648] w-4 h-4 rounded cursor-pointer"
              />
              이 콤보 슬롯 활성화
            </label>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={saveSlotToDongle}
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#d8a648] hover:bg-[#e2b358] text-[#131518] font-semibold text-xs cursor-pointer transition-colors"
          >
            <Check className="w-4 h-4" />
            선택 슬롯 동글에 적용 및 저장
          </button>
        </div>

        {/* Key 1 + Key 2 + Timeout */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="p-3 rounded-lg bg-[#14171c] border border-[#262c36] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#98a1ae]">첫 번째 입력 키 (K1)</span>
              <span className="font-mono-num text-[11px] text-[#66707f]">#{current.key1}</span>
            </div>
            <div className="text-base font-semibold text-[#eceef2]">
              {findKeyByPos(current.key1)?.label ?? `#${current.key1}`}{" "}
              <span className="text-xs text-[#8b95a5]">
                {findKeyByPos(current.key1)?.subLabel ?? ""}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSetPickTarget(pickTarget === 1 ? null : 1)}
              className={`w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded text-xs cursor-pointer border ${
                pickTarget === 1
                  ? "bg-[#3ba4f6] text-[#131518] border-[#3ba4f6] font-semibold"
                  : "bg-[#222730] text-[#eceef2] border-[#323946] hover:border-[#3ba4f6]"
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              {pickTarget === 1 ? "위 키보드에서 클릭 대기중..." : "위 배치도에서 클릭 선택"}
            </button>
          </div>

          <div className="p-3 rounded-lg bg-[#14171c] border border-[#262c36] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#98a1ae]">두 번째 입력 키 (K2)</span>
              <span className="font-mono-num text-[11px] text-[#66707f]">#{current.key2}</span>
            </div>
            <div className="text-base font-semibold text-[#eceef2]">
              {findKeyByPos(current.key2)?.label ?? `#${current.key2}`}{" "}
              <span className="text-xs text-[#8b95a5]">
                {findKeyByPos(current.key2)?.subLabel ?? ""}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSetPickTarget(pickTarget === 2 ? null : 2)}
              className={`w-full flex items-center justify-center gap-1.5 py-1.5 px-2 rounded text-xs cursor-pointer border ${
                pickTarget === 2
                  ? "bg-[#3ba4f6] text-[#131518] border-[#3ba4f6] font-semibold"
                  : "bg-[#222730] text-[#eceef2] border-[#323946] hover:border-[#3ba4f6]"
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
              {pickTarget === 2 ? "위 키보드에서 클릭 대기중..." : "위 배치도에서 클릭 선택"}
            </button>
          </div>

          <div className="p-3 rounded-lg bg-[#14171c] border border-[#262c36] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#98a1ae]">동시입력 판정 시간</span>
              <span className="font-mono-num text-xs font-semibold text-[#f5c96b]">
                {current.timeoutMs} ms
              </span>
            </div>
            <input
              type="range"
              min={15}
              max={150}
              step={1}
              value={current.timeoutMs}
              onChange={(e) =>
                updateCurrent({ enabled: true, timeoutMs: Number(e.target.value) })
              }
              className="w-full accent-[#d8a648] cursor-pointer"
            />
            <div className="flex items-center justify-between text-[10px] text-[#7c8696]">
              <span>빠른 타건 (25ms)</span>
              <span>권장 35~42ms</span>
              <span>여유 (100ms)</span>
            </div>
          </div>
        </div>

        {/* Output Key Selector */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-[#98a1ae]">
              동시 입력 시 출력할 키:{" "}
              <strong className="text-[#f5c96b] font-semibold">
                {usageLabel(current.hidUsage)}
              </strong>
            </div>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="출력 키 검색 (ㅠ, 한/영, Bksp...)"
              className="px-3 py-1 rounded-lg bg-[#14171c] border border-[#2b313b] text-xs text-[#eceef2] placeholder:text-[#66707f] focus:border-[#d8a648] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 max-h-[190px] overflow-y-auto pr-1">
            {filteredKeys.map((opt) => {
              const u16 = opt.code & 0xffff;
              const selected = (current.hidUsage & 0xffff) === u16;
              return (
                <button
                  key={`${opt.code}-${opt.label}`}
                  type="button"
                  onClick={() => updateCurrent({ enabled: true, hidUsage: u16 })}
                  className={`py-2 px-2 rounded-lg text-xs font-medium truncate border cursor-pointer transition-colors ${
                    selected
                      ? "bg-[#d8a648]/20 border-[#d8a648] text-[#f5c96b]"
                      : "bg-[#15181d] border-[#262c36] text-[#eceef2] hover:border-[#3a4250]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
