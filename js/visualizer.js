/* ==========================================================================
   SF6 FRAME DUEL — Interactive Move Visualizer (Canvas) & SF6 Frame Meter
   ========================================================================== */

class MoveVisualizer {
  constructor(canvasId, phasePillId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
    this.phasePill = document.getElementById(phasePillId);
    this.move = null;
    this.revealed = false;
    this.slowMo = false;
    this.frame = 0;
    this.totalFrames = 60;
    this.rafId = null;
    this.lastTs = 0;
    this.sparks = [];
    this.loopPause = 0;
  }

  setMove(move, revealed = false) {
    this.move = move;
    this.revealed = revealed;
    this.frame = 0;
    this.loopPause = 0;
    this.sparks = [];

    // Compute animation timeline
    // During guess phase, normalize recovery visual slightly so timing alone doesn't trivially give away exact frames
    const startup = Math.max(5, Math.min(30, move.startup));
    const active = Math.max(3, Math.min(18, move.active));
    const visualRec = revealed
      ? Math.max(10, Math.min(44, move.recovery))
      : Math.max(14, Math.min(28, Math.round(move.recovery * 0.75)));
    this.startupF = startup;
    this.activeF = active;
    this.recoveryF = visualRec;
    // Blockstun = (active - 1) + recovery + onBlock
    this.blockstunF = revealed
      ? Math.max(8, (active - 1) + move.recovery + move.onBlock)
      : visualRec;

    this.totalFrames = startup + Math.max(active + visualRec, active + (revealed ? this.blockstunF : visualRec)) + 16;

    if (!this.rafId) {
      this.lastTs = performance.now();
      this.rafId = requestAnimationFrame((ts) => this.tick(ts));
    }
  }

  replay() {
    this.frame = 0;
    this.loopPause = 0;
    this.sparks = [];
  }

  setSlowMo(enabled) {
    this.slowMo = enabled;
  }

  setRevealed(revealed) {
    if (this.move) {
      this.setMove(this.move, revealed);
    }
  }

  tick(ts) {
    const dt = Math.min(50, ts - this.lastTs);
    this.lastTs = ts;

    // 60fps base, 0.45x in slow-mo
    const step = (dt / 16.67) * (this.slowMo ? 0.42 : 0.85);
    this.frame += step;

    if (this.frame >= this.totalFrames) {
      this.frame = 0;
      this.sparks = [];
    }

    if (this.ctx && this.move) {
      this.draw();
    }

    this.rafId = requestAnimationFrame((t) => this.tick(t));
  }

  spawnSparks(x, y, color) {
    if (this.sparks.length > 26) return;
    for (let i = 0; i < 6; i++) {
      const ang = (Math.random() - 0.5) * Math.PI * 1.4;
      const spd = 2.5 + Math.random() * 5.5;
      this.sparks.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 1.2,
        life: 1,
        color
      });
    }
  }

  draw() {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const m = this.move;
    const f = this.frame;

    ctx.clearRect(0, 0, W, H);

    // 1. SF6 Training Room Background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#0a0f1c');
    bgGrad.addColorStop(0.72, '#101829');
    bgGrad.addColorStop(1, '#090d16');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    const floorY = 242;

    // Perspective Grid Wall
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, floorY);
      ctx.stroke();
    }
    for (let y = 0; y <= floorY; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // Floor Horizon & Perspective Lines
    ctx.fillStyle = '#0c1220';
    ctx.fillRect(0, floorY, W, H - floorY);
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, floorY);
    ctx.lineTo(W, floorY);
    ctx.stroke();

    // Floor perspective ticks
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = 1;
    for (let i = -6; i <= 6; i++) {
      const topX = W / 2 + i * 60;
      const botX = W / 2 + i * 110;
      ctx.beginPath();
      ctx.moveTo(topX, floorY);
      ctx.lineTo(botX, H);
      ctx.stroke();
    }

    // Subtle character glow behind attacker
    const charGlow = ctx.createRadialGradient(250, 175, 10, 250, 175, 160);
    charGlow.addColorStop(0, this.hexToRgba(m.charColor || '#00e5ff', 0.2));
    charGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = charGlow;
    ctx.fillRect(0, 0, W, H);

    // 2. Determine Phase
    const sF = this.startupF;
    const aF = this.activeF;
    const endActive = sF + aF;
    const endRec = endActive + this.recoveryF;
    const endBlock = sF + this.blockstunF;

    let phase = 'IDLE';
    let phaseProgress = 0;
    if (f < sF) {
      phase = 'STARTUP';
      phaseProgress = f / sF;
    } else if (f < endActive) {
      phase = 'ACTIVE';
      phaseProgress = (f - sF) / aF;
    } else if (f < endRec) {
      phase = 'RECOVERY';
      phaseProgress = (f - endActive) / this.recoveryF;
    } else {
      phase = 'DONE';
      phaseProgress = 1;
    }

    const defenderBlocking = f >= sF && f < endBlock;
    const blockPush = defenderBlocking ? Math.min(26, (f - sF) * 2.4) : (f >= endBlock ? 26 : 0);

    // Update phase pill only when canvas sim is visible
    if (this.phasePill && this.canvas && !this.canvas.classList.contains('hidden')) {
      if (this.revealed) {
        const advText = window.formatFrames(m.onBlock);
        this.phasePill.textContent = `${phase} • ${advText} ON BLOCK`;
      } else {
        this.phasePill.textContent = `FRAME SIM • ${phase}`;
      }
    }

    // 3. Fighter Coordinates & Animation Offsets
    let attX = 275;
    let attY = floorY;
    let defX = 435 + blockPush;
    let defY = floorY;

    // Move-specific displacement
    const anim = m.anim || 'mid_strike';
    if (anim === 'rush' || anim === 'slide') {
      const rushT = phase === 'STARTUP' ? phaseProgress * 0.4 : (phase === 'ACTIVE' ? 1 : Math.max(0.5, 1 - phaseProgress * 0.5));
      attX = 225 + rushT * 105;
    } else if (anim === 'dp') {
      if (phase === 'ACTIVE') {
        attY = floorY - Math.sin(phaseProgress * Math.PI * 0.85) * 95;
        attX = 290 + phaseProgress * 45;
      } else if (phase === 'RECOVERY') {
        attY = floorY - Math.max(0, (1 - phaseProgress * 1.4)) * 75;
        attX = 335 - phaseProgress * 25;
      }
    } else if (anim === 'air_slam') {
      if (phase === 'STARTUP') {
        attY = floorY - Math.sin(phaseProgress * Math.PI * 0.9) * 75;
        attX = 215 + phaseProgress * 105;
      } else if (phase === 'ACTIVE') {
        attY = floorY - (1 - phaseProgress) * 22;
        attX = 320 + phaseProgress * 25;
      } else {
        attX = 340;
      }
    } else if (anim === 'fireball') {
      attX = 220;
      defX = 475 + blockPush * 0.6;
    } else if (anim === 'spin') {
      const spinT = phase === 'STARTUP' ? phaseProgress * 0.3 : (phase === 'ACTIVE' ? 0.3 + phaseProgress * 0.7 : 1);
      attX = 235 + spinT * 90;
    } else if (anim === 'whip') {
      attX = 230;
      defX = 465 + blockPush * 0.7;
    }

    // 4. Draw Floor Shadows
    this.drawShadow(ctx, attX, floorY, 44);
    this.drawShadow(ctx, defX, floorY, 40);

    // 5. Draw Defender (Blocking or Neutral)
    const crouchBlock = m.hit === 'Low';
    const defRecoveredFirst = this.revealed && f >= endBlock && f < endRec && m.onBlock < 0;
    this.drawFighter(ctx, {
      x: defX,
      y: defY,
      facing: -1,
      color: '#475569',
      accent: defRecoveredFirst ? '#22e58b' : '#38bdf8',
      pose: defenderBlocking ? (crouchBlock ? 'block_low' : 'block_high') : 'idle',
      phase,
      phaseProgress,
      label: defRecoveredFirst ? 'CAN PUNISH!' : (defenderBlocking ? 'BLOCK' : 'DEFENDER')
    });

    // 6. Draw Attacker
    const attRecoveredFirst = this.revealed && f >= endRec && f < endBlock && m.onBlock > 0;
    this.drawFighter(ctx, {
      x: attX,
      y: attY,
      facing: 1,
      color: m.charColor || '#ff2a6d',
      accent: attRecoveredFirst ? '#22e58b' : (phase === 'STARTUP' ? '#00e5ff' : (phase === 'ACTIVE' ? '#ff2a55' : '#94a3b8')),
      pose: anim,
      phase,
      phaseProgress,
      label: attRecoveredFirst ? 'PLUS! STILL TURN' : m.charName.toUpperCase()
    });

    // 7. Draw Hitbox / Projectile / Block Shield FX
    const hitY = m.hit === 'Low' ? floorY - 26 : (m.hit === 'Overhead' ? floorY - 102 : floorY - 72);
    const hitX = defX - 24;

    if (anim === 'fireball' && f >= sF * 0.7 && f < endActive + 12) {
      const projT = Math.min(1, Math.max(0, (f - sF * 0.7) / (aF + 6)));
      const px = attX + 55 + projT * (hitX - (attX + 55));
      this.drawFireball(ctx, px, hitY, m.charColor || '#00e5ff');
    }

    if (phase === 'ACTIVE') {
      // Translucent SF6 Red Hitbox
      ctx.save();
      ctx.fillStyle = 'rgba(255, 42, 85, 0.28)';
      ctx.strokeStyle = '#ff2a55';
      ctx.lineWidth = 2;
      const boxW = anim === 'whip' ? 140 : (anim === 'sweep' || anim === 'slide' ? 95 : 74);
      const boxH = anim === 'dp' ? 88 : (m.hit === 'Low' ? 32 : 46);
      const bx = hitX - boxW + 18;
      const by = hitY - boxH / 2;
      ctx.fillRect(bx, by, boxW, boxH);
      ctx.strokeRect(bx, by, boxW, boxH);
      ctx.restore();

      // Blue Block Shield & Sparks
      this.drawBlockShield(ctx, hitX + 4, hitY, m.hit === 'Low');
      if (Math.random() < 0.65) {
        this.spawnSparks(hitX + 4, hitY, '#00e5ff');
      }
    }

    // 8. Draw Sparks
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.x += s.vx;
      s.y += s.vy;
      s.life -= 0.06;
      if (s.life <= 0) {
        this.sparks.splice(i, 1);
        continue;
      }
      ctx.save();
      ctx.globalAlpha = s.life;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, 2.8 * s.life, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 9. Bottom Mini Timeline Progress Bar
    const barW = W - 40;
    const barX = 20;
    const barY = H - 16;
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(barX, barY, barW, 5);
    const prog = Math.min(1, f / this.totalFrames);
    ctx.fillStyle = phase === 'STARTUP' ? '#00e5ff' : (phase === 'ACTIVE' ? '#ff2a55' : '#2979ff');
    ctx.fillRect(barX, barY, barW * prog, 5);
  }

  drawShadow(ctx, x, y, r) {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.beginPath();
    ctx.ellipse(x, y + 4, r, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawFireball(ctx, x, y, color) {
    ctx.save();
    const g = ctx.createRadialGradient(x, y, 4, x, y, 30);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.35, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawBlockShield(ctx, x, y, isLow) {
    ctx.save();
    ctx.strokeStyle = '#00e5ff';
    ctx.lineWidth = 4;
    ctx.shadowColor = '#00e5ff';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(x, y, isLow ? 26 : 34, -Math.PI * 0.45, Math.PI * 0.45);
    ctx.stroke();
    ctx.restore();
  }

  drawFighter(ctx, cfg) {
    const { x, y, facing, color, accent, pose, phase, phaseProgress, label } = cfg;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(facing, 1);

    const isCrouch = pose === 'block_low' || pose === 'low_kick' || pose === 'sweep' || pose === 'slide';
    const hipY = isCrouch ? -36 : -58;
    const shoulderY = isCrouch ? -70 : -104;
    const headY = shoulderY - 18;

    // Default joint angles/positions
    let torsoLean = 0;
    let frontHand = { x: 24, y: shoulderY + 14 };
    let backHand = { x: -16, y: shoulderY + 18 };
    let frontFoot = { x: 20, y: 0 };
    let backFoot = { x: -22, y: 0 };

    const strikeExtend = phase === 'ACTIVE' ? 1 : (phase === 'STARTUP' ? -0.35 * phaseProgress : Math.max(0, 1 - phaseProgress * 1.3));

    if (pose === 'block_high') {
      torsoLean = -8;
      frontHand = { x: 18, y: shoulderY - 6 };
      backHand = { x: 10, y: shoulderY + 4 };
    } else if (pose === 'block_low') {
      torsoLean = -6;
      frontHand = { x: 18, y: shoulderY + 4 };
      backHand = { x: 10, y: shoulderY + 12 };
    } else if (pose === 'mid_strike' || pose === 'heavy_punch' || pose === 'jab') {
      const reach = pose === 'heavy_punch' ? 76 : 60;
      torsoLean = strikeExtend * 14;
      frontHand = { x: 16 + strikeExtend * reach, y: shoulderY + 8 };
      backHand = { x: -18 - strikeExtend * 8, y: shoulderY + 16 };
    } else if (pose === 'low_kick' || pose === 'sweep' || pose === 'slide') {
      const reach = pose === 'low_kick' ? 68 : 88;
      torsoLean = -12 * strikeExtend;
      frontFoot = { x: 18 + strikeExtend * reach, y: -6 };
      backFoot = { x: -24, y: 0 };
      frontHand = { x: -12, y: hipY + 8 };
    } else if (pose === 'overhead') {
      const arc = phase === 'STARTUP' ? -36 * phaseProgress : (phase === 'ACTIVE' ? 14 : 20);
      torsoLean = strikeExtend * 18;
      frontHand = { x: 18 + strikeExtend * 58, y: shoulderY + arc };
      backHand = { x: 10 + strikeExtend * 42, y: shoulderY + arc - 8 };
    } else if (pose === 'dp') {
      torsoLean = 8;
      frontHand = { x: 22, y: shoulderY - 46 * Math.max(0, strikeExtend) };
      frontFoot = { x: 18, y: -24 * Math.max(0, strikeExtend) };
    } else if (pose === 'fireball') {
      torsoLean = strikeExtend * 12;
      frontHand = { x: 20 + strikeExtend * 38, y: shoulderY + 12 };
      backHand = { x: 14 + strikeExtend * 32, y: shoulderY + 20 };
    } else if (pose === 'rush' || pose === 'air_slam') {
      torsoLean = 20 * Math.max(0.2, strikeExtend);
      frontHand = { x: 22 + strikeExtend * 58, y: shoulderY + 6 };
      frontFoot = { x: 28, y: -14 * Math.max(0, strikeExtend) };
    } else if (pose === 'spin' || pose === 'lariat') {
      const spinX = Math.cos(phaseProgress * Math.PI * 6) * 56;
      frontHand = { x: spinX, y: shoulderY + 8 };
      backHand = { x: -spinX, y: shoulderY + 8 };
      if (pose === 'spin') {
        frontFoot = { x: Math.sin(phaseProgress * Math.PI * 6) * 52, y: -38 };
      }
    } else if (pose === 'whip') {
      torsoLean = strikeExtend * 14;
      frontHand = { x: 20 + strikeExtend * 125, y: shoulderY + 10 };
    }

    // Aura ring if active or advantage highlight
    if (accent === '#22e58b') {
      ctx.strokeStyle = 'rgba(34, 229, 139, 0.75)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, hipY - 12, 54, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Draw Limbs
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Back leg
    ctx.strokeStyle = this.shadeColor(color, -30);
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.moveTo(0, hipY);
    ctx.lineTo(backFoot.x * 0.6, hipY * 0.45);
    ctx.lineTo(backFoot.x, backFoot.y);
    ctx.stroke();

    // Front leg
    ctx.strokeStyle = color;
    ctx.lineWidth = 13;
    ctx.beginPath();
    ctx.moveTo(0, hipY);
    ctx.lineTo(frontFoot.x * 0.55, (hipY + frontFoot.y) * 0.5);
    ctx.lineTo(frontFoot.x, frontFoot.y);
    ctx.stroke();

    // Torso
    ctx.strokeStyle = color;
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(0, hipY);
    ctx.lineTo(torsoLean, shoulderY);
    ctx.stroke();

    // Back arm
    ctx.strokeStyle = this.shadeColor(color, -25);
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(torsoLean, shoulderY + 4);
    ctx.lineTo(backHand.x, backHand.y);
    ctx.stroke();

    // Front attacking arm
    ctx.strokeStyle = phase === 'ACTIVE' ? '#fff' : color;
    ctx.shadowColor = phase === 'ACTIVE' ? accent : 'transparent';
    ctx.shadowBlur = phase === 'ACTIVE' ? 14 : 0;
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(torsoLean, shoulderY + 4);
    ctx.lineTo(frontHand.x, frontHand.y);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Head
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(torsoLean + 3, headY, 13, 0, Math.PI * 2);
    ctx.fill();

    // Headband / Visor accent
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(torsoLean - 9, headY - 3);
    ctx.lineTo(torsoLean + 15, headY - 3);
    ctx.stroke();

    ctx.restore();

    // Label below feet
    if (label) {
      ctx.save();
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = accent === '#22e58b' ? '#22e58b' : 'rgba(255,255,255,0.65)';
      ctx.fillText(label, x, y + 22);
      ctx.restore();
    }
  }

  hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    const num = parseInt(clean, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r},${g},${b},${alpha})`;
  }

  shadeColor(hex, percent) {
    const clean = hex.replace('#', '');
    const num = parseInt(clean, 16);
    const r = Math.max(0, Math.min(255, ((num >> 16) & 255) + percent));
    const g = Math.max(0, Math.min(255, ((num >> 8) & 255) + percent));
    const b = Math.max(0, Math.min(255, (num & 255) + percent));
    return `rgb(${r},${g},${b})`;
  }
}

/* ==================== SF6 TRAINING-MODE FRAME METER RENDERER ==================== */
window.renderSF6FrameMeter = function (containerEl, move) {
  if (!containerEl || !move) return;

  const startup = move.startup;
  const active = move.active;
  const recovery = move.recovery;
  // Blockstun frames starting on first active frame
  const blockstun = Math.max(4, (active - 1) + recovery + move.onBlock);

  const attackerEnd = startup + active + recovery;
  const defenderEnd = startup + blockstun;
  const maxFrames = Math.min(64, Math.max(attackerEnd, defenderEnd) + 2);

  // Compress scale if total frames > 56 (e.g. huge DPs)
  const totalReal = Math.max(attackerEnd, defenderEnd);
  const scale = totalReal > 56 ? 56 / totalReal : 1;
  const cellsCount = Math.min(56, Math.ceil(totalReal * scale) + 1);

  const makeRow = (label, getCellClass) => {
    let html = `<div class="fm-row"><span class="fm-row-label">${label}</span><div class="fm-cells">`;
    for (let i = 0; i < cellsCount; i++) {
      const f = Math.floor(i / scale) + 1;
      const cls = getCellClass(f);
      html += `<span class="fm-cell ${cls}" title="Frame ${f}"></span>`;
    }
    html += `</div></div>`;
    return html;
  };

  const attRow = makeRow('ATK', (f) => {
    if (f <= startup) return 'start';
    if (f <= startup + active) return 'act';
    if (f <= attackerEnd) {
      // Highlight minus frames where defender already recovered
      if (move.onBlock < 0 && f > defenderEnd) return 'adv-minus';
      return 'rec';
    }
    return '';
  });

  const defRow = makeRow('DEF', (f) => {
    if (f > startup && f <= defenderEnd) {
      // Highlight plus frames where attacker already recovered
      if (move.onBlock > 0 && f > attackerEnd) return 'adv-plus';
      return 'blk';
    }
    return '';
  });

  containerEl.innerHTML = attRow + defRow;
};

window.MoveVisualizer = MoveVisualizer;
