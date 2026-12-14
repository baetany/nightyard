// 게임 수치 모음

export const WEAPONS = {
  rifle: { name: '돌격소총', dmg: 22, rate: 10, mag: 32, reserve: 288, spread: 0.045, pellets: 1, reload: 1.6, range: 34, shake: 0.09, sound: 'rifle', pierce: 0 },
  smg: { name: '기관단총', dmg: 13, rate: 15, mag: 40, reserve: 360, spread: 0.07, pellets: 1, reload: 1.4, range: 26, shake: 0.06, sound: 'smg', pierce: 0 },
  shotgun: { name: '전투 샷건', dmg: 16, rate: 1.5, mag: 8, reserve: 72, spread: 0.19, pellets: 9, reload: 2.0, range: 17, shake: 0.42, sound: 'shotgun', pierce: 0 },
  dmr: { name: '지정사수소총', dmg: 78, rate: 2.6, mag: 10, reserve: 100, spread: 0.008, pellets: 1, reload: 1.9, range: 44, shake: 0.28, sound: 'dmr', pierce: 2 },
  pistol: { name: '권총', dmg: 30, rate: 4.5, mag: 14, reserve: Infinity, spread: 0.025, pellets: 1, reload: 1.1, range: 30, shake: 0.1, sound: 'pistol', pierce: 0 },
};

export const ROLES = {
  assault: {
    name: '돌격병', en: 'VANGUARD', color: 0xff9a3c, tint: [0.85, 0.72, 0.58], weapon: 'rifle', hp: 130, speed: 5.4,
    q: { name: '방패 돌진', cd: 9, desc: '앞으로 돌진해서 부딪힌 좀비를 날려버리고 기절시켜. 돌진 중엔 무적.' },
    e: { name: '오버드라이브', desc: '7초 동안 연사력 1.7배, 받는 피해 60% 감소, 탄창 무한.' },
    passive: '좀비를 가까이서 처치하면 체력 회복',
    blurb: '앞에서 버티고 길을 여는 탱커',
  },
  medic: {
    name: '의무병', en: 'MEDIC', color: 0x5dffa0, tint: [1.15, 1.15, 1.15], weapon: 'smg', hp: 100, speed: 5.6,
    q: { name: '치유 필드', cd: 14, desc: '조준한 곳에 7초 동안 회복 구역을 깔아. 안에 들어온 좀비는 느려져.' },
    e: { name: '제세동 펄스', desc: '주변 12m 안의 쓰러진 동료를 전부 즉시 부활시키고 체력을 가득 채워.' },
    passive: '부활 속도 2배, 더 멀리서도 살릴 수 있음. 근처 동료 체력 서서히 회복',
    blurb: '팀을 살리는 생명줄',
  },
  engineer: {
    name: '공병', en: 'ENGINEER', color: 0xffd24a, tint: [1.05, 0.9, 0.5], weapon: 'shotgun', hp: 110, speed: 5.4,
    q: { name: '자동 포탑', cd: 18, desc: '16초 동안 가까운 좀비를 알아서 쏘는 포탑을 설치해.' },
    e: { name: 'EMP 폭발', desc: '주변 10m 좀비를 3.5초 동안 감전시켜 멈추고 큰 피해를 줘.' },
    passive: '처치한 좀비가 탄약을 더 자주 떨어뜨림',
    blurb: '진지를 만들고 군중을 묶는 기술자',
  },
  marksman: {
    name: '저격수', en: 'MARKSMAN', color: 0x5cc8ff, tint: [0.42, 0.5, 0.46], weapon: 'dmr', hp: 90, speed: 5.5,
    q: { name: '표식 드론', cd: 12, desc: '조준한 곳 주변 좀비에게 8초 동안 표식. 표식 걸린 좀비는 모두에게 40% 더 아프게 맞아.' },
    e: { name: '레일건', desc: '잠깐 충전 후 일직선 위의 모든 적을 꿰뚫는 엄청난 한 방.' },
    passive: '15m 넘게 떨어진 적에게 피해 25% 증가, 탄이 2마리까지 관통',
    blurb: '멀리서 큰 놈부터 지우는 사냥꾼',
  },
};
export const ROLE_KEYS = ['assault', 'medic', 'engineer', 'marksman'];

// 빠진 역할을 메꿔주는 팀 보정
export const TEAM_PERKS = {
  medic: '의무병이 없어서 모두 부활 속도 +50%, 웨이브 끝 회복량 증가',
  engineer: '공병이 없어서 탄약 상자가 두 배로 자주 떨어짐',
  assault: '돌격병이 없어서 모두 받는 피해 10% 감소',
  marksman: '저격수가 없어서 모두 무기 피해 10% 증가',
};

export const ENEMY = {
  walker: { hp: 70, speed: 1.9, dmg: 12, reach: 1.25, wind: 0.5, cd: 1.3, r: 0.4, score: 1 },
  runner: { hp: 55, speed: 3.9, dmg: 9, reach: 1.2, wind: 0.38, cd: 1.0, r: 0.4, score: 1 },
  spitter: { hp: 80, speed: 2.4, dmg: 12, reach: 1.25, wind: 0.5, cd: 1.3, r: 0.4, score: 2, ranged: true },
  brute: { hp: 380, speed: 2.3, dmg: 28, reach: 1.8, wind: 0.75, cd: 1.7, r: 0.7, score: 5 },
  boss: { hp: 4200, speed: 2.6, dmg: 40, reach: 2.6, wind: 0.9, cd: 1.6, r: 1.15, score: 50, boss: true },
};
export const TYPE_IDX = ['walker', 'runner', 'spitter', 'brute', 'boss'];

// 인원수 보정
export const PARTY = {
  1: { count: 0.6, hp: 0.75, revive: 1 },
  2: { count: 1.0, hp: 1.0, revive: 1 },
  3: { count: 1.35, hp: 1.15, revive: 1 },
  4: { count: 1.7, hp: 1.3, revive: 1 },
};

// 스테이지: 웨이브 구성
export const STAGES = [
  {
    name: '컨테이너 야적장', sub: 'STAGE 1', zone: 'A',
    waves: [
      { walker: 8, runner: 2 },
      { walker: 8, runner: 5, spitter: 2 },
      { walker: 10, runner: 6, spitter: 3, brute: 1 },
    ],
  },
  {
    name: '부두', sub: 'STAGE 2', zone: 'B',
    waves: [
      { walker: 10, runner: 7, spitter: 3 },
      { walker: 10, runner: 9, spitter: 4, brute: 2 },
      { walker: 12, runner: 10, spitter: 5, brute: 3 },
    ],
  },
  {
    name: '주유소 거리', sub: 'STAGE 3', zone: 'C',
    waves: [
      { walker: 12, runner: 11, spitter: 5, brute: 2 },
      { walker: 12, runner: 12, spitter: 6, brute: 4 },
      { walker: 8, runner: 8, spitter: 4, brute: 2, boss: 1 },
    ],
  },
];
