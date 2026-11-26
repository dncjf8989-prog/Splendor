'use strict';

// ============ 전적 기록 (브라우저 localStorage에만 저장) ============
// 서버가 없는 정적 사이트이므로 전적은 각자의 브라우저에만 쌓인다.
// 상대 구분은 "상대 브라우저에 심어둔 기기 ID"를 기준으로 하고,
// 화면에 보여줄 이름으로는 상대가 입력한 닉네임을 함께 저장한다.

const PROFILE_KEY = 'splendorLiteProfile';
const STATS_KEY = 'splendorLiteStats';

const STATS = { lastRecordedGameId: null };
window.STATS = STATS;

function statsReadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function statsWriteJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    /* 사생활 보호 모드 등에서 저장이 막혀도 게임은 그대로 진행한다 */
  }
}

// ============ 내 프로필 (기기 ID + 닉네임) ============
function statsProfile() {
  const p = statsReadJson(PROFILE_KEY, null);
  if (p && p.id) return p;
  const fresh = { id: 'd-' + Math.random().toString(36).slice(2, 10), name: '' };
  statsWriteJson(PROFILE_KEY, fresh);
  return fresh;
}

function statsGetName() {
  return statsProfile().name || '';
}

function statsSetName(name) {
  const p = statsProfile();
  p.name = (name || '').trim().slice(0, 12);
  statsWriteJson(PROFILE_KEY, p);
  return p.name;
}

function statsMyDisplayName() {
  return statsGetName() || '플레이어 1';
}

// ============ 전적 데이터 ============
// v3: 전적을 새로 시작한다. 인원수(2/3/4인)별로 나눠 세고,
//     상대별 전적은 1:1(2인) 대전에서만 남긴다.
//   totals[mode][인원] = {w,l,d}   판 승패 (이긴 사람만 승, 나머지는 패)
//   opponents[키]      = {name,last,w,l,d}   2인 대전 전용
// v1/v2 기록은 집계 규칙이 달라 이어붙일 수 없으므로 버리고 새로 시작한다.
const STATS_VERSION = 3;

function statsBlank() {
  return { w: 0, l: 0, d: 0 };
}

function statsEmpty() {
  return {
    version: STATS_VERSION,
    lastRecordedGameId: null,
    totals: { single: {}, online: {} },
    opponents: {},
  };
}

const statsNum = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

function statsLoad() {
  const raw = statsReadJson(STATS_KEY, null);
  if (!raw || typeof raw !== 'object') return statsEmpty();
  if (raw.version === STATS_VERSION && raw.totals && raw.opponents) return raw;
  return statsEmpty(); // 옛 판본은 버린다
}

function statsSave(s) {
  statsWriteJson(STATS_KEY, s);
}

function statsBucket(map, key) {
  if (!map[key]) map[key] = statsBlank();
  return map[key];
}

// 인원 필터에 맞는 기록만 더한다. filter가 'all'이면 전부.
function statsSum(map, filter) {
  const out = statsBlank();
  Object.entries(map || {}).forEach(([n, rec]) => {
    if (filter !== 'all' && String(n) !== String(filter)) return;
    out.w += statsNum(rec.w);
    out.l += statsNum(rec.l);
    out.d += statsNum(rec.d);
  });
  return out;
}

// ============ 결과 판정 및 기록 ============
// endGame()과 같은 우열 기준: 점수 -> 개발 카드가 적은 쪽.
function statsBeats(a, b) {
  return a.points !== b.points ? a.points > b.points : a.cards.length < b.cards.length;
}

// 판 승패. 이긴 사람만 승이고 나머지는 전부 패다.
// (맨 위에서 점수와 카드 수까지 똑같이 겹치면 그 인원은 무승부)
// 그 자리에 앉은 사람의 판 결과. 나뿐 아니라 상대 자리도 같은 기준으로 본다.
function statsResultOf(seat) {
  if (seat == null || !G || !G.players[seat]) return null;
  if (G.players[seat].left) return 'l'; // 도중에 나간 사람은 점수와 무관하게 패
  const me = G.players[seat];
  // 나간 사람은 겨루는 대상이 아니다. 안 그러면 나간 사람 점수가 높을 때
  // 끝까지 둔 사람이 진 것으로 잡힌다.
  const others = G.players.filter((p, i) => i !== seat && !p.left);
  if (others.some((p) => statsBeats(p, me))) return 'l';
  if (others.some((p) => p.points === me.points && p.cards.length === me.cards.length)) return 'd';
  return 'w';
}

function statsMyResult() {
  return statsResultOf(window.NET && NET.mode === 'online' ? NET.seat : HUMAN_SEAT);
}

// 1:1 상대. 3인 이상에서는 상대별 전적을 남기지 않으므로 빈 배열이다.
function statsOpponents() {
  const count = G && (G.playerCount || G.players.length);
  if (count !== 2) return [];
  if (!window.NET || NET.mode !== 'online') return []; // AI는 상대별 전적에 넣지 않는다
  const list = (NET.opponents || [])
    .filter((o) => o && o.id)
    .map((o) => ({ key: o.id, name: o.name || '상대' }));
  return list.length ? list : [{ key: 'unknown', name: '알 수 없는 상대' }];
}

// 게임이 끝날 때 한 번만 기록한다. G.gameId는 온라인에서도 양쪽이 공유하므로
// 같은 판을 두 번 세지 않는다.
function maybeRecordResult() {
  if (!G || !G.gameOver || !G.gameId) return;
  if (!window.NET) return;
  // AI 대전(싱글)은 따로 센다. 이 브라우저에만 쌓고 랭킹과 서버에는 올리지 않는다.
  if (NET.mode === 'single') {
    statsRecordSingle();
    return;
  }
  if (NET.mode !== 'online') return;

  const s = statsLoad();
  if (STATS.lastRecordedGameId === G.gameId || s.lastRecordedGameId === G.gameId) {
    STATS.lastRecordedGameId = G.gameId;
    return;
  }

  const result = statsMyResult();
  if (!result) return;

  const count = G.playerCount || G.players.length;

  statsBucket(s.totals.online, count)[result] += 1;

  // 2인 대전에서는 판 승패가 곧 그 상대와의 승패다.
  statsOpponents().forEach((opp) => {
    if (!s.opponents[opp.key]) s.opponents[opp.key] = { name: opp.name, last: 0, w: 0, l: 0, d: 0 };
    const rec = s.opponents[opp.key];
    rec[result] += 1;
    rec.name = opp.name; // 상대가 닉네임을 바꿨으면 최신 이름으로
    rec.last = Date.now();
  });
  s.lastRecordedGameId = G.gameId;

  STATS.lastRecordedGameId = G.gameId;
  statsSave(s);
  // 판 자체를 보관소에 남긴다. 전적은 이 기록들을 세어서 계산한다.
  // db.js가 차단돼도 게임은 그대로 진행돼야 한다
  if (window.NET && NET.mode === 'online' && typeof dbGameRecord === 'function') {
    boardSaveGame(dbGameRecord());
  }
  renderStatsPanel();
}

// ============ AI 대전(싱글) 전적 ============
// 합계는 totals.single[인원]에, 판 하나하나는 최근 목록에 남긴다. 온라인과 달리 서버에는 올리지 않으므로
// 이 브라우저에만 쌓이고 랭킹에도 들어가지 않는다 (AI 를 이긴 것까지 섞으면 순위가 뜻이 없다).
// 끝까지 둔 판만 센다: 두던 판을 접고 새 게임을 눌러도 패로 치지 않는다.
const AI_GAMES_KEY = 'splendorLiteAiGames';
const AI_GAMES_MAX = 50; // 판 목록에 남겨 두는 판 수 (합계는 따로라 이보다 많아도 된다)

function statsValidAiGame(g) {
  return (
    !!g &&
    typeof g === 'object' &&
    typeof g.id === 'string' &&
    [2, 3, 4].includes(g.n) &&
    (g.r === 'w' || g.r === 'l' || g.r === 'd') &&
    Number.isFinite(g.at)
  );
}

// 저장된 목록은 믿지 않는다. 모양이 안 맞으면 버린다.
function statsAiGames() {
  const list = statsReadJson(AI_GAMES_KEY, []);
  return Array.isArray(list) ? list.filter(statsValidAiGame) : [];
}

function statsRecordSingle() {
  const s = statsLoad();
  if (STATS.lastRecordedGameId === G.gameId || s.lastRecordedGameId === G.gameId) {
    STATS.lastRecordedGameId = G.gameId;
    return;
  }
  const result = statsMyResult();
  if (!result) return;

  const count = G.playerCount || G.players.length;
  if (!s.totals.single) s.totals.single = {};
  statsBucket(s.totals.single, count)[result] += 1;
  s.lastRecordedGameId = G.gameId;
  STATS.lastRecordedGameId = G.gameId;
  statsSave(s);

  // 판 하나하나. 점수는 내 점수와 상대(AI) 중 가장 높은 점수.
  const me = G.players[HUMAN_SEAT];
  const others = G.players.filter((p, i) => i !== HUMAN_SEAT);
  const list = statsAiGames().filter((x) => x.id !== G.gameId);
  list.unshift({
    id: G.gameId,
    at: Date.now(),
    n: count,
    r: result,
    s: me ? me.points || 0 : 0,
    o: others.reduce((m, p) => Math.max(m, p.points || 0), 0),
    f: (G.startIndex || 0) === HUMAN_SEAT ? 1 : 0, // 내가 선공이었나
    opp: others.map((p) => String(p.name || 'AI').slice(0, 12)),
  });
  list.length = Math.min(list.length, AI_GAMES_MAX);
  statsWriteJson(AI_GAMES_KEY, list);
  renderStatsPanel();
}

// 최근 판 표(statsRecentTableHtml)가 쓰는 모양으로 바꾼다. 인원 탭(filter)을 따르고 최신순.
function statsAiRecentRows(filter, limit) {
  const max = Number.isInteger(limit) && limit > 0 ? limit : 10;
  return statsAiGames()
    .filter((g) => !filter || filter === 'all' || String(g.n) === String(filter))
    .sort((a, b) => b.at - a.at)
    .slice(0, max)
    .map((g) => ({
      at: g.at,
      n: g.n,
      r: g.r,
      ab: 0,
      first: g.f === 1 ? true : g.f === 0 ? false : null,
      myScore: Number.isFinite(g.s) && g.s >= 0 ? g.s : null,
      oppScore: Number.isFinite(g.o) && g.o >= 0 ? g.o : null,
      opp: Array.isArray(g.opp) && g.opp.length ? g.opp.map((x) => String(x).slice(0, 12)) : ['AI'],
    }));
}

// 대전이 중도에 끝난 경우의 기록. 나간 사람은 패('l'), 남은 사람은 승('w').
// 이미 끝난 판은 정상 집계(maybeRecordResult)를 따르므로 건드리지 않는다.
// force: 남은 사람끼리 이어가는 판이 아니라 판 자체가 통째로 없어지는 경우
// (방장이 대전 중에 재대결을 누른 경우). 서버 기록을 미루지 않는다.
function statsRecordAbandoned(result, leaverId, force) {
  if (!G || !G.gameId || G.gameOver) return false;
  if (!window.NET || NET.mode !== 'online') return false;
  // 관전자는 둔 것이 없으므로 이겼다 졌다 할 것도 없다.
  if (typeof netIsSpectator === 'function' && netIsSpectator()) return false;

  const s = statsLoad();
  if (STATS.lastRecordedGameId === G.gameId || s.lastRecordedGameId === G.gameId) return false;

  const count = G.playerCount || G.players.length;
  statsBucket(s.totals.online, count)[result] += 1;

  // 2인이면 그 상대에게도 남는다. (3인 이상은 상대별 전적을 쓰지 않는다)
  // NET.opponents가 정리되기 전에 불러야 하므로, 연결을 끊기 전에 기록한다.
  statsOpponents().forEach((opp) => {
    if (!s.opponents[opp.key]) s.opponents[opp.key] = { name: opp.name, last: 0, w: 0, l: 0, d: 0 };
    const rec = s.opponents[opp.key];
    rec[result] += 1;
    rec.name = opp.name;
    rec.last = Date.now();
  });
  s.lastRecordedGameId = G.gameId;

  STATS.lastRecordedGameId = G.gameId;
  statsSave(s);
  // 중도에 끝난 판도 남긴다. 나간 사람이 누구인지는 부른 쪽이 알려준다.
  // 단, 남은 사람끼리 계속하는 판이면 여기서 쓰지 않는다. 판 기록은 한 번 쓰면
  // 고칠 수 없으므로, 먼저 써버리면 끝까지 둔 진짜 결과가 묻힌다.
  const continues =
    !force && typeof gameContinuesWithoutMe === 'function' && gameContinuesWithoutMe();
  if (!continues && typeof dbGameRecordAbandoned === 'function') {
    boardSaveGame(dbGameRecordAbandoned(leaverId));
  }
  renderStatsPanel();
  return true;
}

// 내가 대전 도중에 나갔다 -> 패
function statsRecordForfeit(force) {
  return statsRecordAbandoned('l', statsProfile().id, force);
}

// 상대가 대전 도중에 나갔다 -> 부전승
function statsRecordWalkover(leaverId, force) {
  return statsRecordAbandoned('w', leaverId, force);
}

// ============ 렌더링 ============
let statsFilter = 'all'; // 'all' | '2' | '3' | '4'

function statsSummary(rec) {
  const total = rec.w + rec.l + rec.d;
  const rate = total ? (rec.w / total) * 100 : 0;
  // 랭킹과 똑같은 문구로 적는다. 한쪽은 66%, 한쪽은 65.9%로 나오면
  // 같은 값인데도 달라 보인다.
  const rateText = typeof boardRateText === 'function' ? boardRateText(rate) : String(Math.round(rate));
  return { total, rate: Math.round(rate), rateText };
}

function statsAddInto(target, src) {
  target.w += src.w;
  target.l += src.l;
  target.d += src.d;
  return target;
}

// 랭킹 표. 같은 방에서 주고받아 모아둔 기록으로 만든다.
function statsRankingHtml(filter) {
  const sort = BOARD.sort;
  const myId = statsProfile().id;
  const rows = boardRanking(boardAll(), filter, sort);

  const sortTabs = [['rate', '승률'], ['wins', '최다승'], ['games', '판수']]
    .map(([k, label]) => `<button class="stats-sort${sort === k ? ' active' : ''}" data-board-sort="${k}">${label}</button>`)
    .join('');

  const group = statsGroupRowHtml();

  if (!rows.length) {
    const msg =
      BOARD.status === 'loading'
        ? '불러오는 중입니다...'
        : BOARD.status === 'error'
          ? '랭킹을 불러오지 못했습니다. 새로고침을 눌러 보세요.'
          : BOARD.players.length
            ? '이 인원수로 치른 온라인 대전 기록이 아직 없습니다.'
            : '아직 기록된 판이 없습니다. 온라인 대전을 한 판 하면 순위표에 올라갑니다.';
    return `${group}<div class="stats-sorts">${sortTabs}</div><div class="stats-empty-box">${msg}</div>`;
  }

  const body = rows
    .map((r) => {
      const me = r.id === myId;
      const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : r.rank;
      return `<tr class="${me ? 'rank-me' : ''}">
        <td class="rank-no">${medal}</td>
        <td class="stats-name">${escapeHtml(r.name)}${me ? '<span class="rank-you">나</span>' : ''}${r.few ? `<span class="rank-few">${BOARD_MIN_GAMES}전 미만</span>` : ''}${me ? '' : `<span class="rank-ago">${boardAgo(r.at)}</span>`}</td>
        <td>${r.total}전</td>
        <td class="stats-w">${r.w}승</td>
        <td class="stats-l">${r.l}패</td>
        <td class="stats-rate">${boardRateText(r.rate)}%</td>
      </tr>`;
    })
    .join('');

  const note =
    sort === 'rate'
      ? `승률 순위는 ${BOARD_MIN_GAMES}전 이상만 위쪽에 놓습니다. 적은 판수로 100%가 1등이 되지 않도록 한 것입니다.`
      : '';

  return `${group}<div class="stats-sorts">${sortTabs}</div>
    <table class="stats-table rank-table"><tbody>${body}</tbody></table>
    ${note ? `<div class="stats-note rank-note">${note}</div>` : ''}`;
}

// 내 최근 10경기. 랭킹과 같은 서버 판 기록에서 뽑는다 (인원 탭을 따른다).
// 서버에 닿지 못했을 때는 보여줄 판이 없다: 이 브라우저에는 합계만 쌓이고 판 하나하나는 남지 않는다.
const STATS_RECENT_N = 10;
function statsRecentHtml(f) {
  if (BOARD.status !== 'ok' || !Array.isArray(BOARD.rawGames)) {
    const msg =
      BOARD.status === 'loading'
        ? '불러오는 중입니다...'
        : BOARD.status === 'error'
          ? '서버에 닿지 못해 최근 경기를 불러오지 못했습니다. 위의 새로고침을 눌러 보세요.'
          : '이 창을 열면 불러옵니다.';
    return `<div class="stats-empty-box stats-recent-empty">${msg}</div>`;
  }
  const rows = boardRecent(BOARD.rawGames, statsProfile().id, f, STATS_RECENT_N);
  return statsRecentTableHtml(rows, `${f === 'all' ? '' : `${f}인 `}온라인 대전 기록이 아직 없습니다.`);
}

// 최근 판 요약, 승패 칸, 표. 온라인(서버 판 기록)과 AI 대전(이 브라우저)이 같이 쓴다.
// rows: [{ at, n, r, ab, first, myScore, oppScore, opp: [이름...] }] 최신순
function statsRecentTableHtml(rows, emptyMsg) {
  if (!rows.length) return `<div class="stats-empty-box stats-recent-empty">${escapeHtml(emptyMsg)}</div>`;

  const cnt = { w: 0, l: 0, d: 0 };
  rows.forEach((r) => (cnt[r.r] += 1));
  const rate = boardRateText((cnt.w / rows.length) * 100);
  const streak = boardStreak(rows);
  const streakText = streak.n >= 2 ? ` · 지금 <b class="${streak.r === 'w' ? 'stats-w' : 'stats-l'}">${streak.n}연${streak.r === 'w' ? '승' : '패'}</b>` : '';
  const word = { w: '승', l: '패', d: '무' };

  // 오래된 판이 왼쪽, 가장 최근 판이 오른쪽 (표는 위가 최근)
  const strip = rows.slice().reverse().map((r) => `<span class="rec-dot ${r.r}" title="${word[r.r]}">${word[r.r]}</span>`).join('');

  const body = rows
    .map((r) => {
      const score = `${r.myScore == null ? '-' : r.myScore} : ${r.oppScore == null ? '-' : r.oppScore}`;
      const note = r.ab ? '중도 종료' : r.first == null ? '' : r.first ? '선공' : '후공';
      const resCls = r.r === 'w' ? 'stats-w' : r.r === 'l' ? 'stats-l' : '';
      return `<tr>
        <td class="rec-when">${boardAgo(r.at)}</td>
        <td>${r.n}인</td>
        <td class="stats-name">${escapeHtml(r.opp.join(', '))}</td>
        <td class="rec-res ${resCls}">${word[r.r]}</td>
        <td class="rec-score">${score}</td>
        <td class="rec-note">${note}</td>
      </tr>`;
    })
    .join('');

  return `<div class="stats-sub rec-summary">최근 ${rows.length}경기 <b class="stats-w">${cnt.w}승</b> <b class="stats-l">${cnt.l}패</b>${cnt.d ? ` ${cnt.d}무` : ''} · 승률 ${rate}%${streakText}</div>
    <div class="rec-strip">${strip}</div>
    <div class="stats-note rec-order">오른쪽 칸이 가장 최근입니다. 점수는 내 점수 : 상대 중 가장 높은 점수입니다.</div>
    <table class="stats-table rec-table"><tbody>${body}</tbody></table>`;
}

// 불러오기 줄 (전체 랭킹)
function statsGroupRowHtml() {
  let state = '';
  if (BOARD.status === 'loading') {
    state = '<span class="group-state">불러오는 중...</span>';
  } else if (BOARD.status === 'error') {
    state = `<span class="group-state group-bad">${escapeHtml(BOARD.msg || '불러오지 못했습니다')}</span>`;
  } else if (BOARD.status === 'ok') {
    state = `<span class="group-state">${BOARD.players.length}명 · ${boardAgo(BOARD.at)} 기준</span>`;
  }

  return `<div class="group-row">
      <button data-stats-act="refreshBoard">새로고침</button>
      ${state}
    </div>
    <div class="stats-note group-hint">
      온라인 대전이 끝나면 내 전적이 자동으로 올라가고, 이 창을 열면 다른 사람들의 전적을 불러옵니다.
    </div>`;
}

// 전적 창이 보여 줄 대전 종류. 사람이 탭을 누르기 전에는 지금 하고 있는 게임을 따른다
// (AI 대전 중이면 AI 대전, 그 밖에는 온라인 대전).
let statsMode = null; // null | 'online' | 'ai'
function statsModeNow() {
  if (statsMode) return statsMode;
  return window.APP && APP.started && window.NET && NET.mode === 'single' ? 'ai' : 'online';
}

// 닉네임 줄, 대전 종류 탭, 인원 탭. 두 종류가 같이 쓴다.
function statsHeadHtml(mode, f) {
  const modes = [['online', '온라인 대전'], ['ai', 'AI 대전']]
    .map(([key, label]) => `<button class="stats-tab${mode === key ? ' active' : ''}" data-stats-mode="${key}">${label}</button>`)
    .join('');
  const tabs = [['all', '전체'], ['2', '2인'], ['3', '3인'], ['4', '4인']]
    .map(([key, label]) => `<button class="stats-tab${f === key ? ' active' : ''}" data-stats-filter="${key}">${label}</button>`)
    .join('');
  return `
    <div class="stats-name-row">
      <label for="nickInput">내 닉네임</label>
      <input id="nickInput" maxlength="12" placeholder="플레이어 1" value="${escapeHtml(statsGetName())}">
      <button data-stats-act="saveName">저장</button>
    </div>

    <div class="stats-tabs stats-modes">${modes}</div>
    <div class="stats-tabs">${tabs}</div>`;
}

// 인원별 한 줄 요약 (전체 탭에서만)
function statsChipsHtml(totals, f) {
  if (f !== 'all') return '';
  const chips = ['2', '3', '4']
    .map((n) => {
      const rec = statsSum(totals, n);
      const sum = statsSummary(rec);
      if (!sum.total) return '';
      return `<span class="stats-chip">${n}인 <strong>${sum.total}전</strong> ${rec.w}승 ${rec.l}패 ${sum.rateText}%</span>`;
    })
    .filter(Boolean)
    .join('');
  return chips ? `<div class="stats-chips">${chips}</div>` : '';
}

function statsBigHtml(all, allSum) {
  return `<div class="stats-big">
        <span class="stats-big-num">${allSum.total}</span><span class="stats-big-label">전</span>
        <span class="stats-big-num stats-w">${all.w}</span><span class="stats-big-label">승</span>
        <span class="stats-big-num stats-l">${all.l}</span><span class="stats-big-label">패</span>
        <span class="stats-big-num">${all.d}</span><span class="stats-big-label">무</span>
      </div>`;
}

// AI 대전 탭: 합계, 인원별, 최근 10경기. 랭킹과 상대별 전적은 사람끼리 둔 판의 것이라 없다.
function statsAiPanelHtml(s, f) {
  const totals = s.totals.single || {};
  const all = statsSum(totals, f);
  const allSum = statsSummary(all);
  return `${statsHeadHtml('ai', f)}

    <div class="stats-overall">
      ${statsBigHtml(all, allSum)}
      <div class="stats-sub">승률 ${allSum.rateText}% · AI 대전(연습)만 셉니다</div>
      <div class="stats-sub stats-src">이 브라우저에만 저장되고 랭킹에는 들어가지 않습니다</div>
      ${statsChipsHtml(totals, f)}
    </div>

    <div class="stats-section-label">최근 ${STATS_RECENT_N}경기<span class="stats-hint">내가 둔 AI 대전${f === 'all' ? '' : `, ${f}인만`}</span></div>
    ${statsRecentTableHtml(statsAiRecentRows(f, STATS_RECENT_N), `${f === 'all' ? '' : `${f}인 `}AI 대전 기록이 아직 없습니다. 연습 판을 끝까지 두면 쌓입니다.`)}

    <div class="stats-footer">
      <span class="stats-note">AI 대전 전적은 판을 <b>끝까지 둔 경우에만</b> 쌓입니다. 두던 판을 접고 새 게임을 눌러도 패로 세지 않습니다.
      브라우저 데이터를 지우거나 다른 기기·브라우저에서 열면 따로 쌓입니다.
      온라인 대전의 전적과 랭킹에는 섞이지 않습니다.</span>
    </div>`;
}

function renderStatsPanel() {
  const el = document.getElementById('statsBody');
  if (!el) return;
  const s = statsLoad();
  const f = statsFilter;
  if (statsModeNow() === 'ai') {
    el.innerHTML = statsAiPanelHtml(s, f);
    return;
  }

  // 숫자의 출처를 한 곳으로 모은다. 랭킹과 같은 판 기록(서버)을 쓰고,
  // 서버에 닿지 못했을 때만 이 브라우저에 쌓인 값을 임시로 보여준다.
  // 두 곳을 섞어 보여주던 때는 위아래 숫자가 달라 보였다.
  const fromBoard = typeof boardMyTotals === 'function' ? boardMyTotals() : null;
  // 싱글은 더 이상 세지 않는다. 예전에 쌓인 값은 지우지 않고 보여주지만 않는다.
  const totals = fromBoard || s.totals.online;
  const all = statsSum(totals, f);
  const allSum = statsSummary(all);
  const srcNote = fromBoard
    ? '랭킹과 같은 판 기록을 셉니다'
    : window.BOARD && BOARD.status === 'loading'
      ? '불러오는 중입니다. 아래는 이 브라우저에 쌓인 값입니다'
      : '랭킹 서버에 닿지 못해 이 브라우저에 쌓인 값을 보여줍니다';

  // 서버 기록이 이 브라우저에 쌓인 것보다 적으면, 올라가지 못한 판이 있다는
  // 뜻이다. 조용히 사라지면 모르므로 한 줄 띄워준다.
  const localAll = statsSum(s.totals.online, f);
  const missing = fromBoard ? statsSummary(localAll).total - allSum.total : 0;
  const missNote =
    missing > 0
      ? `<div class="stats-warn stats-miss">이 브라우저에는 ${missing}판이 더 있습니다. 서버에 못 올라간 판일 수 있습니다. <a href="check.html" target="_blank" rel="noopener">맞춰보기</a></div>`
      : '';

  // 상대별 전적은 2인 기록뿐이므로 3인/4인 탭에서는 표 대신 안내를 둔다.
  let oppSection;
  if (f === '3' || f === '4') {
    oppSection = `<div class="stats-warn">${f}인 대전은 상대별 전적을 남기지 않습니다. 이긴 사람만 승, 나머지는 패로 집계합니다.</div>`;
  } else {
    const fromBoardOpp = typeof boardMyOpponents === 'function' ? boardMyOpponents() : null;
    const rawOpp = fromBoardOpp
      ? fromBoardOpp.map((o) => ({ key: o.key, name: o.name, w: o.w, l: o.l, d: o.d }))
      : Object.entries(s.opponents)
          .filter(([key]) => key !== 'AI') // 예전에 쌓인 AI 기록은 더 이상 보여주지 않는다
          .map(([key, rec]) => ({ key, name: rec.name, w: statsNum(rec.w), l: statsNum(rec.l), d: statsNum(rec.d) }));
    const opponents = rawOpp
      .filter((o) => o.w + o.l + o.d > 0)
      .sort((a, b) => b.w + b.l + b.d - (a.w + a.l + a.d));

    const oppRows = opponents.length
      ? opponents
          .map((o) => {
            const sum = statsSummary(o);
            return `<tr>
              <td class="stats-name">${escapeHtml(o.name)}</td>
              <td>${sum.total}전</td>
              <td class="stats-w">${o.w}승</td>
              <td class="stats-l">${o.l}패</td>
              <td>${o.d}무</td>
              <td class="stats-rate">${sum.rateText}%</td>
            </tr>`;
          })
          .join('')
      : `<tr><td colspan="6" class="stats-empty">아직 1:1 기록이 없습니다.</td></tr>`;
    oppSection = `<table class="stats-table opp-table"><tbody>${oppRows}</tbody></table>`;
  }

  el.innerHTML = `${statsHeadHtml('online', f)}

    <div class="stats-overall">
      ${statsBigHtml(all, allSum)}
      <div class="stats-sub">승률 ${allSum.rateText}% · 온라인 대전만 셉니다 (AI 대전은 위의 "AI 대전" 탭)</div>
      <div class="stats-sub stats-src${fromBoard ? '' : ' stats-src-local'}">${escapeHtml(srcNote)}</div>
      ${missNote}
      ${statsChipsHtml(totals, f)}
    </div>

    <div class="stats-section-label">최근 ${STATS_RECENT_N}경기<span class="stats-hint">내가 둔 온라인 대전${f === 'all' ? '' : `, ${f}인만`}</span></div>
    ${statsRecentHtml(f)}

    <div class="stats-section-label">랭킹<span class="stats-hint">온라인 대전 기록만 셉니다</span></div>
    ${statsRankingHtml(f)}

    <div class="stats-section-label">상대별 전적<span class="stats-hint">온라인 1:1(2인) 대전만 기록합니다</span></div>
    ${oppSection}

    <div class="stats-footer">
      <span class="stats-note">이 창의 숫자는 <b>모두 같은 판 기록</b>에서 나옵니다. 판이 끝나면 참가자 전원이 같은 판을 올리므로,
      내가 결과를 못 보고 넘어간 판도 상대가 올려 빠지지 않습니다. 그래서 위쪽 내 전적과 아래쪽 랭킹의 내 줄은 항상 같습니다.
      기기나 브라우저를 바꿔도 같은 숫자가 보입니다.
      랭킹 서버에 닿지 못할 때만 이 브라우저에 쌓인 값을 임시로 보여주며, 그때는 요약 밑에 그렇다고 적습니다.
      한 번도 접속한 적 없는 사람은 올라온 기록이 없어 나오지 않습니다.</span>
    </div>`;
}

function toggleStatsPanel(force) {
  const overlay = document.getElementById('statsOverlay');
  if (!overlay) return;
  const show = force != null ? force : overlay.classList.contains('hidden');
  if (show) {
    statsMode = null; // 열 때마다 지금 하고 있는 게임을 따른다 (탭을 누르면 그때부터는 누른 대로)
    renderStatsPanel();
    // 창을 열 때 그룹 기록을 한 번 불러온다. 매번 부르면 느리므로
    // 마지막으로 불러온 지 1분이 지났을 때만.
    if (Date.now() - (BOARD.at || 0) > 60000) boardRefresh();
  }
  overlay.classList.toggle('hidden', !show);
}

document.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('statsBtn');
  if (btn) btn.addEventListener('click', () => toggleStatsPanel());

  const overlay = document.getElementById('statsOverlay');
  if (overlay) {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) toggleStatsPanel(false);
    });
  }

  const body = document.getElementById('statsBody');
  if (body) {
    body.addEventListener('click', (e) => {
      const sortEl = e.target.closest('[data-board-sort]');
      if (sortEl) {
        BOARD.sort = sortEl.dataset.boardSort;
        renderStatsPanel();
        return;
      }
      const modeEl = e.target.closest('[data-stats-mode]');
      if (modeEl) {
        statsMode = modeEl.dataset.statsMode === 'ai' ? 'ai' : 'online';
        renderStatsPanel();
        return;
      }
      const tabEl = e.target.closest('[data-stats-filter]');
      if (tabEl) {
        statsFilter = tabEl.dataset.statsFilter;
        renderStatsPanel();
        return;
      }
      const btnEl = e.target.closest('[data-stats-act]');
      if (!btnEl) return;
      const act = btnEl.dataset.statsAct;
      if (act === 'refreshBoard') {
        boardRefresh();
        return;
      }
      if (act === 'saveName') {
        const input = document.getElementById('nickInput');
        statsSetName(input ? input.value : '');
        // 싱글 플레이는 진행 중인 판에도 바로 반영한다.
        // (온라인은 이름이 양쪽에 동기화되어야 하므로 다음 판부터 적용된다)
        if (G && (!window.NET || NET.mode !== 'online')) {
          G.players[0].name = statsMyDisplayName();
        }
        // 순위표의 이름은 판 기록에 적힌 이름이라 다음 판부터 저절로 바뀐다 (따로 올릴 것이 없다)
        renderStatsPanel();
        render();
      }
    });
  }

  const closeBtn = document.getElementById('statsCloseBtn');
  if (closeBtn) closeBtn.addEventListener('click', () => toggleStatsPanel(false));
});
