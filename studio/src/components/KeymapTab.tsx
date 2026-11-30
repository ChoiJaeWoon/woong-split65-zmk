import { useMemo, useState } from "react";
import { Cable, Check, RotateCcw, Save, Search } from "lucide-react";
import { findKeyByPos } from "../lib/layout82";
import {
  KEY_CATALOG,
  formatBindingLabel,
  type KeyOption,
  type ZmkStudioSession,
} from "../lib/zmkStudioClient";
import type { Keymap } from "@zmkfirmware/zmk-studio-ts-client/keymap";

interface KeymapTabProps {
  session: ZmkStudioSession | null;
  keymap: Keymap | null;
  activeLayerIdx: number;
  onSelectLayer: (idx: number) => void;
  selectedPos: number;
  onConnectSerial: () => Promise<void>;
  onKeymapUpdated: (next: Keymap) => void;
  onNotify: (msg: string, tone?: "ok" | "err") => void;
}

const CATEGORIES: Array<"전체" | KeyOption["category"]> = [
  "전체",
  "한글·특수",
  "문자",
  "숫자·기호",
  "기능·이동",
  "미디어·시스템",
];

export function KeymapTab({
  session,
  keymap,
  activeLayerIdx,
  onSelectLayer,
  selectedPos,
  onConnectSerial,
  onKeymapUpdated,
  onNotify,
}: KeymapTabProps) {
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("전체");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);

  const selectedGeo = findKeyByPos(selectedPos);
  const currentLayer = keymap?.layers[activeLayerIdx];
  const currentBinding = currentLayer?.bindings[selectedPos];

  const currentBindingText = useMemo(() => {
    if (!session || !currentBinding) {
      return selectedGeo?.label ?? "—";
    }
    return formatBindingLabel(
      currentBinding,
      session.behaviors,
      session.kpBehaviorId,
      session.moBehaviorId,
      session.transBehaviorId
    );
  }, [session, currentBinding, selectedGeo]);

  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase();
    return KEY_CATALOG.filter((item) => {
      if (category !== "전체" && item.category !== category) return false;
      if (!q) return true;
      return item.label.toLowerCase().includes(q);
    });
  }, [category, query]);

  const applyBinding = async (behaviorId: number, param1: number, param2 = 0) => {
    if (!session || !currentLayer) {
      onNotify("먼저 상단 [동글 시리얼 연결] 버튼을 눌러 동글을 연결해 주세요.", "err");
      return;
    }
    try {
      setBusy(true);
      await session.setBinding(currentLayer.id, selectedPos, {
        behaviorId,
        param1,
        param2,
      });
      const updated = await session.refreshKeymap();
      onKeymapUpdated(updated);
      setDirty(true);
      onNotify(`#${selectedPos} (${selectedGeo?.label}) 키 매핑이 변경되었습니다. [동글에 영구 저장]을 누르면 전원이 꺼져도 유지됩니다.`);
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : "키 매핑 적용 중 오류가 발생했습니다.", "err");
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    if (!session) return;
    try {
      setBusy(true);
      await session.saveChanges();
      setDirty(false);
      onNotify("동글 플래시 메모리에 키맵이 영구 저장되었습니다.");
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : "영구 저장에 실패했습니다.", "err");
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    if (!session) return;
    try {
      setBusy(true);
      const updated = await session.refreshKeymap();
      onKeymapUpdated(updated);
      onNotify("동글에서 최신 키맵을 다시 불러왔습니다.");
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : "새로고침에 실패했습니다.", "err");
    } finally {
      setBusy(false);
    }
  };

  const layersToRender = keymap?.layers ?? [
    { id: 0, name: "기본 (Base)", bindings: [] },
    { id: 1, name: "기능 (Fn)", bindings: [] },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left column: Connection + Layer + Selected Key Inspector */}
      <div className="lg:col-span-4 flex flex-col gap-4">
        <div className="rounded-xl bg-[#1c2026] border border-[#2b313b] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[#eceef2]">레이어 및 저장 관리</h3>
            <span
              className={`text-[11px] px-2 py-0.5 rounded font-medium ${
                session
                  ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                  : "bg-[#262c36] text-[#98a1ae]"
              }`}
            >
              {session ? `${session.deviceName} 연결됨` : "미연결"}
            </span>
          </div>

          {!session ? (
            <div className="space-y-2.5">
              <p className="text-xs text-[#98a1ae] leading-relaxed">
                무선 동글이 PC에 꽂혀 있으면 지금 바로 시리얼로 연결해 82키 전체 레이어를 실시간으로 편집할 수 있습니다.
              </p>
              <button
                type="button"
                onClick={onConnectSerial}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#d8a648] hover:bg-[#e2b358] text-[#131518] font-semibold text-xs cursor-pointer transition-colors"
              >
                <Cable className="w-4 h-4" />
                동글 시리얼 연결 (WebSerial)
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleSave}
                className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg font-semibold text-xs cursor-pointer transition-colors ${
                  dirty
                    ? "bg-[#d8a648] hover:bg-[#e2b358] text-[#131518]"
                    : "bg-[#262c36] hover:bg-[#2f3642] text-[#eceef2] border border-[#363f4d]"
                }`}
              >
                {dirty ? <Save className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                {dirty ? "동글에 영구 저장 (미저장 변경 있음)" : "동글 저장 완료"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleRefresh}
                title="키맵 다시 읽기"
                className="p-2 rounded-lg bg-[#262c36] hover:bg-[#2f3642] text-[#98a1ae] hover:text-[#eceef2] border border-[#363f4d] cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="pt-2 border-t border-[#282e38] space-y-2">
            <span className="text-xs text-[#98a1ae]">편집할 레이어 선택</span>
            <div className="grid grid-cols-2 gap-2">
              {layersToRender.map((ly, idx) => {
                const active = activeLayerIdx === idx;
                const label =
                  ly.name?.trim() || (idx === 0 ? "기본 (Base)" : idx === 1 ? "Fn 레이어" : `Layer ${idx}`);
                return (
                  <button
                    key={ly.id ?? idx}
                    type="button"
                    onClick={() => onSelectLayer(idx)}
                    className={`py-2 px-3 rounded-lg text-xs font-medium text-left border cursor-pointer transition-colors ${
                      active
                        ? "bg-[#d8a648]/15 border-[#d8a648] text-[#f5c96b]"
                        : "bg-[#16191e] border-[#282e38] text-[#98a1ae] hover:border-[#3a4250]"
                    }`}
                  >
                    <span className="font-mono-num text-[10px] opacity-75 block">L{idx}</span>
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Selected Key Card */}
        <div className="rounded-xl bg-[#1c2026] border border-[#2b313b] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#98a1ae]">선택된 물리 스위치</span>
            <span className="font-mono-num text-xs px-2 py-0.5 rounded bg-[#14171c] border border-[#2b313b] text-[#d8a648]">
              POS #{selectedPos}
            </span>
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg bg-[#14171c] border border-[#262c36]">
            <div>
              <div className="text-[11px] text-[#7c8696]">기본 각인 위치</div>
              <div className="text-sm font-semibold text-[#eceef2]">
                {selectedGeo?.label} {selectedGeo?.subLabel ? `(${selectedGeo.subLabel})` : ""}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-[#7c8696]">현재 할당된 동작</div>
              <div className="text-sm font-semibold text-[#f5c96b]">{currentBindingText}</div>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-[11px] text-[#98a1ae]">레이어 특수 동작 빠른 할당</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => session && applyBinding(session.transBehaviorId, 0, 0)}
                className="py-2 px-2.5 rounded-lg bg-[#232830] hover:bg-[#2c333d] border border-[#323946] text-xs text-[#eceef2] cursor-pointer"
              >
                ▽ 하위 레이어 투과
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => session && applyBinding(session.moBehaviorId, 1, 0)}
                className="py-2 px-2.5 rounded-lg bg-[#232830] hover:bg-[#2c333d] border border-[#323946] text-xs text-[#eceef2] cursor-pointer"
              >
                Fn 누르는 동안 전환
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Right column: Keycode Catalog */}
      <div className="lg:col-span-8 rounded-xl bg-[#1c2026] border border-[#2b313b] p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors ${
                  category === cat
                    ? "bg-[#d8a648] text-[#131518]"
                    : "bg-[#15181d] text-[#98a1ae] hover:text-[#eceef2] border border-[#282e38]"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="relative min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-[#66707f] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="키 검색 (한/영, PrtSc, 볼륨...)"
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#14171c] border border-[#2b313b] focus:border-[#d8a648] focus:outline-none text-xs text-[#eceef2] placeholder:text-[#66707f]"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-2 max-h-[340px] overflow-y-auto pr-1">
          {filteredCatalog.map((opt) => (
            <button
              key={`${opt.category}-${opt.code}-${opt.label}`}
              type="button"
              disabled={busy}
              onClick={() => session ? applyBinding(session.kpBehaviorId, opt.code, 0) : onNotify("먼저 [동글 시리얼 연결]을 눌러 연결해 주세요.", "err")}
              className="py-2.5 px-2 rounded-lg bg-[#161a20] hover:bg-[#242a34] border border-[#29303b] hover:border-[#d8a648]/70 text-xs font-medium text-[#eceef2] text-center truncate cursor-pointer transition-colors"
              title={`${opt.label} (0x${opt.code.toString(16)})`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
