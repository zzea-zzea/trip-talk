# trip-talk

오사카 회화 앱의 공개용 사본 — 웹에서 보기: https://zzea-zzea.github.io/trip-talk/

이 저장소는 누구나 볼 수 있습니다. 숙소 출입 PIN, 진료 예약·처방 같은 개인 정보는
공개본에서 빼고 미니앱 원본(`mini-apps/osaka-phrasebook`)에만 둡니다.
(공개본에는 54문장 — 위생·일반 표현만)

- 고칠 때: 미니앱 원본을 고친 뒤 이 저장소로 복사
- 올리기 전: `grep -niE "pin|비밀번호|예약번호" data.js` 로 개인 정보가 섞이지 않았는지 확인
