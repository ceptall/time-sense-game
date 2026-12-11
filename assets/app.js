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
  // 랭킹 API — 워드프레스(ceptall.co.kr) 커스텀 플러그인
  const RANK_API = 'https://ceptall.co.kr/wp-json/time-sense/v1/scores';

  /* ---------- i18n ---------- */
  const I18N = window.CeptallI18N;
  const T = (k, v) => I18N.t(k, v);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]
  ));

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
  const unit = () => T('unit_sec');              // 초 / s / 秒 / s / 秒
  const dur = (n) => fmt(n) + unit();            // 7.77초 / 7.77 s
  const cnt = (n) => T(n === 1 ? 'unit_count_1' : 'unit_count'); // 1회 / 1 run / 1 vez

  function randomTarget() {
    const t = Math.round((MIN_T + Math.random() * (MAX_T - MIN_T)) * 100) / 100;
    return Math.min(MAX_T, Math.max(MIN_T, t));
  }

  /* ---------- grades (localized on every read) ---------- */
  const GRADE_ORDER = ['S+', 'S', 'A', 'B', 'C', 'D'];
  const GRADE_MAX = { 'S+': 0.05, S: 0.12, A: 0.25, B: 0.50, C: 1.00, D: Infinity };

  function gradeOf(err) {
    let key = 'D';
    for (let i = 0; i < GRADE_ORDER.length; i++) {
      if (err <= GRADE_MAX[GRADE_ORDER[i]]) { key = GRADE_ORDER[i]; break; }
    }
    const pack = I18N.raw('grades') || {};
    const g = pack[key] || { name: key, lines: [''] };
    return { key: key, max: GRADE_MAX[key], name: g.name, lines: g.lines };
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
    const name = rawName || T('nick_default');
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
    try { history.replaceState({}, '', I18N.queryVars({ target: null, c_time: null, c_name: null, c_diff: null })); } catch (e) { /* ignore */ }
    document.title = T('html_title');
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
      $('#duel-head').innerHTML = T('duel_head', { name: esc(c.name) });
      let line = T('duel_target', { target: dur(c.target) });
      if (c.time !== null) {
        line += ' / ' + T('duel_opp', { time: dur(c.time) }) + ' ' + T('duel_err', { err: dur(c.err) });
      } else {
        line += ' / ' + T('duel_opp', { time: esc(T('duel_hidden')) });
      }
      $('#duel-line').innerHTML = line;
      $('#intro-target').innerHTML = fmt(c.target) + '<span>' + unit() + '</span>';
      $('#intro-target-sub').textContent = T('intro_sub_fixed');
      $('#start-btn').textContent = T('start_btn_duel');
      $('#practice-btn').classList.remove('hidden');
      document.title = T('doc_title_duel', { name: c.name });
    } else {
      banner.classList.add('hidden');
      $('#intro-target').innerHTML = '?<span>' + unit() + '</span>';
      $('#intro-target-sub').textContent = T('intro_sub_random');
      $('#start-btn').textContent = T('start_btn');
      $('#practice-btn').classList.add('hidden');
      document.title = T('html_title');
    }

    state.diff = c ? c.diff : store.diff;
    document.querySelectorAll('.diff-card').forEach((el) => {
      el.classList.toggle('selected', el.dataset.diff === state.diff);
    });

    $('#stat-best').innerHTML = store.bestErr === null
      ? '—'
      : fmt(store.bestErr) + '<small>' + unit() + '</small>';
    $('#stat-streak').innerHTML = store.streak + '<small>' + cnt(store.streak) + '</small>';

    if (!rank.data && !rank.loading) loadRank();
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

    refreshReadyLabels();
    const cd = $('#countdown');
    cd.textContent = '3';
    cd.classList.remove('go');

    showScreen('ready');
    countdownSeq();
  }

  function refreshReadyLabels() {
    $('#ready-kicker').textContent = state.challenge ? T('ready_kicker_duel') : T('ready_kicker');
    $('#ready-target').innerHTML = fmt(state.target) + '<span>' + unit() + '</span>';
    $('#ready-hint').textContent = state.diff === 'hard'
      ? T('ready_hint_hard')
      : T('ready_hint_normal');
  }

  function countdownSeq() {
    const order = ['3', '2', '1', T('countdown_go')];
    const goText = T('countdown_go');
    order.forEach((txt, i) => {
      state.timers.push(setTimeout(() => {
        if (state.phase !== 'prep') return;
        const cd = $('#countdown');
        cd.textContent = txt;
        cd.classList.toggle('go', txt === goText);
        cd.style.animation = 'none';
        void cd.offsetWidth;
        cd.style.animation = '';
        if (txt === goText) {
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

    refreshPlayLabels();

    const bar = $('#reveal-bar');
    bar.classList.toggle('hard', state.diff === 'hard');
    bar.classList.remove('run');
    void bar.offsetWidth;
    bar.classList.add('run');

    const clock = $('#clock');
    clock.classList.remove('blind');
    clock.textContent = '0.00';
    $('#blind-note').classList.add('hidden');

    if (state.blind) enterBlind(true);

    state.startAt = performance.now();
    loop();
  }

  function refreshPlayLabels() {
    $('#play-target').textContent = dur(state.target);
    $('#play-diff').textContent = state.diff === 'hard' ? T('diff_hard') : T('diff_normal');
    $('#play-hint').textContent = state.diff === 'hard'
      ? T('play_hint_hard')
      : T('play_hint_normal');
  }

  function enterBlind(initial) {
    state.blind = true;
    const clock = $('#clock');
    clock.classList.add('blind');
    clock.textContent = '?.??';
    const note = $('#blind-note');
    note.textContent = initial ? T('blind_first') : T('blind_later');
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
    state.result = { target, actual, err, signed, isBest, first: prevBest === null, verdict, diff: state.diff };

    renderResult(state.result);
    showScreen('result');
  }

  /* ---------- result render ---------- */
  function renderResult(r, opts) {
    const quiet = !!(opts && opts.quiet);
    const shell = $('#result-shell');
    const card = $('#result-card');
    const verdictEl = $('#verdict');
    const bigEmoji = $('#big-emoji');
    const v = r.verdict;
    const g = gradeOf(r.err);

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
        $('#verdict-title').textContent = T('verdict_win');
        $('#verdict-sub').textContent = T(rand(['win_sub_1', 'win_sub_2', 'win_sub_3']), { delta: fmt(v.delta) });
      } else if (v.res === 'lose') {
        shell.classList.add('is-lose');
        lose = true;
        const emoji = rand(['🫠', '🤪', '🤡', '😵‍💫', '🙃']);
        $('#verdict-badge').textContent = emoji;
        $('#verdict-title').textContent = T('verdict_lose');
        $('#verdict-sub').textContent = T(rand(['lose_sub_1', 'lose_sub_2', 'lose_sub_3', 'lose_sub_4']), { delta: fmt(v.delta) });
      } else {
        shell.classList.add('is-draw');
        $('#verdict-badge').textContent = '🤝';
        $('#verdict-title').textContent = T('verdict_draw');
        $('#verdict-sub').textContent = T('verdict_draw_sub');
      }
    }

    /* grade + card */
    $('#grade').textContent = g.key;
    $('#grade-name').textContent = g.name;
    $('#grade-badge').dataset.grade = g.key;

    let line = rand(g.lines);
    if (r.isBest && g.key === 'S+') line = T('new_record_prefix') + line;
    $('#oneliner').textContent = line;

    $('#r-target').textContent = dur(r.target);
    $('#r-actual').textContent = dur(r.actual);
    $('#r-error').textContent = dur(r.err);

    if (r.err === 0) {
      $('#err-detail').textContent = T('err_exact');
    } else if (r.signed < 0) {
      $('#err-detail').textContent = T('err_fast', { err: fmt(r.err) });
    } else {
      $('#err-detail').textContent = T('err_slow', { err: fmt(r.err) });
    }

    /* duel compare */
    const cmp = $('#duel-compare');
    if (v) {
      cmp.classList.remove('hidden');
      $('#cmp-me').textContent = dur(r.err);
      $('#cmp-name').textContent = v.name;
      $('#cmp-opp').textContent = dur(v.oppErr);
    } else {
      cmp.classList.add('hidden');
    }

    /* big emoji for single play */
    if (!v) {
      if (g.key === 'S+') {
        bigEmoji.textContent = '⚡';
        bigEmoji.className = 'big-emoji pop';
      } else if (sideBad(r.err)) {
        bigEmoji.textContent = rand(['🫠', '🤪', '🤡', '🙃']);
        bigEmoji.className = 'big-emoji wobble';
        lose = true;
      } else if (g.key === 'S') {
        bigEmoji.textContent = '🎯';
        bigEmoji.className = 'big-emoji pop';
      }
    } else if (v.res === 'draw') {
      /* keep verdict emoji only */
    }

    if (lose && !quiet) {
      card.classList.add('shake', 'bad');
      setTimeout(() => card.classList.remove('shake'), 700);
    }

    /* stats */
    $('#r-stat-best').innerHTML = store.bestErr === null ? '—' : fmt(store.bestErr) + '<small>' + unit() + '</small>';
    $('#r-best-label').textContent = (r.isBest && !r.first) ? T('best_label_new') : T('best_label');
    $('#r-stat-streak').innerHTML = store.streak + '<small>' + cnt(store.streak) + '</small>';

    /* buttons */
    $('#challenge-btn').textContent = v ? T('challenge_btn_duel') : T('challenge_btn');
    $('#again-btn').textContent = v ? T('again_btn_duel') : T('again_btn');

    /* leaderboard submit state */
    const rankBtn = $('#rank-submit-btn');
    const rankMsg = $('#rank-msg');
    if (rankBtn && rankMsg) {
      if (r.registered) {
        rankBtn.disabled = true;
        rankBtn.textContent = T('rank_submit_done');
        rankBtn.classList.add('is-done');
        rankMsg.className = 'rank-msg is-ok';
        rankMsg.textContent = r.rankDaily
          ? T('rank_msg_ok', { n: r.rankDaily })
          : T('rank_msg_ok_other');
      } else {
        rankBtn.disabled = false;
        rankBtn.textContent = T('rank_submit_btn');
        rankBtn.classList.remove('is-done', 'is-busy');
        rankMsg.className = 'rank-msg';
        rankMsg.textContent = '';
      }
    }

    /* nickname */
    const nick = $('#nickname');
    nick.value = store.nickname || '';
    $('#link-wrap').classList.add('hidden');
    $('#link-input').value = '';

    /* celebration */
    const celebrate = (v && v.res === 'win') || g.key === 'S+' || (r.isBest && r.err <= 0.12);
    if (celebrate && !quiet) burstConfetti();
  }

  function sideBad(err) {
    return err >= 1.0;
  }

  /* ---------- nickname ---------- */
  function nickname() {
    const raw = ($('#nickname').value || '').replace(/[<>]/g, '').trim().slice(0, 12);
    return raw || T('nick_default');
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
    const g = gradeOf(r.err);
    const base = T('result_text', {
      target: fmt(r.target),
      actual: fmt(r.actual),
      err: fmt(r.err),
      grade: g.name
    });
    if (r.verdict) {
      const v = r.verdict;
      const tag = v.res === 'win'
        ? T('tag_win', { delta: fmt(v.delta) })
        : v.res === 'lose'
          ? T('tag_lose', { delta: fmt(v.delta) })
          : T('tag_draw');
      return T('result_text_duel', { tag: tag, base: base });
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
        await navigator.share({ title: T('share_title'), text, url });
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    const ok = await copyText(text + '\n' + url);
    toast(ok ? T('toast_result_copied') : T('toast_copy_fail'));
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

    const text = T('challenge_text', {
      name: nickname(),
      target: fmt(r.target),
      time: fmt(r.actual),
      err: fmt(r.err)
    });
    if (navigator.share) {
      try {
        await navigator.share({ title: T('share_title_challenge'), text, url });
        toast(T('toast_challenge_sent'));
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    const ok = await copyText(url);
    toast(ok ? T('toast_challenge_copied') : T('toast_link_below'));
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

  /* ---------- leaderboard ---------- */
  const rank = {
    period: 'daily',
    diff: 'all',
    data: null,
    loading: false,
    error: false,
    seq: 0,
    myId: null,
    myNick: ''
  };

  function syncH() {
    if (typeof window.ceptallSyncHeight === 'function') {
      try { window.ceptallSyncHeight(); } catch (e) { /* ignore */ }
    }
  }

  function rankRowHtml(s, u) {
    const top = s.rank <= 3;
    const medal = s.rank === 1 ? '🥇' : s.rank === 2 ? '🥈' : s.rank === 3 ? '🥉' : String(s.rank);
    const mine = rank.myId
      ? s.id === rank.myId
      : !!(rank.myNick && s.nickname === rank.myNick);
    const diffLabel = s.diff === 'hard' ? T('diff_hard') : T('diff_normal');
    return '<li class="rank-row r' + s.rank + (top ? ' is-top' : '') + (mine ? ' is-me' : '') + '">'
      + '<span class="rank-pos" aria-hidden="true">' + medal + '</span>'
      + '<span class="rank-info">'
      + '<b class="rank-nick">' + esc(s.nickname)
      + (mine ? '<i class="rank-me">' + esc(T('rank_me')) + '</i>' : '') + '</b>'
      + '<span class="rank-meta"><i class="rank-diff' + (s.diff === 'hard' ? ' hard' : '') + '">'
      + esc(diffLabel) + '</i>'
      + '<span>' + esc(T('rank_target_line', { t: fmt(s.target) + u, grade: s.grade })) + '</span></span>'
      + '</span>'
      + '<span class="rank-score"><b>' + fmt(s.err) + '</b><small>' + u + '</small></span>'
      + '</li>';
  }

  function renderRank() {
    const list = document.getElementById('rank-list');
    if (!list) return;
    const u = unit();
    let html;

    if (rank.loading && !rank.data) {
      html = '<p class="rank-state"><span class="rank-spinner" aria-hidden="true"></span>'
        + esc(T('rank_loading')) + '</p>';
    } else if (rank.error) {
      html = '<div class="rank-state rank-state-bad"><p class="rank-empty-title">'
        + esc(T('rank_error_title')) + '</p>'
        + '<button class="rank-retry" type="button">' + esc(T('rank_retry')) + '</button></div>';
    } else if (!rank.data || !rank.data.scores || !rank.data.scores.length) {
      html = '<div class="rank-state"><p class="rank-empty-title">🏁 '
        + esc(T('rank_empty_title')) + '</p><p>' + esc(T('rank_empty_sub')) + '</p></div>';
    } else {
      html = '<ol class="rank-rows">'
        + rank.data.scores.map((s) => rankRowHtml(s, u)).join('')
        + '</ol>';
    }

    list.innerHTML = html;
    const retry = list.querySelector('.rank-retry');
    if (retry) retry.addEventListener('click', () => loadRank());
    syncH();
  }

  function loadRank() {
    const mySeq = ++rank.seq;
    rank.loading = true;
    rank.error = false;
    if (!rank.data) renderRank(); else syncH();

    const url = RANK_API + '?period=' + encodeURIComponent(rank.period)
      + '&diff=' + encodeURIComponent(rank.diff) + '&limit=10';

    fetch(url, { method: 'GET', cache: 'no-store', headers: { Accept: 'application/json' } })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body: body })).catch(() => ({ ok: false, body: null })))
      .then((out) => {
        if (mySeq !== rank.seq) return;
        if (!out.ok || !out.body || out.body.ok !== true) throw new Error('bad');
        rank.data = out.body;
        rank.loading = false;
        rank.error = false;
        renderRank();
      })
      .catch(() => {
        if (mySeq !== rank.seq) return;
        rank.loading = false;
        rank.error = true;
        rank.data = null;
        renderRank();
      });
  }

  function setRankPeriod(period, btn) {
    rank.period = period;
    document.querySelectorAll('.rank-tab').forEach((el) => {
      const on = el.dataset.period === period;
      el.classList.toggle('is-on', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (btn) btn.blur();
    rank.data = null;
    loadRank();
  }

  function setRankDiff(diff) {
    rank.diff = diff;
    document.querySelectorAll('.rank-chip').forEach((el) => {
      el.classList.toggle('is-on', el.dataset.rankDiff === diff);
    });
    rank.data = null;
    loadRank();
  }

  async function submitRank() {
    const r = state.result;
    if (!r) return;
    const btn = $('#rank-submit-btn');
    const msg = $('#rank-msg');
    if (!btn || !msg) return;
    if (r.registered) { toast(T('rank_msg_dup')); return; }
    if (btn.disabled) return;

    const name = nickname();
    store.nickname = ($('#nickname').value || '').replace(/[<>]/g, '').trim().slice(0, 12);
    save();

    btn.disabled = true;
    btn.classList.add('is-busy');
    msg.className = 'rank-msg';
    msg.textContent = T('rank_loading');
    syncH();

    try {
      const res = await fetch(RANK_API, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nickname: name,
          diff: r.diff,
          target: round2(r.target),
          actual: round2(r.actual),
          err: round2(r.err)
        })
      });
      let body = null;
      try { body = await res.json(); } catch (e) { body = null; }

      if (res.ok && body && body.ok) {
        r.registered = true;
        r.rankId = body.id;
        r.rankDaily = (body.ranks && body.ranks.daily) ? body.ranks.daily : null;
        rank.myId = body.id;
        rank.myNick = body.nickname;
        btn.classList.remove('is-busy');
        btn.classList.add('is-done');
        btn.textContent = T('rank_submit_done');
        msg.className = 'rank-msg is-ok';
        msg.textContent = r.rankDaily ? T('rank_msg_ok', { n: r.rankDaily }) : T('rank_msg_ok_other');
        rank.data = null;
        loadRank();
      } else {
        const code = body && body.code;
        btn.disabled = false;
        btn.classList.remove('is-busy');
        msg.className = 'rank-msg is-bad';
        msg.textContent = code === 'duplicate' ? T('rank_msg_dup')
          : code === 'rate_limited' ? T('rank_msg_rate')
            : T('rank_msg_fail');
      }
    } catch (e) {
      btn.disabled = false;
      btn.classList.remove('is-busy');
      msg.className = 'rank-msg is-bad';
      msg.textContent = T('rank_msg_fail');
    }
    syncH();
  }

  /* ---------- language change ---------- */
  function onLangChange() {
    if (state.screen === 'result' && state.result) {
      renderResult(state.result, { quiet: true });
    } else if (state.screen === 'intro') {
      renderIntro();
    } else if (state.screen === 'ready') {
      refreshReadyLabels();
    } else if (state.screen === 'play') {
      refreshPlayLabels();
    }
    renderRank();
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
    $('#rank-submit-btn').addEventListener('click', submitRank);

    document.querySelectorAll('.rank-tab').forEach((el) => {
      el.addEventListener('click', () => {
        if (rank.period === el.dataset.period) return;
        setRankPeriod(el.dataset.period, el);
      });
    });

    document.querySelectorAll('.rank-chip').forEach((el) => {
      el.addEventListener('click', () => {
        if (rank.diff === el.dataset.rankDiff) return;
        setRankDiff(el.dataset.rankDiff);
      });
    });

    $('#rank-view-btn').addEventListener('click', () => {
      cancelTimers();
      state.phase = 'idle';
      renderIntro();
      showScreen('intro');
      const card = document.getElementById('rank-card');
      if (card) setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
    });

    $('#link-copy').addEventListener('click', async () => {
      const url = $('#link-input').value;
      if (!url) return;
      const ok = await copyText(url);
      toast(ok ? T('toast_challenge_copied') : T('toast_challenge_copy_fail'));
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
  I18N.init({ mount: '#lang-slot' });
  I18N.onChange(onLangChange);
  state.challenge = parseChallenge();
  if (state.challenge) state.diff = state.challenge.diff;
  bind();
  renderIntro();
  showScreen('intro');
})();
