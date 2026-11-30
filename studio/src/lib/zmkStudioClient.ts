import {
  call_rpc,
  create_rpc_connection,
  type RpcConnection,
} from "@zmkfirmware/zmk-studio-ts-client";
import { connect as connectSerial } from "@zmkfirmware/zmk-studio-ts-client/transport/serial";
import {
  SetLayerBindingResponse,
  type BehaviorBinding,
  type Keymap,
} from "@zmkfirmware/zmk-studio-ts-client/keymap";

export interface BehaviorSummary {
  id: number;
  displayName: string;
}

export interface ZmkStudioSession {
  deviceName: string;
  conn: RpcConnection;
  behaviors: Map<number, string>;
  kpBehaviorId: number;
  moBehaviorId: number;
  transBehaviorId: number;
  keymap: Keymap;
  setBinding(layerId: number, keyPosition: number, binding: BehaviorBinding): Promise<void>;
  saveChanges(): Promise<void>;
  refreshKeymap(): Promise<Keymap>;
}

/* Curated HID keycode catalog (Page 0x07 Keyboard + Consumer Media) for 1-click remapping */
export interface KeyOption {
  label: string;
  category: "한글·특수" | "문자" | "숫자·기호" | "기능·이동" | "미디어·시스템";
  code: number; // ZMK 32-bit encoded usage: (page << 16) | id (0x000700xx for standard keys)
}

const k = (id: number) => (0x07 << 16) | id;
const c = (id: number) => (0x0c << 16) | id;

export const KEY_CATALOG: KeyOption[] = [
  // 한글·특수
  { label: "한/영 (RAlt)", category: "한글·특수", code: k(0xe6) },
  { label: "한자 (RCtrl)", category: "한글·특수", code: k(0xe4) },
  { label: "한/영 (LANG1)", category: "한글·특수", code: k(0x90) },
  { label: "한자 (LANG2)", category: "한글·특수", code: k(0x91) },
  { label: "ㅠ / B", category: "한글·특수", code: k(0x05) },
  { label: "Space", category: "한글·특수", code: k(0x2c) },
  { label: "Enter", category: "한글·특수", code: k(0x28) },
  { label: "Bksp", category: "한글·특수", code: k(0x2a) },
  { label: "Tab", category: "한글·특수", code: k(0x2b) },
  { label: "Esc", category: "한글·특수", code: k(0x29) },
  { label: "CapsLock", category: "한글·특수", code: k(0x39) },
  { label: "LShift", category: "한글·특수", code: k(0xe1) },
  { label: "RShift", category: "한글·특수", code: k(0xe5) },
  { label: "LCtrl", category: "한글·특수", code: k(0xe0) },
  { label: "Win (LGUI)", category: "한글·특수", code: k(0xe3) },
  { label: "LAlt", category: "한글·특수", code: k(0xe2) },

  // 문자 A..Z
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((ch, idx) => ({
    label: ch,
    category: "문자" as const,
    code: k(0x04 + idx),
  })),

  // 숫자·기호
  { label: "1 !", category: "숫자·기호", code: k(0x1e) },
  { label: "2 @", category: "숫자·기호", code: k(0x1f) },
  { label: "3 #", category: "숫자·기호", code: k(0x20) },
  { label: "4 $", category: "숫자·기호", code: k(0x21) },
  { label: "5 %", category: "숫자·기호", code: k(0x22) },
  { label: "6 ^", category: "숫자·기호", code: k(0x23) },
  { label: "7 &", category: "숫자·기호", code: k(0x24) },
  { label: "8 *", category: "숫자·기호", code: k(0x25) },
  { label: "9 (", category: "숫자·기호", code: k(0x26) },
  { label: "0 )", category: "숫자·기호", code: k(0x27) },
  { label: "- _", category: "숫자·기호", code: k(0x2d) },
  { label: "= +", category: "숫자·기호", code: k(0x2e) },
  { label: "[ {", category: "숫자·기호", code: k(0x2f) },
  { label: "] }", category: "숫자·기호", code: k(0x30) },
  { label: "\\ |", category: "숫자·기호", code: k(0x31) },
  { label: "; :", category: "숫자·기호", code: k(0x33) },
  { label: "' \"", category: "숫자·기호", code: k(0x34) },
  { label: "` ~", category: "숫자·기호", code: k(0x35) },
  { label: ", <", category: "숫자·기호", code: k(0x36) },
  { label: ". >", category: "숫자·기호", code: k(0x37) },
  { label: "/ ?", category: "숫자·기호", code: k(0x38) },

  // 기능·이동
  { label: "↑", category: "기능·이동", code: k(0x52) },
  { label: "↓", category: "기능·이동", code: k(0x51) },
  { label: "←", category: "기능·이동", code: k(0x50) },
  { label: "→", category: "기능·이동", code: k(0x4f) },
  { label: "Home", category: "기능·이동", code: k(0x4a) },
  { label: "End", category: "기능·이동", code: k(0x4d) },
  { label: "PgUp", category: "기능·이동", code: k(0x4b) },
  { label: "PgDn", category: "기능·이동", code: k(0x4e) },
  { label: "Ins", category: "기능·이동", code: k(0x49) },
  { label: "Del", category: "기능·이동", code: k(0x4c) },
  { label: "PrtSc (캡처)", category: "기능·이동", code: k(0x46) },
  ...Array.from({ length: 12 }, (_, i) => ({
    label: `F${i + 1}`,
    category: "기능·이동" as const,
    code: k(0x3a + i),
  })),

  // 미디어·시스템
  { label: "볼륨 +", category: "미디어·시스템", code: c(0xe9) },
  { label: "볼륨 -", category: "미디어·시스템", code: c(0xea) },
  { label: "음소거", category: "미디어·시스템", code: c(0xe2) },
  { label: "재생/일시정지", category: "미디어·시스템", code: c(0xcd) },
  { label: "다음 곡", category: "미디어·시스템", code: c(0xb5) },
  { label: "이전 곡", category: "미디어·시스템", code: c(0xb6) },
  { label: "화면 밝기 +", category: "미디어·시스템", code: c(0x6f) },
  { label: "화면 밝기 -", category: "미디어·시스템", code: c(0x70) },
];

const CODE_LABEL_MAP = new Map<number, string>();
for (const opt of KEY_CATALOG) {
  CODE_LABEL_MAP.set(opt.code, opt.label);
  if ((opt.code >>> 16) === 0x07) {
    CODE_LABEL_MAP.set(opt.code & 0xffff, opt.label);
  }
}

export function formatBindingLabel(
  b: BehaviorBinding | undefined,
  behaviors: Map<number, string>,
  kpId: number,
  moId: number,
  transId: number
): string {
  if (!b) return "—";
  if (b.behaviorId === transId) return "▽ 투과";
  if (b.behaviorId === moId) return `Fn(${b.param1})`;
  if (b.behaviorId === kpId) {
    return CODE_LABEL_MAP.get(b.param1) || `0x${b.param1.toString(16).toUpperCase()}`;
  }
  const nm = behaviors.get(b.behaviorId) || `#${b.behaviorId}`;
  return nm.replace(/^Key Press$/i, "KP").slice(0, 8);
}

export async function connectZmkStudioDongle(): Promise<ZmkStudioSession> {
  const transport = await connectSerial();
  const conn = create_rpc_connection(transport);
  /* Drain notification tee branch so unread notifications never accumulate in memory */
  void conn.notification_readable
    .pipeTo(new WritableStream({ write() {} }))
    .catch(() => {});

  const infoResp = await call_rpc(conn, { core: { getDeviceInfo: true } });
  const deviceName = infoResp.core?.getDeviceInfo?.name || "Woong Split65";

  const listResp = await call_rpc(conn, { behaviors: { listAllBehaviors: true } });
  const ids = listResp.behaviors?.listAllBehaviors?.behaviors || [];
  const behaviors = new Map<number, string>();
  let kpBehaviorId = 1;
  let moBehaviorId = 2;
  let transBehaviorId = 0;

  for (const id of ids) {
    const det = await call_rpc(conn, {
      behaviors: { getBehaviorDetails: { behaviorId: id } },
    });
    const name = det.behaviors?.getBehaviorDetails?.displayName || `Behavior ${id}`;
    behaviors.set(id, name);
    const low = name.toLowerCase();
    if (low.includes("key press") || low === "kp") kpBehaviorId = id;
    else if (low.includes("momentary layer") || low === "mo") moBehaviorId = id;
    else if (low.includes("transparent") || low === "trans") transBehaviorId = id;
  }

  const kmResp = await call_rpc(conn, { keymap: { getKeymap: true } });
  const keymap = kmResp.keymap?.getKeymap;
  if (!keymap) {
    throw new Error("동글에서 키맵 정보를 불러오지 못했습니다.");
  }

  return {
    deviceName,
    conn,
    behaviors,
    kpBehaviorId,
    moBehaviorId,
    transBehaviorId,
    keymap,
    async setBinding(layerId, keyPosition, binding) {
      const r = await call_rpc(conn, {
        keymap: {
          setLayerBinding: {
            layerId,
            keyPosition,
            binding,
          },
        },
      });
      if (
        r.keymap?.setLayerBinding !== undefined &&
        r.keymap.setLayerBinding !== SetLayerBindingResponse.SET_LAYER_BINDING_RESP_OK
      ) {
        throw new Error(`해당 키 동작을 할당할 수 없습니다 (응답 코드 ${r.keymap.setLayerBinding}).`);
      }
    },
    async saveChanges() {
      const r = await call_rpc(conn, { keymap: { saveChanges: true } });
      if (!r.keymap?.saveChanges?.ok) {
        throw new Error("키맵 영구 저장에 실패했습니다.");
      }
    },
    async refreshKeymap() {
      const r = await call_rpc(conn, { keymap: { getKeymap: true } });
      if (!r.keymap?.getKeymap) {
        throw new Error("키맵 새로고침에 실패했습니다.");
      }
      return r.keymap.getKeymap;
    },
  };
}
