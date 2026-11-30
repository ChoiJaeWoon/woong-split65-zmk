# Woong NocFree-Split65 ZMK Wireless Firmware

## 빌드 결과물 (`.uf2` 4종) & 플래싱 순서
GitHub Actions `Build ZMK Firmware` 완료 후 다운로드한 압축파일 안의 `.uf2` 파일을 각 보드 부트로더(`RST` 핀셋 더블클릭 → `NICENANO` 이동식 디스크 등장)에 드래그해서 넣으세요:

1. **무선 동글 (`SuperMini #3`)** → `1_nocfree_dongle_central.uf2`
   - **ZMK Studio 지원 (`https://zmk.studio`)**: 동글을 PC에 꽂고 크롬/엣지에서 접속하면 마우스로 실시간 키맵 변경 가능!
   - 동글 `SK6812 MINI-E` RGB (`P0.08`) 활성화
2. **좌측 기판 (`36키`)** → `2_nocfree_left_peripheral.uf2`
3. **우측 기판 (`46키` + `0.96"` 컬러 LCD + `3픽셀 RGB 바`)** → `3_nocfree_right_peripheral.uf2`
4. *(페어링 꼬였을 때만 초기화용)* → `4_settings_reset.uf2` (양쪽과 동글에 한 번 넣었다가 다시 1·2·3번 넣기)
