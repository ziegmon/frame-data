/* ==========================================================================
   SF6 FRAME DUEL — Core Game Engine, GeoGuessr Scoring, Solo CPU & Codex
   ========================================================================== */

(function () {
  // ==================== SOUND ENGINE (Web Audio API) ====================
  const Sound = {
    enabled: true,
    ctx: null,
    init() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    },
    beep(freq = 440, dur = 0.08, type = 'triangle', gain = 0.09) {
      if (!this.enabled) return;
      this.init();
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
      g.gain.setValueAtTime(gain, this.ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + dur);
      osc.connect(g);
      g.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + dur);
    },
    lockIn() {
      this.beep(520, 0.07, 'square', 0.06);
      setTimeout(() => this.beep(780, 0.09, 'square', 0.06), 60);
    },
    tick() {
      this.beep(880, 0.04, 'sine', 0.04);
    },
    hit(isPunish) {
      this.beep(isPunish ? 150 : 210, 0.16, 'sawtooth', 0.11);
      if (isPunish) {
        setTimeout(() => this.beep(660, 0.14, 'triangle', 0.09), 90);
        setTimeout(() => this.beep(990, 0.22, 'triangle', 0.09), 180);
      }
    },
    ko() {
      this.beep(180, 0.25, 'sawtooth', 0.12);
      setTimeout(() => this.beep(130, 0.35, 'sawtooth', 0.12), 180);
      setTimeout(() => this.beep(95, 0.55, 'sawtooth', 0.12), 380);
    }
  };

  // ==================== APP STATE ====================
  const state = {
    mode: 'solo', // 'solo' | 'online'
    isHost: true,
    playerName: localStorage.getItem('sf6fd_name') || 'Fighter 1',
    oppName: 'CPU Diamond',
    cpuDiff: 'diamond',
    settings: {
      hp: 6000,
      pool: 'std', // 'std' | 'all' | 'normals' | 'specials'
      timer: 25,
      rush: 10,
      hints: 1,
      roster: window.SF6_ROSTER.map((c) => c.id)
    },
    // Match runtime
    deck: [],
    roundIndex: 0,
    p1Hp: 6000, // Always "You" on HUD left
    p2Hp: 6000, // Always "Opponent" on HUD right
    maxHp: 6000,
    currentMove: null,
    currentMedia: null,
    stageView: 'ingame', // 'ingame' | 'hitbox' | 'sim'
    flipHandle: null,
    myGuess: -4,
    myLocked: false,
    oppGuess: null,
    oppLocked: false,
    myReadyNext: false,
    oppReadyNext: false,
    phase: 'lobby', // 'lobby' | 'waiting' | 'guess' | 'reveal' | 'gameover'
    timeLeft: 25,
    timerHandle: null,
    cpuTimerHandle: null,
    history: [],
    codexSelectedChar: window.SF6_ROSTER[0].id
  };

  const visualizer = new window.MoveVisualizer('move-canvas', 'stage-phase-pill');

  // ==================== DOM HELPERS ====================
  const $ = (id) => document.getElementById(id);

  function showScreen(name) {
    ['home', 'waiting', 'duel', 'gameover'].forEach((s) => {
      const el = $(`screen-${s}`);
      if (el) el.classList.toggle('active', s === name);
    });
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function getRoundMultiplier(roundNum) {
    // Rounds 1-3: 1.0x, Round 4: 1.5x, Round 5: 2.0x, Round 6: 2.5x ...
    if (roundNum <= 3) return 1.0;
    return 1.0 + (roundNum - 3) * 0.5;
  }

  function calcGeoScore(guess, actual) {
    const err = Math.abs(guess - actual);
    if (err === 0) return 5000;
    return Math.round(5000 * Math.exp(-err / 4.5));
  }

  // ==================== NETWORKING ====================
  const net = new window.DuelNetwork({
    onConnect(isHost) {
      updateConnPill(true, `ROOM ${net.roomCode}`);
      if (!isHost) {
        // Guest sends HELLO with name
        net.send({ type: 'HELLO', name: state.playerName });
      }
    },
    onMessage(msg) {
      handleNetMessage(msg);
    },
    onDisconnect() {
      updateConnPill(false);
      if (state.mode === 'online' && (state.phase === 'guess' || state.phase === 'reveal' || state.phase === 'gameover')) {
        alert('Opponent disconnected from the duel.');
        returnToLobby();
      }
    }
  });

  function updateConnPill(connected, label = 'ONLINE') {
    const pill = $('conn-pill');
    const txt = $('conn-pill-text');
    if (connected) {
      pill.classList.remove('hidden');
      txt.textContent = label;
    } else {
      pill.classList.add('hidden');
    }
  }

  function handleNetMessage(msg) {
    if (!msg || !msg.type) return;

    if (msg.type === 'HELLO' && state.isHost) {
      state.oppName = (msg.name || 'Fighter 2').slice(0, 16);
      startOnlineMatchAsHost();
    } else if (msg.type === 'START_MATCH' && !state.isHost) {
      state.oppName = msg.hostName || 'Host';
      state.settings = msg.settings;
      state.deck = msg.deck;
      beginMatch('online');
    } else if (msg.type === 'LOCK_IN') {
      if (msg.round !== state.roundIndex) return;
      state.oppGuess = msg.guess;
      state.oppLocked = true;
      updateLockBadges();
      triggerRushTimerIfNeeded();
      checkRoundComplete();
    } else if (msg.type === 'READY_NEXT') {
      if (msg.round !== state.roundIndex) return;
      state.oppReadyNext = true;
      checkAdvanceRound();
    } else if (msg.type === 'EMOTE') {
      showEmoteToast(`${state.oppName}: ${msg.text}`);
    } else if (msg.type === 'REMATCH') {
      if (state.isHost) {
        startOnlineMatchAsHost();
      } else {
        net.send({ type: 'REMATCH_ASK' });
      }
    } else if (msg.type === 'REMATCH_ASK' && state.isHost) {
      startOnlineMatchAsHost();
    }
  }

  function getAllowedCategories(pool) {
    if (pool === 'all') return ['Normal', 'Command', 'Special', 'Super'];
    if (pool === 'normals') return ['Normal', 'Command'];
    if (pool === 'specials') return ['Special'];
    return ['Normal', 'Command', 'Special']; // 'std'
  }

  function startOnlineMatchAsHost() {
    const cats = getAllowedCategories(state.settings.pool);
    const moves = window.getAllSF6Moves(state.settings.roster, cats);
    const pool = moves.length >= 5 ? moves : window.getAllSF6Moves(state.settings.roster);
    const deck = shuffle(pool).slice(0, 80).map((m) => m.uid);
    state.deck = deck;
    net.send({
      type: 'START_MATCH',
      hostName: state.playerName,
      settings: state.settings,
      deck
    });
    beginMatch('online');
  }

  // ==================== MATCH LIFECYCLE ====================
  function beginMatch(mode) {
    state.mode = mode;
    state.maxHp = state.settings.hp;
    state.p1Hp = state.maxHp;
    state.p2Hp = state.maxHp;
    state.roundIndex = 0;
    state.history = [];

    if (mode === 'solo') {
      const cats = getAllowedCategories(state.settings.pool);
      const moves = window.getAllSF6Moves(state.settings.roster, cats);
      const pool = moves.length >= 5 ? moves : window.getAllSF6Moves(state.settings.roster);
      state.deck = shuffle(pool).map((m) => m.uid);
      const diffLabels = { gold: 'CPU Gold', diamond: 'CPU Diamond', master: 'CPU Master' };
      state.oppName = diffLabels[state.cpuDiff] || 'CPU Rival';
      $('emote-bar').classList.add('hidden');
    } else {
      $('emote-bar').classList.remove('hidden');
    }

    $('p1-name').textContent = state.playerName;
    $('p2-name').textContent = state.oppName;
    updateHpBars(true);
    showScreen('duel');
    startRound();
  }

  function getMoveByUid(uid) {
    const all = window.getAllSF6Moves();
    return all.find((m) => m.uid === uid) || all[0];
  }

  function startRound() {
    clearTimers();
    state.phase = 'guess';
    state.myLocked = false;
    state.oppLocked = false;
    state.oppGuess = null;
    state.myReadyNext = false;
    state.oppReadyNext = false;

    // Pick next move from deck (loop if needed)
    const uid = state.deck[state.roundIndex % state.deck.length];
    const move = getMoveByUid(uid);
    state.currentMove = move;

    const roundNum = state.roundIndex + 1;
    const mult = getRoundMultiplier(roundNum);

    $('round-label').textContent = `ROUND ${roundNum}`;
    $('mult-label').textContent = `${mult.toFixed(1)}x DMG`;

    // Populate Move Banner & Stats
    const emblem = $('char-emblem');
    emblem.textContent = move.charShort;
    emblem.style.background = move.charColor;
    $('move-char-name').textContent = move.charName.toUpperCase();
    $('move-char-season').textContent = move.charSeason;
    $('move-hit-level').textContent = move.hit.toUpperCase();
    $('move-name').textContent = move.name;
    $('move-input').textContent = move.input;

    $('stat-startup').textContent = state.settings.hints ? `${move.startup}F` : '???';
    $('stat-active').textContent = state.settings.hints ? `${move.active}F` : '???';
    $('stat-category').textContent = move.category;
    $('stat-onblock').textContent = '???';
    $('stat-onblock').style.color = '#ffab00';
    $('move-cue').textContent = move.cue;

    // Start Sim Visualizer in background + Load real in-game SF6 visual
    visualizer.setMove(move, false);
    loadRoundVisual(move);

    // Prefetch next round's character media so next round loads instantly
    const nextUid = state.deck[(state.roundIndex + 1) % state.deck.length];
    if (nextUid) window.SF6Media.prefetchMove(getMoveByUid(nextUid));

    // Reset Guessing UI
    $('phase-guess').classList.remove('hidden');
    $('phase-reveal').classList.add('hidden');
    $('locked-notice').classList.add('hidden');
    $('btn-lock-guess').disabled = false;
    $('btn-lock-guess').classList.remove('hidden');
    setGuessValue(-4);
    updateLockBadges();

    // Start Round Timer
    if (state.settings.timer > 0) {
      state.timeLeft = state.settings.timer;
      renderTimer();
      state.timerHandle = setInterval(() => {
        state.timeLeft--;
        renderTimer();
        if (state.timeLeft <= 5 && state.timeLeft > 0) Sound.tick();
        if (state.timeLeft <= 0) {
          clearInterval(state.timerHandle);
          if (!state.myLocked) lockInMyGuess();
          if (state.mode === 'solo' && !state.oppLocked) lockInCpuGuess();
          // Online fallback: if opponent still hasn't sent guess after 1.5s grace, resolve with default
          if (state.mode === 'online' && !state.oppLocked) {
            setTimeout(() => {
              if (state.phase === 'guess' && !state.oppLocked) {
                state.oppGuess = -4;
                state.oppLocked = true;
                checkRoundComplete();
              }
            }, 1500);
          }
        }
      }, 1000);
    } else {
      $('timer-display').textContent = '∞';
      $('timer-display').classList.remove('urgent');
    }

    // Schedule CPU guess in Solo mode
    if (state.mode === 'solo') {
      const thinkMs = 2400 + Math.random() * 4800;
      state.cpuTimerHandle = setTimeout(() => {
        if (state.phase === 'guess' && !state.oppLocked) {
          lockInCpuGuess();
        }
      }, thinkMs);
    }
  }

  function stopFlipbook() {
    if (state.flipHandle) {
      clearInterval(state.flipHandle);
      state.flipHandle = null;
    }
    const badge = $('ingame-frame-badge');
    if (badge) badge.classList.add('hidden');
  }

  function applyStageView(view) {
    stopFlipbook();
    state.stageView = view;
    const media = state.currentMedia;
    const ingameStage = $('ingame-stage');
    const canvas = $('move-canvas');
    const img = $('ingame-img');
    const srcTag = $('ingame-source-tag');
    const frameBadge = $('ingame-frame-badge');

    $('btn-view-ingame').classList.toggle('active', view === 'ingame');
    $('btn-view-hitbox').classList.toggle('active', view === 'hitbox');
    $('btn-view-sim').classList.toggle('active', view === 'sim');

    const isSim = view === 'sim';
    $('btn-replay-anim').classList.toggle('hidden', !isSim);
    $('btn-slowmo').classList.toggle('hidden', !isSim);

    if (isSim) {
      ingameStage.classList.add('hidden');
      canvas.classList.remove('hidden');
      visualizer.replay();
      return;
    }

    const frames = view === 'hitbox'
      ? (media && media.hbs && media.hbs.length ? media.hbs : [])
      : (media && media.imgs && media.imgs.length ? media.imgs : (media && media.ingameUrl ? [media.ingameUrl] : []));

    if (frames.length === 0) {
      ingameStage.classList.add('hidden');
      canvas.classList.remove('hidden');
      $('btn-view-sim').classList.add('active');
      $('btn-view-ingame').classList.remove('active');
      $('btn-replay-anim').classList.remove('hidden');
      $('btn-slowmo').classList.remove('hidden');
      return;
    }

    canvas.classList.add('hidden');
    ingameStage.classList.remove('hidden');

    let frameIdx = 0;
    const showFrame = (idx) => {
      img.src = frames[idx];
      if (frames.length > 1 && frameBadge) {
        frameBadge.textContent = `FRAME ${idx + 1} / ${frames.length}`;
        frameBadge.classList.remove('hidden');
      }
    };

    img.style.opacity = '0.25';
    img.onload = () => {
      img.style.opacity = '1';
      $('ingame-loader').classList.add('hidden');
    };
    img.onerror = () => {
      $('ingame-loader').classList.add('hidden');
      if (frames.length <= 1) applyStageView('sim');
    };

    showFrame(0);
    if (frames.length > 1) {
      state.flipHandle = setInterval(() => {
        frameIdx = (frameIdx + 1) % frames.length;
        showFrame(frameIdx);
      }, 680);
    }

    srcTag.textContent = view === 'hitbox'
      ? `IN-GAME HITBOX${frames.length > 1 ? ` (${frames.length}F)` : ''} • SUPERCOMBO`
      : `IN-GAME${frames.length > 1 ? ` (${frames.length}F ANIM)` : ''} • SUPERCOMBO`;
    $('stage-phase-pill').textContent = view === 'hitbox' ? 'IN-GAME HITBOX' : 'IN-GAME VISUAL';
  }

  async function loadRoundVisual(move) {
    state.currentMedia = null;
    $('btn-view-ingame').disabled = false;
    $('btn-view-hitbox').disabled = true;
    $('move-canvas').classList.add('hidden');
    $('ingame-stage').classList.remove('hidden');
    $('ingame-img').style.opacity = '0';
    $('ingame-loader').classList.remove('hidden');
    $('stage-phase-pill').textContent = 'LOADING IN-GAME...';

    const targetUid = move.uid;
    const media = await window.SF6Media.resolveMoveMedia(move);

    // Guard against round changing while fetching
    if (!state.currentMove || state.currentMove.uid !== targetUid) return;

    state.currentMedia = media;

    // Upgrade character emblem to real SF6 portrait if available
    if (media.iconUrl) {
      const emblem = $('char-emblem');
      emblem.innerHTML = `<img src="${media.iconUrl}" alt="${move.charName}" />`;
    }

    $('btn-view-hitbox').disabled = !media.hitboxUrl;
    $('btn-view-ingame').disabled = !media.ingameUrl;

    if (media.ingameUrl) {
      applyStageView('ingame');
    } else if (media.hitboxUrl) {
      applyStageView('hitbox');
    } else {
      $('ingame-loader').classList.add('hidden');
      applyStageView('sim');
    }
  }

  function renderTimer() {
    const el = $('timer-display');
    el.textContent = state.timeLeft;
    el.classList.toggle('urgent', state.timeLeft <= 5);
  }

  function triggerRushTimerIfNeeded() {
    if (state.settings.rush <= 0) return;
    if (state.myLocked && state.oppLocked) return;
    if (state.settings.timer === 0 || state.timeLeft > state.settings.rush) {
      state.timeLeft = state.settings.rush;
      renderTimer();
      if (!state.timerHandle) {
        state.timerHandle = setInterval(() => {
          state.timeLeft--;
          renderTimer();
          if (state.timeLeft <= 5 && state.timeLeft > 0) Sound.tick();
          if (state.timeLeft <= 0) {
            clearInterval(state.timerHandle);
            if (!state.myLocked) lockInMyGuess();
            if (state.mode === 'solo' && !state.oppLocked) lockInCpuGuess();
          }
        }, 1000);
      }
    }
  }

  function setGuessValue(val) {
    const clamped = Math.max(-99, Math.min(65, Math.round(val)));
    state.myGuess = clamped;
    $('guess-slider').value = Math.max(-50, Math.min(15, clamped));
    $('guess-display').textContent = window.formatFrames(clamped);

    const zone = window.getFrameZone(clamped);
    $('guess-display').style.color = zone.color;
    const pill = $('guess-zone-pill');
    pill.textContent = zone.label;
    pill.style.color = zone.color;
    pill.style.background = zone.bg;
  }

  function lockInMyGuess() {
    if (state.myLocked || state.phase !== 'guess') return;
    state.myLocked = true;
    Sound.lockIn();

    $('btn-lock-guess').disabled = true;
    $('btn-lock-guess').classList.add('hidden');
    $('locked-val-text').textContent = window.formatFrames(state.myGuess);
    $('locked-notice').classList.remove('hidden');

    updateLockBadges();

    if (state.mode === 'online') {
      net.send({ type: 'LOCK_IN', round: state.roundIndex, guess: state.myGuess });
    } else if (state.mode === 'solo' && !state.oppLocked) {
      // Speed up CPU response so solo feels snappy
      clearTimeout(state.cpuTimerHandle);
      state.cpuTimerHandle = setTimeout(() => lockInCpuGuess(), 450);
    }

    triggerRushTimerIfNeeded();
    checkRoundComplete();
  }

  function lockInCpuGuess() {
    if (state.oppLocked || state.phase !== 'guess') return;
    const actual = state.currentMove.onBlock;
    // Gaussian-ish error based on difficulty
    const spread = state.cpuDiff === 'master' ? 1.8 : (state.cpuDiff === 'diamond' ? 3.8 : 7.0);
    const r = (Math.random() + Math.random() + Math.random()) / 3 - 0.5; // approx [-0.5, 0.5]
    let guess = Math.round(actual + r * spread * 3.2);
    guess = Math.max(-99, Math.min(65, guess));
    state.oppGuess = guess;
    state.oppLocked = true;
    updateLockBadges();
    checkRoundComplete();
  }

  function updateLockBadges() {
    const p1 = $('p1-status');
    const p2 = $('p2-status');
    p1.textContent = state.myLocked ? 'LOCKED IN' : 'THINKING';
    p1.classList.toggle('locked', state.myLocked);
    p2.textContent = state.oppLocked ? 'LOCKED IN' : 'THINKING';
    p2.classList.toggle('locked', state.oppLocked);
  }

  function checkRoundComplete() {
    if (state.myLocked && state.oppLocked && state.phase === 'guess') {
      clearTimers();
      resolveRound();
    }
  }

  function resolveRound() {
    state.phase = 'reveal';
    const move = state.currentMove;
    const actual = move.onBlock;
    const roundNum = state.roundIndex + 1;
    const mult = getRoundMultiplier(roundNum);

    const p1Pts = calcGeoScore(state.myGuess, actual);
    const p2Pts = calcGeoScore(state.oppGuess, actual);
    const p1Err = Math.abs(state.myGuess - actual);
    const p2Err = Math.abs(state.oppGuess - actual);

    let winner = 'tie';
    let dmg = 0;
    let isPunish = false;

    if (p1Pts > p2Pts) {
      winner = 'p1';
      dmg = Math.round((p1Pts - p2Pts) * mult);
      if (p1Err === 0) {
        dmg += 400;
        isPunish = true;
      }
      state.p2Hp = Math.max(0, state.p2Hp - dmg);
    } else if (p2Pts > p1Pts) {
      winner = 'p2';
      dmg = Math.round((p2Pts - p1Pts) * mult);
      if (p2Err === 0) {
        dmg += 400;
        isPunish = true;
      }
      state.p1Hp = Math.max(0, state.p1Hp - dmg);
    }

    state.history.push({
      round: roundNum,
      charName: move.charName,
      moveName: move.name,
      input: move.input,
      actual,
      p1Guess: state.myGuess,
      p2Guess: state.oppGuess,
      p1Err,
      p2Err,
      winner,
      dmg
    });

    // Update Stage & Stats Reveal
    visualizer.setRevealed(true);
    const zone = window.getFrameZone(actual);
    $('stat-startup').textContent = `${move.startup}F`;
    $('stat-active').textContent = `${move.active}F`;
    $('stat-onblock').textContent = window.formatFrames(actual);
    $('stat-onblock').style.color = zone.color;

    if (isPunish) {
      const flash = $('punish-flash');
      flash.classList.remove('hidden');
      setTimeout(() => flash.classList.add('hidden'), 1300);
    }

    if (state.p1Hp <= 0 || state.p2Hp <= 0) {
      Sound.ko();
    } else if (dmg > 0) {
      Sound.hit(isPunish);
    }

    updateHpBars(false);

    // Populate Reveal Panel
    $('phase-guess').classList.add('hidden');
    $('phase-reveal').classList.remove('hidden');

    const verdict = $('reveal-verdict');
    if (winner === 'p1') {
      verdict.textContent = isPunish ? 'PUNISH COUNTER! BULLSEYE!' : 'YOU WIN THE EXCHANGE!';
      verdict.style.color = '#a3ff12';
    } else if (winner === 'p2') {
      verdict.textContent = isPunish ? 'OPPONENT PUNISH COUNTER!' : 'OPPONENT WAS CLOSER!';
      verdict.style.color = '#ff2a6d';
    } else {
      verdict.textContent = 'CLASH! EXACT TIE!';
      verdict.style.color = '#00e5ff';
    }

    const actualDisplay = (move.blockRaw && move.blockRaw !== `${actual}` && move.blockRaw !== `+${actual}`)
      ? move.blockRaw
      : window.formatFrames(actual);
    $('reveal-actual-val').textContent = actualDisplay;
    $('reveal-actual-val').style.color = zone.color;

    // Score cards
    $('reveal-p1-name').textContent = state.playerName;
    $('reveal-p1-guess').textContent = window.formatFrames(state.myGuess);
    $('reveal-p1-diff').textContent = p1Err === 0 ? 'EXACT! 🎯' : `${p1Err}F off`;
    $('reveal-p1-pts').textContent = `${p1Pts.toLocaleString()} pts`;
    $('reveal-p1-card').classList.toggle('winner', winner === 'p1');

    $('reveal-p2-name').textContent = state.oppName;
    $('reveal-p2-guess').textContent = window.formatFrames(state.oppGuess);
    $('reveal-p2-diff').textContent = p2Err === 0 ? 'EXACT! 🎯' : `${p2Err}F off`;
    $('reveal-p2-pts').textContent = `${p2Pts.toLocaleString()} pts`;
    $('reveal-p2-card').classList.toggle('winner', winner === 'p2');

    if (winner === 'p1') {
      $('reveal-dmg-arrow').textContent = '➜';
      $('reveal-dmg-arrow').style.color = '#a3ff12';
      $('reveal-dmg-num').textContent = `-${dmg.toLocaleString()} HP`;
    } else if (winner === 'p2') {
      $('reveal-dmg-arrow').textContent = '⬅';
      $('reveal-dmg-arrow').style.color = '#ff2a6d';
      $('reveal-dmg-num').textContent = `-${dmg.toLocaleString()} HP`;
    } else {
      $('reveal-dmg-arrow').textContent = '⚡';
      $('reveal-dmg-arrow').style.color = '#00e5ff';
      $('reveal-dmg-num').textContent = '0 DMG';
    }

    // Numberline visualization
    renderNumberLine(actual, state.myGuess, state.oppGuess);

    // SF6 Training Frame Meter
    window.renderSF6FrameMeter($('frame-meter-rows'), move);

    // Matchup tip & SuperCombo link
    $('reveal-tip-text').textContent = move.tip;
    $('reveal-wiki-link').href = `https://wiki.supercombo.gg/w/Street_Fighter_6/${move.charWiki}`;

    // Next Round button state
    const isMatchOver = state.p1Hp <= 0 || state.p2Hp <= 0;
    const nextBtn = $('btn-next-round');
    nextBtn.disabled = false;
    nextBtn.textContent = isMatchOver ? 'VIEW MATCH RECAP 🏆' : 'NEXT ROUND ▶';
    $('waiting-next-text').classList.add('hidden');
  }

  function renderNumberLine(actual, g1, g2) {
    const track = $('numberline-track');
    const minVal = Math.min(actual, g1, g2, -10) - 3;
    const maxVal = Math.max(actual, g1, g2, 4) + 3;
    const span = Math.max(10, maxVal - minVal);
    const pct = (v) => Math.max(12, Math.min(88, ((v - minVal) / span) * 100));

    track.innerHTML = `
      <div class="nl-pin nl-pin-p1" style="left:${pct(g1)}%">
        <span class="nl-dot"></span>
        <span class="nl-label">YOU: ${window.formatFrames(g1)}</span>
      </div>
      <div class="nl-pin nl-pin-p2" style="left:${pct(g2)}%">
        <span class="nl-dot"></span>
        <span class="nl-label">OPP: ${window.formatFrames(g2)}</span>
      </div>
      <div class="nl-pin nl-pin-actual" style="left:${pct(actual)}%">
        <span class="nl-dot"></span>
        <span class="nl-label">ACTUAL: ${window.formatFrames(actual)}</span>
      </div>
    `;
  }

  function updateHpBars(instant) {
    const p1Pct = Math.max(0, (state.p1Hp / state.maxHp) * 100);
    const p2Pct = Math.max(0, (state.p2Hp / state.maxHp) * 100);

    const p1Fill = $('p1-hp-fill');
    const p1Trail = $('p1-hp-trail');
    const p2Fill = $('p2-hp-fill');
    const p2Trail = $('p2-hp-trail');

    if (instant) {
      p1Trail.style.transition = 'none';
      p2Trail.style.transition = 'none';
    } else {
      p1Trail.style.transition = '';
      p2Trail.style.transition = '';
    }

    p1Fill.style.width = `${p1Pct}%`;
    p1Trail.style.width = `${p1Pct}%`;
    p2Fill.style.width = `${p2Pct}%`;
    p2Trail.style.width = `${p2Pct}%`;

    p1Fill.classList.toggle('low-hp', p1Pct <= 25);
    p2Fill.classList.toggle('low-hp', p2Pct <= 25);

    $('p1-hp-text').textContent = `${state.p1Hp.toLocaleString()} / ${state.maxHp.toLocaleString()}`;
    $('p2-hp-text').textContent = `${state.p2Hp.toLocaleString()} / ${state.maxHp.toLocaleString()}`;
  }

  function clickNextRound() {
    if (state.p1Hp <= 0 || state.p2Hp <= 0) {
      showGameOver();
      return;
    }

    if (state.mode === 'solo') {
      state.roundIndex++;
      startRound();
    } else {
      state.myReadyNext = true;
      $('btn-next-round').disabled = true;
      $('waiting-next-text').classList.remove('hidden');
      net.send({ type: 'READY_NEXT', round: state.roundIndex });
      checkAdvanceRound();
    }
  }

  function checkAdvanceRound() {
    if (state.myReadyNext && state.oppReadyNext) {
      state.roundIndex++;
      startRound();
    }
  }

  function showGameOver() {
    state.phase = 'gameover';
    clearTimers();
    const youWon = state.p2Hp <= 0 && state.p1Hp > 0;
    $('ko-banner').textContent = youWon ? 'K.O.! YOU WIN!' : 'K.O.! DEFEAT';
    $('winner-title').textContent = youWon ? `${state.playerName} TAKES THE SET!` : `${state.oppName} TAKES THE SET!`;

    const avgErr = state.history.length
      ? (state.history.reduce((s, h) => s + h.p1Err, 0) / state.history.length).toFixed(1)
      : '0.0';
    $('winner-subtitle').textContent = `Finished in ${state.history.length} rounds • Your avg error: ${avgErr} frames`;

    $('recap-th-p1').textContent = state.playerName;
    $('recap-th-p2').textContent = state.oppName;

    const tbody = $('recap-tbody');
    tbody.innerHTML = state.history.map((h) => {
      const z = window.getFrameZone(h.actual);
      const dmgText = h.winner === 'p1'
        ? `<span style="color:#a3ff12">You dealt ${h.dmg}</span>`
        : (h.winner === 'p2' ? `<span style="color:#ff2a6d">Took ${h.dmg}</span>` : 'Tie');
      return `
        <tr>
          <td>#${h.round}</td>
          <td><strong>${h.charName}</strong> — ${h.moveName} <span class="muted-sm">(${h.input})</span></td>
          <td style="font-family:var(--font-mono);font-weight:800;color:${z.color}">${window.formatFrames(h.actual)}</td>
          <td style="font-family:var(--font-mono)">${window.formatFrames(h.p1Guess)} <span class="muted-sm">(${h.p1Err}F)</span></td>
          <td style="font-family:var(--font-mono)">${window.formatFrames(h.p2Guess)} <span class="muted-sm">(${h.p2Err}F)</span></td>
          <td style="font-family:var(--font-mono);font-weight:700">${dmgText}</td>
        </tr>
      `;
    }).join('');

    showScreen('gameover');
  }

  function clearTimers() {
    stopFlipbook();
    if (state.timerHandle) {
      clearInterval(state.timerHandle);
      state.timerHandle = null;
    }
    if (state.cpuTimerHandle) {
      clearTimeout(state.cpuTimerHandle);
      state.cpuTimerHandle = null;
    }
  }

  function returnToLobby() {
    clearTimers();
    net.disconnect();
    updateConnPill(false);
    state.phase = 'lobby';
    showScreen('home');
  }

  function showEmoteToast(text) {
    const el = $('emote-toast');
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  // ==================== ROSTER SELECTOR ====================
  function renderRosterGrid() {
    const grid = $('roster-grid');
    grid.innerHTML = window.SF6_ROSTER.map((c) => {
      const sel = state.settings.roster.includes(c.id);
      const avatar = c.icon
        ? `<img class="char-thumb" src="${c.icon}" alt="${c.name}" loading="lazy" />`
        : `<span class="char-dot" style="background:${c.color}"></span>`;
      return `
        <div class="char-toggle ${sel ? 'selected' : ''}" data-char="${c.id}">
          ${avatar}
          <span>${c.name}</span>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('.char-toggle').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.char;
        const idx = state.settings.roster.indexOf(id);
        if (idx >= 0) {
          state.settings.roster.splice(idx, 1);
        } else {
          state.settings.roster.push(id);
        }
        el.classList.toggle('selected');
        updateRosterCountLabel();
      });
    });

    updateRosterCountLabel();
  }

  function updateRosterCountLabel() {
    const n = state.settings.roster.length;
    const total = window.SF6_ROSTER.length;
    $('roster-count-label').textContent = n === total ? `All ${total}` : `${n} / ${total}`;
  }

  // ==================== FRAME DATA CODEX ====================
  function openCodex() {
    $('codex-modal').classList.remove('hidden');
    renderCodexChars();
    renderCodexMoves();
  }

  function renderCodexChars() {
    const wrap = $('codex-chars');
    const q = $('codex-search').value.trim().toLowerCase();
    wrap.innerHTML = `
      <button class="codex-char-btn ${state.codexSelectedChar === 'ALL' ? 'active' : ''}" data-cid="ALL">
        <span>All Characters</span><span>${window.SF6_ROSTER.length}</span>
      </button>
    ` + window.SF6_ROSTER.map((c) => {
      const active = state.codexSelectedChar === c.id;
      const avatar = c.icon
        ? `<img class="char-thumb" src="${c.icon}" alt="" loading="lazy" style="width:18px;height:18px;vertical-align:middle;margin-right:6px" />`
        : `<span class="char-dot" style="display:inline-block;margin-right:6px;background:${c.color}"></span>`;
      return `
        <button class="codex-char-btn ${active ? 'active' : ''}" data-cid="${c.id}">
          <span>${avatar}${c.name}</span>
          <span class="muted-sm">${c.moves.length}</span>
        </button>
      `;
    }).join('');

    wrap.querySelectorAll('.codex-char-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.codexSelectedChar = btn.dataset.cid;
        renderCodexChars();
        renderCodexMoves();
      });
    });
  }

  function renderCodexMoves() {
    const wrap = $('codex-moves');
    const q = $('codex-search').value.trim().toLowerCase();
    const advFilter = $('codex-filter-adv').value;

    let moves = state.codexSelectedChar === 'ALL' || q.length > 0
      ? window.getAllSF6Moves()
      : window.getAllSF6Moves([state.codexSelectedChar]);

    if (q) {
      moves = moves.filter((m) =>
        m.charName.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.input.toLowerCase().includes(q) ||
        m.hit.toLowerCase().includes(q) ||
        window.formatFrames(m.onBlock).includes(q)
      );
    }

    if (advFilter !== 'all') {
      moves = moves.filter((m) => {
        if (advFilter === 'plus') return m.onBlock >= 1;
        if (advFilter === 'safe') return m.onBlock <= 0 && m.onBlock >= -3;
        if (advFilter === 'light') return m.onBlock <= -4 && m.onBlock >= -5;
        if (advFilter === 'med') return m.onBlock <= -6 && m.onBlock >= -10;
        if (advFilter === 'death') return m.onBlock <= -11;
        return true;
      });
    }

    if (moves.length === 0) {
      wrap.innerHTML = `<p class="muted" style="padding:20px;text-align:center;">No moves match that filter.</p>`;
      return;
    }

    const capped = moves.length > 180;
    const shown = capped ? moves.slice(0, 180) : moves;

    wrap.innerHTML = (capped ? `<p class="muted-sm" style="padding:0 4px 6px">Showing 180 of ${moves.length} moves — pick a character or search to narrow down.</p>` : '') + shown.map((m) => {
      const z = window.getFrameZone(m.onBlock);
      return `
        <div class="codex-move-card" data-uid="${m.uid}">
          <div class="codex-move-main">
            <div>
              <div class="codex-move-top">
                <span style="color:${m.charColor};font-weight:800;font-size:0.78rem">${m.charName.toUpperCase()}</span>
                <span class="codex-move-name">${m.name}</span>
                <span class="move-input-badge" style="font-size:0.75rem;padding:2px 7px">${m.input}</span>
                <span class="hit-badge">${m.hit}</span>
                <span class="muted-sm">Startup: ${m.startup}F • Active: ${m.active}F</span>
              </div>
              <p class="muted-sm">${m.tip}</p>
            </div>
            <div class="codex-adv-badge" style="color:${z.color};background:${z.bg}">
              ${window.formatFrames(m.onBlock)}
            </div>
          </div>
          <div class="codex-preview-box hidden" id="codex-prev-${m.uid}"></div>
        </div>
      `;
    }).join('');

    // Click any move card to expand its real in-game visual + SF6 Frame Meter
    wrap.querySelectorAll('.codex-move-card').forEach((card) => {
      card.addEventListener('click', async () => {
        const uid = card.dataset.uid;
        const box = $(`codex-prev-${uid}`);
        if (!box) return;
        const willOpen = box.classList.contains('hidden');
        if (!willOpen) {
          box.classList.add('hidden');
          return;
        }
        box.classList.remove('hidden');
        if (box.dataset.loaded) return;
        box.dataset.loaded = '1';
        const m = getMoveByUid(uid);
        box.innerHTML = `
          <div class="codex-preview-img-wrap" id="codex-img-${uid}">
            <span class="muted-sm"><span class="spinner"></span> Loading...</span>
          </div>
          <div>
            <div class="frame-meter-box" style="margin-bottom:8px">
              <div class="fm-header"><span>SF6 FRAME METER</span></div>
              <div class="fm-rows" id="codex-fm-${uid}"></div>
            </div>
            <a href="https://wiki.supercombo.gg/w/Street_Fighter_6/${m.charWiki}" target="_blank" rel="noopener noreferrer" class="wiki-link">
              Full frame data on SuperCombo Wiki ↗
            </a>
          </div>
        `;
        window.renderSF6FrameMeter($(`codex-fm-${uid}`), m);
        const media = await window.SF6Media.resolveMoveMedia(m);
        const imgWrap = $(`codex-img-${uid}`);
        if (!imgWrap) return;
        const url = media.ingameUrl || media.hitboxUrl;
        if (url) {
          imgWrap.innerHTML = `<img src="${url}" alt="${m.charName} ${m.name}" />`;
        } else {
          imgWrap.innerHTML = `<span class="muted-sm">No wiki screenshot yet</span>`;
        }
      });
    });
  }

  // ==================== WIRE UP EVENTS ====================
  function bindSegmented(containerId, onChange) {
    const el = $(containerId);
    if (!el) return;
    el.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        el.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        onChange(btn.dataset.val || btn.dataset.diff);
      });
    });
  }

  function init() {
    $('player-name').value = state.playerName;
    $('player-name').addEventListener('input', (e) => {
      state.playerName = e.target.value.trim() || 'Fighter 1';
      localStorage.setItem('sf6fd_name', state.playerName);
    });

    bindSegmented('cpu-difficulty', (v) => { state.cpuDiff = v; });
    bindSegmented('setting-hp', (v) => { state.settings.hp = parseInt(v, 10); });
    bindSegmented('setting-pool', (v) => { state.settings.pool = v; });
    bindSegmented('setting-timer', (v) => { state.settings.timer = parseInt(v, 10); });
    bindSegmented('setting-rush', (v) => { state.settings.rush = parseInt(v, 10); });
    bindSegmented('setting-hints', (v) => { state.settings.hints = parseInt(v, 10); });

    renderRosterGrid();

    $('btn-toggle-roster').addEventListener('click', () => {
      $('roster-drawer').classList.toggle('hidden');
    });

    document.querySelectorAll('.roster-quick-btns .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('.roster-quick-btns .chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        const p = chip.dataset.preset;
        if (p === 'all') state.settings.roster = window.SF6_ROSTER.map((c) => c.id);
        else if (p === 'base') state.settings.roster = window.SF6_ROSTER.filter((c) => c.season === 'BASE').map((c) => c.id);
        else if (p === 'y1') state.settings.roster = window.SF6_ROSTER.filter((c) => c.season === 'YEAR 1').map((c) => c.id);
        else if (p === 'y2') state.settings.roster = window.SF6_ROSTER.filter((c) => c.season === 'YEAR 2').map((c) => c.id);
        else if (p === 'y3') state.settings.roster = window.SF6_ROSTER.filter((c) => c.season === 'YEAR 3').map((c) => c.id);
        else if (p === 'y4') state.settings.roster = window.SF6_ROSTER.filter((c) => c.season === 'YEAR 4').map((c) => c.id);
        else if (p === 'none') state.settings.roster = [];
        renderRosterGrid();
      });
    });

    // Solo Start
    $('btn-start-solo').addEventListener('click', () => {
      if (state.settings.roster.length === 0) {
        alert('Select at least 1 character in the Roster Filter!');
        return;
      }
      state.isHost = true;
      beginMatch('solo');
    });

    // Host Room
    $('btn-create-room').addEventListener('click', () => {
      if (state.settings.roster.length === 0) {
        alert('Select at least 1 character in the Roster Filter!');
        return;
      }
      state.isHost = true;
      state.phase = 'waiting';
      $('room-code-display').textContent = '....';
      $('waiting-status').innerHTML = '<span class="spinner"></span> Creating room...';
      $('waiting-rules-summary').textContent = `${state.settings.hp.toLocaleString()} HP • ${state.settings.roster.length} Characters • ${state.settings.timer ? state.settings.timer + 's Timer' : 'No Timer'}`;
      showScreen('waiting');

      net.createRoom(
        (code) => {
          $('room-code-display').textContent = code;
          $('waiting-status').innerHTML = '<span class="spinner"></span> Waiting for your friend to join...';
        },
        (err) => {
          $('waiting-status').textContent = `Error: ${err}`;
        }
      );
    });

    $('btn-copy-code').addEventListener('click', () => {
      if (!net.roomCode) return;
      navigator.clipboard.writeText(net.roomCode).then(() => {
        $('btn-copy-code').textContent = '✅ Copied!';
        setTimeout(() => { $('btn-copy-code').textContent = '📋 Copy Code'; }, 1600);
      });
    });

    $('btn-copy-link').addEventListener('click', () => {
      if (!net.roomCode) return;
      const base = window.location.href.split('?')[0];
      const url = `${base}?room=${net.roomCode}`;
      navigator.clipboard.writeText(url).then(() => {
        $('btn-copy-link').textContent = '✅ Link Copied!';
        setTimeout(() => { $('btn-copy-link').textContent = '🔗 Copy Invite Link'; }, 1600);
      });
    });

    $('btn-cancel-room').addEventListener('click', returnToLobby);

    // Join Room
    $('btn-join-room').addEventListener('click', () => {
      const code = $('join-code-input').value.trim().toUpperCase();
      $('join-status').textContent = 'Connecting...';
      state.isHost = false;
      net.joinRoom(
        code,
        () => {
          $('join-status').textContent = 'Connected! Starting duel...';
        },
        (err) => {
          $('join-status').textContent = err;
        },
        (statusText) => {
          $('join-status').textContent = statusText;
        }
      );
    });

    $('join-code-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') $('btn-join-room').click();
    });

    // Guess Controls
    $('guess-slider').addEventListener('input', (e) => {
      if (!state.myLocked) setGuessValue(parseInt(e.target.value, 10));
    });

    document.querySelectorAll('.nudge-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.myLocked) return;
        if (btn.dataset.set !== undefined) setGuessValue(parseInt(btn.dataset.set, 10));
        else setGuessValue(state.myGuess + parseInt(btn.dataset.delta, 10));
      });
    });

    document.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.myLocked) return;
        setGuessValue(parseInt(btn.dataset.set, 10));
      });
    });

    $('btn-lock-guess').addEventListener('click', lockInMyGuess);
    $('btn-next-round').addEventListener('click', clickNextRound);

    // Emotes
    document.querySelectorAll('.emote-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const text = btn.dataset.emote;
        net.send({ type: 'EMOTE', text });
        showEmoteToast(`You: ${text}`);
      });
    });

    // Stage Controls
    $('btn-view-ingame').addEventListener('click', () => applyStageView('ingame'));
    $('btn-view-hitbox').addEventListener('click', () => applyStageView('hitbox'));
    $('btn-view-sim').addEventListener('click', () => applyStageView('sim'));
    $('btn-replay-anim').addEventListener('click', () => visualizer.replay());
    $('btn-slowmo').addEventListener('click', (e) => {
      const active = !e.target.classList.contains('active');
      e.target.classList.toggle('active', active);
      visualizer.setSlowMo(active);
    });

    // Game Over Controls
    $('btn-rematch').addEventListener('click', () => {
      if (state.mode === 'solo') {
        beginMatch('solo');
      } else {
        if (state.isHost) startOnlineMatchAsHost();
        else net.send({ type: 'REMATCH_ASK' });
      }
    });

    $('btn-back-lobby').addEventListener('click', returnToLobby);
    $('btn-home').addEventListener('click', () => {
      if (state.phase === 'guess' || state.phase === 'reveal') {
        if (!confirm('Leave current duel and return to lobby?')) return;
      }
      returnToLobby();
    });

    // Sound Toggle
    $('btn-sound').addEventListener('click', () => {
      Sound.enabled = !Sound.enabled;
      $('sound-icon').textContent = Sound.enabled ? '🔊' : '🔇';
    });

    // Codex Modal
    $('btn-codex').addEventListener('click', openCodex);
    $('btn-open-codex-home').addEventListener('click', openCodex);
    $('btn-close-codex').addEventListener('click', () => $('codex-modal').classList.add('hidden'));
    $('codex-modal').addEventListener('click', (e) => {
      if (e.target === $('codex-modal')) $('codex-modal').classList.add('hidden');
    });
    $('codex-search').addEventListener('input', renderCodexMoves);
    $('codex-filter-adv').addEventListener('change', renderCodexMoves);

    // Keyboard shortcuts during duel
    document.addEventListener('keydown', (e) => {
      if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'SELECT')) return;
      if (!$('codex-modal').classList.contains('hidden')) {
        if (e.key === 'Escape') $('codex-modal').classList.add('hidden');
        return;
      }
      if (state.phase === 'guess' && !state.myLocked) {
        const step = e.shiftKey ? 5 : 1;
        if (e.key === 'ArrowLeft' || e.key === 'a') {
          e.preventDefault();
          setGuessValue(state.myGuess - step);
        } else if (e.key === 'ArrowRight' || e.key === 'd') {
          e.preventDefault();
          setGuessValue(state.myGuess + step);
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          lockInMyGuess();
        }
      } else if (state.phase === 'reveal') {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (!$('btn-next-round').disabled) clickNextRound();
        }
      }
    });

    // Auto-fill ?room=XXXX from invite URL
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam) {
      $('join-code-input').value = roomParam.toUpperCase();
      $('join-status').textContent = `Invite detected for room ${roomParam.toUpperCase()} — click JOIN!`;
    }
  }

  init();
})();
