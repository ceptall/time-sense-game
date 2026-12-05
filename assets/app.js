/* =========================================================
   시간 감각 테스트 — game logic
   ========================================================= */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const LS_KEY = 'tsg_v1';
  const MIN_T = 3;
  const MAX_T = 10;
  const VISIBLE_MS = 1500;
  const STREAK_WINDOW = 30 * 60 * 1000; // 30분 안에 이어서 하면 연속 도전
  // 도전장·결과 공유 링크는 항상 워드프레스 공개 페이지로 만든다.
  // (게임이 ceptall.co.kr/time-sense/ 안 iframe으로 떠 있으면 location은 github.io라서 고정값 사용)
  const PUBLIC_URL = 'https://ceptall.co.kr/time-sense/';

  /* ---------- storage ---------- */
  let store = {};
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY));
    if (raw && typeof raw === 'object') store = raw;
  } catch (e) { store = {}; }

  store.plays = Number(store.plays) || 0;
  store.streak = Number(store.streak) || 0;
  store.diff = store.diff === 'hard' ? 'hard' : 'normal';
  store.nickname = typeof store.nickname === 'string' ? store.nickname : '';
  store.bestErr = typeof store.bestErr === 'number' ? store.bestErr : null;
  store.bestTarget = typeof store.bestTarget === 'number' ? store.bestTarget : null;

  function save() {
    try { localStorage.setItem(LS_KEY, JSON.stringify(store)); } catch (e) { /* ignore */ }
  }

  /* ---------- helpers ---------- */
  const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const fmt = (n) => round2(n).toFixed(2);
  const rand = (arr) => arr[Math.floor(Math.random() * arr.length)];

  function randomTarget() {
    const t = Math.round((MIN_T + Math.random() * (MAX_T - MIN_T)) * 100) / 100;
    return Math.min(MAX_T, Math.max(MIN_T, t));
  }

  /* ---------- grades ---------- */
  const GRADES = [
    {
      max: 0.05, key: 'S+', name: '신의 손',
      lines: [
        '당신의 몸속에 원자시계가 있네요.',
        '이건 감이 아니라 계측기입니다.',
        '0.05초? 눈 감고도 되겠어요.',
        '손끝에서 초침 소리가 들려요.'
      ]
    },
    {
      max: 0.12, key: 'S', name: '타고난 초침',
      lines: [
        '프로 타이머의 손끝이 느껴져요.',
        '상위 1%의 시간 감각이에요.',
        '이 정도면 S+는 시간문제예요.',
        '박수 대신 초침이 울립니다.'
      ]
    },
    {
      max: 0.25, key: 'A', name: '정확한 편',
      lines: [
        '꽤 정확해요. 한 번만 더!',
        '좋아요. 0.1초 벽만 넘으면 S예요.',
        '이 정도면 일상생활엔 지장 없어요.',
        '시계가 살짝 고개를 끄덕였어요.'
      ]
    },
    {
      max: 0.50, key: 'B', name: '평균 이상',
      lines: [
        '평균은 합니다. 근데 우리는 S+를 노리죠.',
        '나쁘지 않아요. 한 번 더 가볼까요?',
        '0.3초의 아쉬움, 다음엔 없을 거예요.',
        '몸은 기억하고 있어요. 조금만 더!'
      ]
    },
    {
      max: 1.00, key: 'C', name: '조금 더 집중',
      lines: [
        '시계가 "나 여기 있어요" 하고 손 흔들었어요.',
        '다음엔 숨을 세 번 쉬고 멈춰봐요.',
        '오차보다 우정이 커요. 괜찮아요.',
        '아직 워밍업이죠? 한 번 더!'
      ]
    },
    {
      max: Infinity, key: 'D', name: '시계 실종',
      lines: [
        '...시계는 어디로 갔을까요?',
        '혹시 그 사이 커피 마시러 가셨나요?',
        '재도전은 언제나 환영이에요.',
        '이건 시간 감각이 아니라 시간 여행이에요.'
      ]
    }
  ];

  function gradeOf(err) {
    return GRADES.find((g) => err <= g.max) || GRADES[GRADES.length - 1];
  }

  /* ---------- challenge URL ---------- */
  function parseChallenge() {
    let p;
    try { p = new URLSearchParams(location.search); } catch (e) { return null; }
    const rawT = p.get('target');
    if (rawT === null || rawT.trim() === '') return null;
    const t = parseFloat(rawT);
    if (!isFinite(t) || t < MIN_T || t > MAX_T) return null;
    const target = round2(t);

    const rawC = p.get('c_time');
    const c = rawC === null ? NaN : parseFloat(rawC);
    const time = isFinite(c) ? round2(c) : null;

    const rawName = (p.get('c_name') || '').replace(/[<>]/g, '').trim().slice(0, 12);
    const name = rawName || '도전자';
    const diff = p.get('c_diff') === 'hard' ? 'hard' : 'normal';

    return {
      target,
      time,
      name,
      diff,
      err: time === null ? null : round2(Math.abs(time - target))
    };
  }

  function buildChallengeUrl(r) {
    const url = new URL(PUBLIC_URL);
    url.searchParams.set('target', fmt(r.target));
    url.searchParams.set('c_time', fmt(r.actual));
    url.searchParams.set('c_name', nickname());
    if (r.diff === 'hard') url.searchParams.set('c_diff', 'hard');
    return url.toString();
  }

  function clearChallenge() {
    state.challenge = null;
    try { history.replaceState({}, '', location.pathname); } catch (e) { /* ignore */ }
    document.title = '시간 감각 테스트 | 숫자가 사라지면 딱 멈춰봐';
  }

  /* ---------- state ---------- */
  const state = {
    screen: 'intro',
    phase: 'idle',
    diff: 'normal',
    challenge: null,
    target: null,
    startAt: 0,
    raf: 0,
    timers: [],
    result: null,
    blind: false
  };

  /* ---------- screens ---------- */
  const SCREENS = ['intro', 'ready', 'play', 'result'];

  function showScreen(name) {
    SCREENS.forEach((k) => {
      const el = document.getElementById('screen-' + k);
      if (el) el.classList.toggle('hidden', k !== name);
    });
    state.screen = name;
    window.scrollTo(0, 0);
  }

  /* ---------- intro ---------- */
  function renderIntro() {
    const c = state.challenge;
    const banner = $('#duel-banner');

    if (c) {
      banner.classList.remove('hidden');
      $('#duel-name').textContent = c.name;
      $('#duel-target').textContent = fmt(c.target) + '초';
      if (c.time !== null) {
        $('#duel-time').textContent = fmt(c.time) + '초';
        $('#duel-err-wrap').innerHTML = '(오차 <b>' + fmt(c.err) + '초</b>)';
      } else {
        $('#duel-time').textContent = '미공개';
        $('#duel-err-wrap').innerHTML = '';
      }
      $('#intro-target').innerHTML = fmt(c.target) + '<span>초</span>';
      $('#intro-target-sub').textContent = '도전장 목표로 고정돼요';
      $('#start-btn').textContent = '도전장 수락 →';
      $('#practice-btn').classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
      $('#intro-target').innerHTML = '?<span>초</span>';
      $('#intro-target-sub').textContent = '매 라운드 3.00 ~ 10.00초 사이 랜덤';
      $('#start-btn').textContent = '도전 시작 →';
      $('#practice-btn').classList.add('hidden');
    }

    state.diff = c ? c.diff : store.diff;
    document.querySelectorAll('.diff-card').forEach((el) => {
      el.classList.toggle('selected', el.dataset.diff === state.diff);
    });

    $('#stat-best').innerHTML = store.bestErr === null
      ? '—'
      : fmt(store.bestErr) + '<small>초</small>';
    $('#stat-streak').innerHTML = store.streak + '<small>회</small>';

    document.title = c
      ? '🔥 ' + c.name + '님의 도전장 | 시간 감각 테스트'
      : '시간 감각 테스트 | 숫자가 사라지면 딱 멈춰봐';
  }

  /* ---------- round flow ---------- */
  function cancelTimers() {
    state.timers.forEach(clearTimeout);
    state.timers = [];
  }

  function startRound() {
    cancelTimers();
    cancelAnimationFrame(state.raf);
    state.phase = 'prep';
    state.result = null;
    state.target = state.challenge ? state.challenge.target : randomTarget();
    state.diff = state.challenge ? state.challenge.diff : state.diff;

    $('#ready-kicker').textContent = state.challenge ? '도전장 목표' : '이번 목표';
    $('#ready-target').innerHTML = fmt(state.target) + '<span>초</span>';
    $('#ready-hint').textContent = state.diff === 'hard'
      ? '처음부터 숫자가 가려져요. 감으로!'
      : '1.5초까지 숫자가 보여요';
    const cd = $('#countdown');
    cd.textContent = '3';
    cd.classList.remove('go');

    showScreen('ready');
    countdownSeq();
  }

  function countdownSeq() {
    const order = ['3', '2', '1', '시작!'];
    order.forEach((txt, i) => {
      state.timers.push(setTimeout(() => {
        if (state.phase !== 'prep') return;
        const cd = $('#countdown');
        cd.textContent = txt;
        cd.classList.toggle('go', txt === '시작!');
        cd.style.animation = 'none';
        void cd.offsetWidth;
        cd.style.animation = '';
        if (txt === '시작!') {
          state.timers.push(setTimeout(beginPlay, 420));
        }
      }, i * 600));
    });
  }

  function beginPlay() {
    if (state.phase !== 'prep') return;
    state.phase = 'play';
    state.blind = state.diff === 'hard';
    showScreen('play');

    $('#play-target').textContent = fmt(state.target) + '초';
    $('#play-diff').textContent = state.diff === 'hard' ? '하드' : '일반';

    const bar = $('#reveal-bar');
    bar.classList.toggle('hard', state.diff === 'hard');
    bar.classList.remove('run');
    void bar.offsetWidth;
    bar.classList.add('run');

    const clock = $('#clock');
    clock.classList.remove('blind');
    clock.textContent = '0.00';
    $('#blind-note').classList.add('hidden');
    $('#play-hint').textContent = state.diff === 'hard'
      ? '처음부터 가려져 있어요. 감으로 멈추세요!'
      : '숫자가 사라지면 감으로 멈추세요!';

    if (state.blind) enterBlind(true);

    state.startAt = performance.now();
    loop();
  }

  function enterBlind(initial) {
    state.blind = true;
    const clock = $('#clock');
    clock.classList.add('blind');
    clock.textContent = '?.??';
    const note = $('#blind-note');
    note.textContent = initial ? '지금부터는 감으로!' : '숫자가 사라졌어요. 감으로!';
    note.classList.remove('hidden');
    mapNoteAnim(note);
  }

  function mapNoteAnim(el) {
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  }

  function loop() {
    if (state.phase !== 'play') return;
    const el = performance.now() - state.startAt;
    if (!state.blind && el >= VISIBLE_MS) enterBlind(false);
    if (!state.blind) $('#clock').textContent = (el / 1000).toFixed(2);
    state.raf = requestAnimationFrame(loop);
  }

  function stopRound() {
    if (state.phase !== 'play') return;
    const elapsed = performance.now() - state.startAt;
    state.phase = 'result';
    cancelAnimationFrame(state.raf);
    finish(elapsed / 1000);
  }

  function computeVerdict(err) {
    const c = state.challenge;
    if (!c || c.time === null || c.time === undefined) return null;
    const oppErr = round2(Math.abs(c.time - c.target));
    const delta = round2(err - oppErr);
    let res;
    if (Math.abs(delta) < 0.005) res = 'draw';
    else res = delta < 0 ? 'win' : 'lose';
    return { res, oppErr, delta: round2(Math.abs(delta)), name: c.name };
  }

  function finish(sec) {
    const actual = round2(sec);
    const target = state.target;
    const signed = round2(actual - target);
    const err = round2(Math.abs(actual - target));
    const g = gradeOf(err);

    const prevBest = store.bestErr;
    const isBest = prevBest === null || err < prevBest;
    if (isBest) {
      store.bestErr = err;
      store.bestTarget = target;
    }

    const now = Date.now();
    if (store.lastPlay && now - store.lastPlay > STREAK_WINDOW) store.streak = 0;
    store.streak += 1;
    store.plays += 1;
    store.lastPlay = now;
    save();

    const verdict = computeVerdict(err);
    state.result = { target, actual, err, signed, grade: g, isBest, first: prevBest === null, verdict, diff: state.diff };

    renderResult(state.result);
    showScreen('result');
  }

  /* ---------- result render ---------- */
  function renderResult(r) {
    const shell = $('#result-shell');
    const card = $('#result-card');
    const verdictEl = $('#verdict');
    const bigEmoji = $('#big-emoji');
    const v = r.verdict;

    shell.classList.remove('is-win', 'is-lose', 'is-draw');
    card.classList.remove('shake', 'bad');
    bigEmoji.className = 'big-emoji hidden';
    bigEmoji.textContent = '';
    verdictEl.classList.add('hidden');

    /* duel verdict */
    let win = false;
    let lose = false;

    if (v) {
      verdictEl.classList.remove('hidden');
      if (v.res === 'win') {
        shell.classList.add('is-win');
        win = true;
        $('#verdict-badge').textContent = '🏆';
        $('#verdict-title').textContent = '승리!';
        $('#verdict-sub').textContent = rand([
          '완벽한 시간 지배자! 상대를 ' + fmt(v.delta) + '초 차로 압도했습니다!',
          '손끝이 계측기! ' + fmt(v.delta) + '초 차로 이겼어요!',
          '이건 거의 반칙이에요. ' + fmt(v.delta) + '초 차 승리!'
        ]);
      } else if (v.res === 'lose') {
        shell.classList.add('is-lose');
        lose = true;
        const emoji = rand(['🫠', '🤪', '🤡', '😵‍💫', '🙃']);
        $('#verdict-badge').textContent = emoji;
        $('#verdict-title').textContent = '패배!';
        $('#verdict-sub').textContent = rand([
          '앗... 시계가 고장 난 건 아니죠? ' + fmt(v.delta) + '초 차로 아쉽게 패배!',
          '그 사이 커피 한 잔 드셨나요? ' + fmt(v.delta) + '초 차 패배!',
          '시계가 잠깐 도망갔나 봐요. ' + fmt(v.delta) + '초 차 패배!',
          '0.1초의 무게를 오늘 배웠습니다. ' + fmt(v.delta) + '초 차 패배!'
        ]);
      } else {
        shell.classList.add('is-draw');
        $('#verdict-badge').textContent = '🤝';
        $('#verdict-title').textContent = '무승부!';
        $('#verdict-sub').textContent = '소름 돋는 동점! 두 사람 다 신의 손이네요. 재대결 각!';
      }
    }

    /* grade + card */
    $('#grade').textContent = r.grade.key;
    $('#grade-name').textContent = r.grade.name;
    $('#grade-badge').dataset.grade = r.grade.key;

    let line = rand(r.grade.lines);
    if (r.isBest && r.grade.key === 'S+') line = '신기록! ' + line;
    $('#oneliner').textContent = line;

    $('#r-target').textContent = fmt(r.target) + '초';
    $('#r-actual').textContent = fmt(r.actual) + '초';
    $('#r-error').textContent = fmt(r.err) + '초';

    if (r.err === 0) {
      $('#err-detail').textContent = '정확히 일치! 소름 돋는 타이밍이에요.';
    } else if (r.signed < 0) {
      $('#err-detail').textContent = '목표보다 ' + fmt(r.err) + '초 빨랐어요';
    } else {
      $('#err-detail').textContent = '목표보다 ' + fmt(r.err) + '초 느렸어요';
    }

    /* duel compare */
    const cmp = $('#duel-compare');
    if (v) {
      cmp.classList.remove('hidden');
      $('#cmp-me').textContent = fmt(r.err) + '초';
      $('#cmp-name').textContent = v.name;
      $('#cmp-opp').textContent = fmt(v.oppErr) + '초';
    } else {
      cmp.classList.add('hidden');
    }

    /* big emoji for single play */
    if (!v) {
      if (r.grade.key === 'S+') {
        bigEmoji.textContent = '⚡';
        bigEmoji.className = 'big-emoji pop';
      } else if (sideBad(r.err)) {
        bigEmoji.textContent = rand(['🫠', '🤪', '🤡', '🙃']);
        bigEmoji.className = 'big-emoji wobble';
        lose = true;
      } else if (r.grade.key === 'S') {
        bigEmoji.textContent = '🎯';
        bigEmoji.className = 'big-emoji pop';
      }
    } else if (v.res === 'draw') {
      /* keep verdict emoji only */
    }

    if (lose) {
      card.classList.add('shake', 'bad');
      setTimeout(() => card.classList.remove('shake'), 700);
    }

    /* stats */
    $('#r-stat-best').innerHTML = store.bestErr === null ? '—' : fmt(store.bestErr) + '<small>초</small>';
    $('#r-best-label').textContent = (r.isBest && !r.first) ? '최고 기록 (🎉 신기록!)' : '최고 기록(오차)';
    $('#r-stat-streak').innerHTML = store.streak + '<small>회</small>';

    /* buttons */
    $('#challenge-btn').textContent = v ? '🔥 내 기록으로 반격 도전장 보내기' : '🔥 친구에게 도전장 보내기';
    $('#again-btn').textContent = v ? '새 랜덤 목표 시작 →' : '새 목표로 다시 도전 →';

    /* nickname */
    const nick = $('#nickname');
    nick.value = store.nickname || '';
    $('#link-wrap').classList.add('hidden');
    $('#link-input').value = '';

    /* celebration */
    const celebrate = (v && v.res === 'win') || r.grade.key === 'S+' || (r.isBest && r.err <= 0.12);
    if (celebrate) burstConfetti();
  }

  function sideBad(err) {
    return err >= 1.0;
  }

  /* ---------- nickname ---------- */
  function nickname() {
    const raw = ($('#nickname').value || '').replace(/[<>]/g, '').trim().slice(0, 12);
    return raw || '도전자';
  }

  /* ---------- share / copy ---------- */
  let toastTimer = 0;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) { /* fall through */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  function resultText(r) {
    const base = '목표 ' + fmt(r.target) + '초에 ' + fmt(r.actual) + '초로 멈춤! 오차 ' + fmt(r.err) + '초(' + r.grade.name + ')';
    if (r.verdict) {
      const v = r.verdict;
      const tag = v.res === 'win'
        ? '🏆 ' + fmt(v.delta) + '초 차 승리'
        : v.res === 'lose'
          ? '🫠 ' + fmt(v.delta) + '초 차 패배'
          : '🤝 무승부';
      return '⚔️ 도전장 대결 — ' + tag + '! ' + base;
    }
    return base;
  }

  async function shareResult() {
    const r = state.result;
    if (!r) return;
    const url = PUBLIC_URL;
    const text = resultText(r);
    if (navigator.share) {
      try {
        await navigator.share({ title: '시간 감각 테스트', text, url });
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    const ok = await copyText(text + '\n' + url);
    toast(ok ? '결과를 복사했어요! 붙여넣기 해보세요.' : '복사가 안 됐어요. 화면을 길게 눌러 복사해 주세요.');
  }

  async function sendChallenge() {
    const r = state.result;
    if (!r) return;
    store.nickname = ($('#nickname').value || '').replace(/[<>]/g, '').trim().slice(0, 12);
    save();
    const url = buildChallengeUrl(r);
    const linkInput = $('#link-input');
    linkInput.value = url;
    $('#link-wrap').classList.remove('hidden');

    const text = '🔥 ' + nickname() + '의 도전장! 목표 ' + fmt(r.target) + '초, 내 기록 ' + fmt(r.actual) + '초(오차 ' + fmt(r.err) + '초). 이길 수 있으면 멈춰보세요!';
    if (navigator.share) {
      try {
        await navigator.share({ title: '시간 감각 도전장', text, url });
        toast('도전장을 보냈어요!');
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    const ok = await copyText(url);
    toast(ok ? '도전장 링크를 복사했어요! 친구에게 붙여넣기 하세요.' : '링크가 아래에 있어요. 길게 눌러 복사해 주세요.');
  }

  /* ---------- confetti ---------- */
  function burstConfetti() {
    const canvas = $('#confetti');
    if (!canvas || typeof canvas.getContext !== 'function') return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ctx = canvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const colors = ['#0d9488', '#14b8a6', '#5eead4', '#f59e0b', '#fbbf24', '#f472b6', '#38bdf8', '#ffffff'];
    const parts = [];

    function burst(cx, cy, n, spread) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = (spread || 9) * (0.35 + Math.random());
        parts.push({
          x: cx,
          y: cy,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp - 3.4,
          g: 0.34 + Math.random() * 0.2,
          size: 5 + Math.random() * 7,
          color: colors[(Math.random() * colors.length) | 0],
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 0.4,
          life: 0,
          ttl: 110 + Math.random() * 60,
          circle: Math.random() < 0.28
        });
      }
    }

    burst(w * 0.5, h * 0.32, 90, 11);
    const t1 = setTimeout(() => burst(w * 0.18, h * 0.3, 42, 9), 170);
    const t2 = setTimeout(() => burst(w * 0.82, h * 0.26, 42, 9), 330);
    const t3 = setTimeout(() => burst(w * 0.5, h * 0.2, 50, 8), 620);

    const start = performance.now();
    let stopped = false;

    function frame(now) {
      if (stopped) return;
      ctx.clearRect(0, 0, w, h);
      let alive = 0;
      for (const p of parts) {
        if (p.life >= p.ttl || p.y > h + 80) continue;
        alive++;
        p.life++;
        p.vy += p.g;
        p.vx *= 0.992;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        const fade = Math.min(1, Math.max(0, (p.ttl - p.life) / 32));
        ctx.globalAlpha = fade;
        ctx.fillStyle = p.color;
        if (p.circle) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size / 2.4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.66);
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;

      if (alive > 0 && now - start < 5200) {
        requestAnimationFrame(frame);
      } else {
        stopped = true;
        clearTimeout(t1); clearTimeout(t2); clearTimeout(t3);
        ctx.clearRect(0, 0, w, h);
      }
    }
    requestAnimationFrame(frame);
  }

  /* ---------- events ---------- */
  function bind() {
    document.querySelectorAll('.diff-card').forEach((el) => {
      el.addEventListener('click', () => {
        if (state.challenge) return; // 도전장은 상대 난이도로 고정
        state.diff = el.dataset.diff;
        store.diff = state.diff;
        save();
        document.querySelectorAll('.diff-card').forEach((x) => {
          x.classList.toggle('selected', x.dataset.diff === state.diff);
        });
      });
    });

    $('#start-btn').addEventListener('click', startRound);

    $('#ready-cancel').addEventListener('click', () => {
      cancelTimers();
      state.phase = 'idle';
      renderIntro();
      showScreen('intro');
    });

    $('#stop-btn').addEventListener('click', stopRound);
    $('#share-btn').addEventListener('click', shareResult);
    $('#challenge-btn').addEventListener('click', sendChallenge);

    $('#link-copy').addEventListener('click', async () => {
      const url = $('#link-input').value;
      if (!url) return;
      const ok = await copyText(url);
      toast(ok ? '도전장 링크를 복사했어요!' : '복사가 안 됐어요. 길게 눌러 복사해 주세요.');
    });

    $('#again-btn').addEventListener('click', () => {
      if (state.challenge) {
        clearChallenge();
        renderIntro();
      }
      startRound();
    });

    $('#practice-btn').addEventListener('click', () => {
      clearChallenge();
      renderIntro();
    });

    $('#nickname').addEventListener('input', (e) => {
      store.nickname = e.target.value.replace(/[<>]/g, '').slice(0, 12);
      save();
    });

    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space' || e.key === ' ') {
        if (state.screen === 'play') {
          e.preventDefault();
          stopRound();
        } else if (state.screen === 'intro') {
          e.preventDefault();
          startRound();
        } else if (state.screen === 'result') {
          e.preventDefault();
          $('#again-btn').click();
        }
      }
    });
  }

  /* ---------- boot ---------- */
  state.challenge = parseChallenge();
  if (state.challenge) state.diff = state.challenge.diff;
  bind();
  renderIntro();
  showScreen('intro');
})();
