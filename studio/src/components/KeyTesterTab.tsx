import { CheckCircle2, RotateCcw } from "lucide-react";
import { KEYS_82, findKeyByPos } from "../lib/layout82";

export interface KeyHistoryItem {
  id: number;
  code: string;
  key: string;
  positions: readonly number[];
  deltaMs: number | null;
}

interface KeyTesterTabProps {
  pressedPositions: ReadonlySet<number>;
  testedPositions: ReadonlySet<number>;
  history: readonly KeyHistoryItem[];
  onReset: () => void;
}

export function KeyTesterTab({
  pressedPositions,
  testedPositions,
  history,
  onReset,
}: KeyTesterTabProps) {
  const totalKeys = KEYS_82.length;
  const testedCount = testedPositions.size;
  const pct = Math.round((testedCount / totalKeys) * 100);
  const latest = history[0] ?? null;

  const remainingKeys = KEYS_82.filter((k) => !testedPositions.has(k.pos));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {/* Left: Progress & Controls */}
      <div className="rounded-xl bg-[#181b20] border border-[#282e38] p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[#eceef2]">스위치 입력 테스트</h2>
            <p className="text-xs text-[#7c8696] mt-0.5">
              키를 누르면 하늘색으로 눌리고 초록색으로 기록됩니다
            </p>
          </div>
          <button
            type="button"
            onClick={(e) => {
              onReset();
              e.currentTarget.blur();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#232830] hover:bg-[#2d3440] border border-[#363f4d] text-xs font-medium text-[#eceef2] cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            초기화
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <span className="font-mono-num text-2xl font-bold text-emerald-400">
              {testedCount}
              <span className="text-sm font-normal text-[#7c8696]"> / {totalKeys} 키</span>
            </span>
            <span className="font-mono-num text-xs text-[#98a1ae]">{pct}% 완료</span>
          </div>
          <div className="w-full h-2 rounded-full bg-[#12151a] border border-[#252b35] overflow-hidden">
            <div
              style={{ width: `${pct}%` }}
              className="h-full bg-emerald-500 transition-all duration-150"
            />
          </div>
        </div>

        <div className="rounded-lg bg-[#13161b] border border-[#252b35] p-3 text-xs text-[#98a1ae] space-y-1 leading-relaxed">
          <div>
            • <strong className="text-[#eceef2]">Fn (#77) 스위치 확인:</strong>{" "}
            <span className="font-mono-num text-[#f5c96b]">Fn + ↑</span> 또는{" "}
            <span className="font-mono-num text-[#f5c96b]">Fn + ↓</span> 입력 시 함께 초록색으로 체크됩니다.
          </div>
          <div>
            • <strong className="text-[#eceef2]">동시입력 콤보 확인:</strong>{" "}
            <span className="font-mono-num text-[#7cc4fa]">N + M</span> 동시 입력 시{" "}
            <span className="font-mono-num text-emerald-300">B (ㅠ) #63</span>에 불이 들어옵니다.
          </div>
        </div>
      </div>

      {/* Right 2 cols: Live Signal Readout & Untested Keys */}
      <div className="lg:col-span-2 rounded-xl bg-[#181b20] border border-[#282e38] p-4 flex flex-col justify-between gap-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#98a1ae]">실시간 입력 신호</span>
            <span className="font-mono-num text-xs px-2 py-0.5 rounded bg-[#232830] border border-[#323946] text-[#38bdf8]">
              현재 동시 눌림: {pressedPositions.size}키
            </span>
          </div>

          {latest ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#13161b] border border-[#252b35] px-3.5 py-2.5">
              <div className="flex items-center gap-3">
                <span className="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/40 font-mono-num text-sm font-semibold text-emerald-300">
                  {latest.positions
                    .map((p) => {
                      const k = findKeyByPos(p);
                      return k ? `${k.label}${k.subLabel ? ` (${k.subLabel})` : ""} #${p}` : `#${p}`;
                    })
                    .join(" · ") || latest.code}
                </span>
                <span className="font-mono-num text-xs text-[#98a1ae]">
                  code: <strong className="text-[#eceef2]">{latest.code}</strong>
                </span>
              </div>
              {latest.deltaMs !== null && latest.deltaMs < 30 && (
                <span className="font-mono-num text-[11px] px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300">
                  빠른 재입력 ({latest.deltaMs}ms · 채터링 주의)
                </span>
              )}
            </div>
          ) : (
            <div className="rounded-lg bg-[#13161b] border border-[#252b35] px-3.5 py-3 text-xs text-[#7c8696]">
              아무 키나 눌러 테스트를 시작하세요. (한/영 모드 상관없이 모든 키 위치를 인식합니다)
            </div>
          )}

          {/* Recent 14 key presses */}
          {history.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {history.slice(0, 14).map((h) => {
                const firstKey = h.positions[0] != null ? findKeyByPos(h.positions[0]) : undefined;
                const text = firstKey ? firstKey.label : h.code;
                return (
                  <span
                    key={h.id}
                    className="px-2 py-0.5 rounded bg-[#222730] border border-[#303744] font-mono-num text-[11px] text-[#eceef2]"
                  >
                    {text}
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {/* Remaining untested switches list for assembly check */}
        <div className="pt-3 border-t border-[#252b35]">
          {remainingKeys.length === 0 ? (
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400">
              <CheckCircle2 className="w-4 h-4" />
              82개 전체 스위치 입력이 모두 확인되었습니다.
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="text-[11px] text-[#7c8696]">
                미확인 스위치 ({remainingKeys.length}개 남음):
              </div>
              <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto pr-1">
                {remainingKeys.map((k) => (
                  <span
                    key={k.pos}
                    className="px-1.5 py-0.5 rounded bg-[#14171c] border border-[#262c36] font-mono-num text-[10px] text-[#8b95a5]"
                  >
                    {k.label} <span className="text-[#5c6574]">#{k.pos}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
