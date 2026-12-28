// BUTTON & BRUSH — an original top-down curling game.
// You (teal, the Frostwick Otters) vs the Coral Comets over 4 ends, 4 stones
// each per end. Aim with the mouse, set curl (Q/E), hold+release to throw,
// then sweep (hold Space / mouse) to carry the stone farther and straighter.
// Closest stone to the button scores; only one team scores per end; the
// scoring team gives up the hammer (last stone) next end. All art and sound
// are generated in code; no libraries, no network.
const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const statusEl = document.getElementById('status');
const W = 1280, H = 480;
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';
let seed = (parseInt(params.get('seed') || '7', 10) || 7) >>> 0;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
}
addEventListener('resize', resize); resize();

// ---- sheet geometry (logical 1280x480, sheet runs left hack -> right house)
const SHEET = { x: 36, y: 74, w: 1208, h: 372 };
const HACK = { x: 128, y: 260 };
const HOUSE = { x: 1072, y: 260, r: 118 };
const HOG_X = 806, BACK_X = 1218, STONE_R = 16;
const TEAMS = [
  { name: 'YOU · OTTERS', short: 'YOU', color: '#12b5a5', dark: '#0a6e64', light: '#8ff0e2' },
  { name: 'CORAL COMETS', short: 'CPU', color: '#ff6b57', dark: '#b23a2a', light: '#ffc4b8' },
];
const ENDS = 4, STONES_PER_END = 4;

let state = 'title'; // title | aim | sliding | oppwait | endscore | matchend
let help = false, paused = false, muted = false;
let end = 1, hammer = 0; // team with last stone
let scores = [0, 0], endScores = [[], []];
let stones = []; // {x,y,vx,vy,team,spin,moving,dead,trail:[]}
let thrown = [0, 0]; // per end
let turn = 0;
let aimAngle = 0, curl = 1; // curl -2..2
let power = 0, charging = false, chargeDir = 1;
let sweeping = false, brushTrail = []; // {x,y,life,team}
let message = '', messageT = 0, oppTimer = 0, endTimer = 0, lastEndText = '';
let mouse = { x: HOUSE.x, y: HOUSE.y, down: false };
let time = 0, shake = 0;
let audio = null;

function say(t) { statusEl.textContent = t; }
function setMessage(t, dur = 2.6) { message = t; messageT = dur; say(t); }
function ensureAudio() {
  if (!audio && !muted) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; } }
  if (audio && audio.state === 'suspended') audio.resume();
}
function tone(f, d = 0.12, type = 'sine', g = 0.05, slide = 0) {
  if (muted || !audio) return;
  const o = audio.createOscillator(), gn = audio.createGain(), t = audio.currentTime;
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, f + slide), t + d);
  gn.gain.setValueAtTime(g, t); gn.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(gn).connect(audio.destination); o.start(t); o.stop(t + d);
}
function clack(v = 1) { tone(180 + v * 120, 0.07, 'triangle', Math.min(0.12, 0.04 + v * 0.05), -90); }
function chime(win) { [523, 659, 784, win ? 1047 : 587].forEach((f, i) => setTimeout(() => tone(f, 0.22, 'sine', 0.05), i * 110)); }

function firstThrower() { return 1 - hammer; }
function resetMatch() {
  end = 1; hammer = 0; scores = [0, 0]; endScores = [[], []];
  resetEnd();
}
function resetEnd() {
  stones = []; thrown = [0, 0]; brushTrail = [];
  turn = firstThrower(); aimAngle = 0; curl = 1; power = 0; charging = false;
  state = turn === 0 ? 'aim' : 'oppwait'; oppTimer = 1.4;
  setMessage(`End ${end} of ${ENDS} — ${TEAMS[hammer].short} has the hammer (last stone). ${turn === 0 ? 'Your throw.' : 'Comets throw first.'}`, 3.2);
}
function stonesLeft(team) { return STONES_PER_END - thrown[team]; }
function liveStones() { return stones.filter(s => !s.dead); }
function movingStone() { return stones.find(s => s.moving && !s.dead); }

function throwStone(team, angle, pow, spin) {
  const speed = 200 + pow * 430; // px/s — calibrated: 62% draw rests at the button
  const s = {
    x: HACK.x, y: HACK.y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
    team, spin, moving: true, dead: false, trail: [], swept: 0,
  };
  stones.push(s); thrown[team]++;
  state = 'sliding'; charging = false; power = 0;
  tone(320, 0.18, 'sine', 0.04, 160);
  return s;
}
function playerThrow() {
  if (state !== 'aim') return;
  throwStone(0, aimAngle, Math.max(0.08, power), curl);
  setMessage('Stone away! Hold SPACE / mouse to sweep — sweeping carries it farther and straighter.', 2.4);
}

// Opponent: draw to the button, or take out / guard when you sit shot.
function opponentPlan() {
  const mine = liveStones().filter(s => s.team === 1 && dist(s, HOUSE) < HOUSE.r + STONE_R);
  const yours = liveStones().filter(s => s.team === 0 && dist(s, HOUSE) < HOUSE.r + STONE_R)
    .sort((a, b) => dist(a, HOUSE) - dist(b, HOUSE));
  const myBest = mine.length ? Math.min(...mine.map(s => dist(s, HOUSE))) : 1e9;
  let tx = HOUSE.x, ty = HOUSE.y, pow = 0.62, spin = rnd() < 0.5 ? -1 : 1, kind = 'draw';
  if (yours.length && dist(yours[0], HOUSE) < myBest && rnd() < 0.78) {
    tx = yours[0].x; ty = yours[0].y; pow = 0.86; kind = 'takeout';
  } else if (mine.length && myBest < 46 && rnd() < 0.6) {
    tx = HOUSE.x - 150; ty = HOUSE.y + (rnd() - 0.5) * 60; pow = 0.51; kind = 'guard';
  }
  // Compensate for curl drift, then add human-ish error.
  const baseAngle = Math.atan2(ty - HACK.y, tx - HACK.x);
  const angle = baseAngle - spin * 0.028 + (rnd() - 0.5) * 0.022;
  pow = Math.max(0.2, Math.min(0.97, pow + (rnd() - 0.5) * 0.07));
  return { angle, pow, spin, kind };
}
function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

function stepPhysics(dt) {
  const s = movingStone();
  // brush trail fades
  for (const b of brushTrail) b.life -= dt;
  brushTrail = brushTrail.filter(b => b.life > 0);
  if (!s) return;
  const speed = Math.hypot(s.vx, s.vy);
  if (speed > 0) {
    const ux = s.vx / speed, uy = s.vy / speed;
    const sweepNow = sweeping && speed > 30;
    // friction: sweeping polishes the ice -> less drag, less curl
    const friction = sweepNow ? 66 : 115;
    // curl: lateral bend grows as the stone slows (the heart of curling)
    const curlAccel = s.spin * 26 * (1 - Math.min(1, speed / 700)) * (sweepNow ? 0.35 : 1);
    s.vx += (-uy * curlAccel - ux * friction) * dt;
    s.vy += (ux * curlAccel - uy * friction) * dt;
    if (sweepNow) {
      s.swept += dt;
      brushTrail.push({ x: s.x + ux * 34, y: s.y + uy * 34, life: 1.5, team: s.team, w: 30 + rnd() * 14 });
      if (brushTrail.length > 260) brushTrail.splice(0, brushTrail.length - 260);
      if (rnd() < 0.25) tone(900 + rnd() * 500, 0.03, 'sine', 0.008);
    }
    s.trail.push({ x: s.x, y: s.y });
    if (s.trail.length > 90) s.trail.shift();
  }
  s.x += s.vx * dt; s.y += s.vy * dt;
  // side boards
  if (s.y < SHEET.y + STONE_R) { s.y = SHEET.y + STONE_R; s.vy = Math.abs(s.vy) * 0.55; clack(0.4); }
  if (s.y > SHEET.y + SHEET.h - STONE_R) { s.y = SHEET.y + SHEET.h - STONE_R; s.vy = -Math.abs(s.vy) * 0.55; clack(0.4); }
  // collisions with resting stones (equal mass, elastic-ish) — takeouts & raises
  for (const o of stones) {
    if (o === s || o.dead) continue;
    const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy), min = STONE_R * 2;
    if (d > 0.001 && d < min) {
      const nx = dx / d, ny = dy / d;
      const overlap = (min - d) / 2;
      s.x -= nx * overlap; s.y -= ny * overlap; o.x += nx * overlap; o.y += ny * overlap;
      const rvx = o.vx - s.vx, rvy = o.vy - s.vy;
      const rel = rvx * nx + rvy * ny;
      if (rel < 0) {
        const impulse = -(1 + 0.92) * rel / 2;
        s.vx -= impulse * nx; s.vy -= impulse * ny;
        o.vx += impulse * nx; o.vy += impulse * ny;
        o.moving = true; o.spin = s.spin * 0.4;
        clack(Math.min(1, Math.abs(rel) / 420)); shake = Math.min(4, Math.abs(rel) / 140);
        setMessage(Math.abs(rel) > 300 ? 'CRACK! A takeout!' : 'Stone on stone — a raise!', 1.6);
      }
    }
  }
  // settle every moving stone
  let anyMoving = false;
  for (const st of stones) {
    if (st.dead || !st.moving) continue;
    if (st !== s) { // knocked stone: simple friction slide
      const sp = Math.hypot(st.vx, st.vy);
      if (sp > 0) {
        const dec = Math.min(sp, 150 * dt);
        st.vx -= st.vx / sp * dec; st.vy -= st.vy / sp * dec;
        st.x += st.vx * dt; st.y += st.vy * dt;
        if (st.y < SHEET.y + STONE_R) { st.y = SHEET.y + STONE_R; st.vy = Math.abs(st.vy) * 0.5; }
        if (st.y > SHEET.y + SHEET.h - STONE_R) { st.y = SHEET.y + SHEET.h - STONE_R; st.vy = -Math.abs(st.vy) * 0.5; }
      }
    }
    if (st.x > BACK_X + 26 || st.x < SHEET.x - 10) { st.dead = true; st.moving = false; setMessage('Through the house and out the back — stone removed.', 2); continue; }
    if (Math.hypot(st.vx, st.vy) < 9) { st.vx = 0; st.vy = 0; st.moving = false; }
    else anyMoving = true;
  }
  if (!anyMoving && state === 'sliding') finishThrow();
}
function finishThrow() {
  // hog-line rule: a stone stopping short of the hog line (and not in play
  // as a guard beyond it) is removed — guards must cross the hog line.
  for (const st of stones) {
    if (!st.dead && st.x < HOG_X && thrown[st.team] > 0 && st.x > HACK.x + 40 && !st.counted) {
      // only the just-thrown stone is judged; earlier guards already crossed
    }
  }
  const just = stones[stones.length - 1];
  if (just && !just.dead && just.x < HOG_X) {
    just.dead = true;
    setMessage('Short of the hog line — stone removed. Throw it with more weight!', 2.6);
  }
  for (const st of stones) st.counted = true;
  sweeping = false;
  if (thrown[0] >= STONES_PER_END && thrown[1] >= STONES_PER_END) return scoreEnd();
  turn = 1 - turn;
  if (stonesLeft(turn) <= 0) turn = 1 - turn;
  if (turn === 0) { state = 'aim'; aimAngle = Math.atan2(HOUSE.y - HACK.y, HOUSE.x - HACK.x); setMessage(`Your throw — ${stonesLeft(0)} stone${stonesLeft(0) === 1 ? '' : 's'} left this end.`, 2.2); }
  else { state = 'oppwait'; oppTimer = 1.15; setMessage('Comets to throw…', 1.4); }
}
function scoreEnd() {
  const inHouse = liveStones().filter(s => dist(s, HOUSE) <= HOUSE.r + STONE_R * 0.4)
    .sort((a, b) => dist(a, HOUSE) - dist(b, HOUSE));
  let pts = [0, 0], winner = -1;
  if (inHouse.length) {
    winner = inHouse[0].team;
    const oppBest = inHouse.find(s => s.team !== winner);
    const limit = oppBest ? dist(oppBest, HOUSE) : 1e9;
    pts[winner] = inHouse.filter(s => s.team === winner && dist(s, HOUSE) < limit).length;
  }
  scores[0] += pts[0]; scores[1] += pts[1];
  endScores[0].push(pts[0]); endScores[1].push(pts[1]);
  lastEndText = winner < 0
    ? `End ${end}: blank end — nobody scores. Hammer stays with ${TEAMS[hammer].short}.`
    : `End ${end}: ${TEAMS[winner].short} scores ${pts[winner]}! Hammer passes to ${TEAMS[1 - winner].short}.`;
  if (winner >= 0) hammer = 1 - winner;
  state = 'endscore'; endTimer = 3.4;
  setMessage(lastEndText, 3.4);
  chime(winner === 0);
}

// predicted path (same physics, no collisions) for the aim guide
function predict(angle, pow, spin) {
  let x = HACK.x, y = HACK.y;
  const sp0 = 200 + pow * 430;
  let vx = Math.cos(angle) * sp0, vy = Math.sin(angle) * sp0;
  const pts = [], dt = 1 / 60;
  for (let i = 0; i < 420; i++) {
    const speed = Math.hypot(vx, vy);
    if (speed < 9) break;
    const ux = vx / speed, uy = vy / speed;
    const curlAccel = spin * 26 * (1 - Math.min(1, speed / 700));
    vx += (-uy * curlAccel - ux * 115) * dt;
    vy += (ux * curlAccel - uy * 115) * dt;
    x += vx * dt; y += vy * dt;
    if (i % 7 === 0) pts.push({ x, y });
    if (x > BACK_X + 20 || y < SHEET.y || y > SHEET.y + SHEET.h) break;
  }
  return { pts, end: { x, y } };
}

// ---------------- drawing ----------------
function rr(x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function text(t, x, y, size, color, align = 'left', weight = 700) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
  ctx.fillText(t, x, y);
}
function drawSheet() {
  // arena surround
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0e2a3d'); g.addColorStop(1, '#081a28');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // crowd dots top/bottom edges
  for (let i = 0; i < 90; i++) {
    const x = (i * 53 + 20) % W, y = 6 + (i * 7) % 8;
    ctx.fillStyle = ['#2e5a74', '#3d7a94', '#d9a441', '#7fb3c8'][i % 4];
    ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 7); ctx.fill();
  }
  // ice
  const ice = ctx.createLinearGradient(SHEET.x, 0, SHEET.x + SHEET.w, 0);
  ice.addColorStop(0, '#dceef5'); ice.addColorStop(0.55, '#eef7fa'); ice.addColorStop(1, '#d4e9f2');
  rr(SHEET.x, SHEET.y, SHEET.w, SHEET.h, 18); ctx.fillStyle = ice; ctx.fill();
  ctx.save(); rr(SHEET.x, SHEET.y, SHEET.w, SHEET.h, 18); ctx.clip();
  // pebbled ice speckle + skate sheen bands
  for (let i = 0; i < 420; i++) {
    const x = SHEET.x + ((i * 197) % SHEET.w), y = SHEET.y + ((i * 89) % SHEET.h);
    ctx.fillStyle = i % 3 ? 'rgba(150,190,210,0.18)' : 'rgba(255,255,255,0.5)';
    ctx.fillRect(x, y, 3, 1.6);
  }
  for (let i = 0; i < 6; i++) { ctx.fillStyle = 'rgba(255,255,255,0.10)'; ctx.fillRect(SHEET.x, SHEET.y + 30 + i * 58, SHEET.w, 18); }
  // centre line + hog lines + tee/back lines
  ctx.strokeStyle = 'rgba(70,120,150,0.45)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(SHEET.x + 8, HOUSE.y); ctx.lineTo(SHEET.x + SHEET.w - 8, HOUSE.y); ctx.stroke();
  ctx.strokeStyle = '#c0392b'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(HOG_X, SHEET.y + 6); ctx.lineTo(HOG_X, SHEET.y + SHEET.h - 6); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(318, SHEET.y + 6); ctx.lineTo(318, SHEET.y + SHEET.h - 6); ctx.stroke();
  text('HOG LINE', HOG_X, SHEET.y + SHEET.h - 16, 11, '#c0392b', 'center', 800);
  ctx.strokeStyle = 'rgba(70,120,150,0.6)'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(HOUSE.x, SHEET.y + 8); ctx.lineTo(HOUSE.x, SHEET.y + SHEET.h - 8); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(BACK_X, SHEET.y + 8); ctx.lineTo(BACK_X, SHEET.y + SHEET.h - 8); ctx.stroke();
  // house rings
  const rings = [[HOUSE.r, '#2f6fb2'], [HOUSE.r * 0.66, '#ffffff'], [HOUSE.r * 0.4, '#d64541'], [HOUSE.r * 0.16, '#ffffff']];
  for (const [r, c] of rings) { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, r, 0, 7); ctx.fill(); }
  ctx.strokeStyle = 'rgba(30,70,100,0.35)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, HOUSE.r, 0, 7); ctx.stroke();
  ctx.fillStyle = '#123a52'; ctx.beginPath(); ctx.arc(HOUSE.x, HOUSE.y, 4, 0, 7); ctx.fill();
  text('THE HOUSE', HOUSE.x, HOUSE.y + HOUSE.r + 22, 12, '#2f6fb2', 'center', 800);
  text('BUTTON', HOUSE.x + 34, HOUSE.y - 14, 10, '#123a52', 'left', 800);
  // hack
  ctx.fillStyle = '#5b4632'; rr(HACK.x - 26, HACK.y - 30, 14, 60, 4); ctx.fill();
  ctx.fillStyle = '#7a5f42'; rr(HACK.x - 26, HACK.y - 30, 14, 12, 4); ctx.fill();
  text('HACK', HACK.x - 19, HACK.y + 48, 11, '#5b4632', 'center', 800);
  ctx.restore();
  rr(SHEET.x, SHEET.y, SHEET.w, SHEET.h, 18); ctx.strokeStyle = '#7fb3c8'; ctx.lineWidth = 3; ctx.stroke();
}
function drawBrushTrail() {
  for (const b of brushTrail) {
    const a = Math.max(0, Math.min(0.55, b.life / 1.5 * 0.55));
    ctx.fillStyle = b.team === 0 ? `rgba(18,181,165,${a})` : `rgba(255,107,87,${a})`;
    ctx.beginPath(); ctx.ellipse(b.x, b.y, b.w, 9, 0, 0, 7); ctx.fill();
    ctx.fillStyle = `rgba(255,255,255,${a * 0.8})`;
    ctx.beginPath(); ctx.ellipse(b.x, b.y, b.w * 0.55, 4.5, 0, 0, 7); ctx.fill();
  }
  if (brushTrail.length > 4) {
    const b = brushTrail[Math.floor(brushTrail.length / 2)];
    text('BRUSH TRAIL — SWEPT ICE', Math.min(900, b.x), Math.max(SHEET.y + 52, b.y - 40), 11, '#0a6e64', 'center', 800);
  }
}
function drawStone(s) {
  // shadow + granite body + coloured handle
  ctx.fillStyle = 'rgba(20,50,70,0.28)';
  ctx.beginPath(); ctx.ellipse(s.x + 3, s.y + 5, STONE_R, STONE_R * 0.82, 0, 0, 7); ctx.fill();
  const g = ctx.createRadialGradient(s.x - 5, s.y - 6, 3, s.x, s.y, STONE_R);
  g.addColorStop(0, '#f4f6f7'); g.addColorStop(0.65, '#c9d2d6'); g.addColorStop(1, '#8d9aa1');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R, 0, 7); ctx.fill();
  ctx.strokeStyle = '#6d7c84'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.strokeStyle = 'rgba(90,110,120,0.5)'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(s.x, s.y, STONE_R - 4.5, 0, 7); ctx.stroke();
  const t = TEAMS[s.team];
  ctx.fillStyle = t.color; ctx.beginPath(); ctx.arc(s.x, s.y, 8.6, 0, 7); ctx.fill();
  ctx.fillStyle = t.dark;
  const rot = (s.x + s.y) * 0.02 + (s.spin || 0) * time * (s.moving ? 1.6 : 0);
  ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(rot);
  rr(-7.5, -2.6, 15, 5.2, 2.6); ctx.fill();
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.beginPath(); ctx.arc(s.x - 3, s.y - 3.4, 2.4, 0, 7); ctx.fill();
}
function drawSweepers(s) {
  // two sweepers flanking the moving stone, brushes scrubbing the ice ahead
  const sp = Math.hypot(s.vx, s.vy) || 1, ux = s.vx / sp, uy = s.vy / sp;
  const px = -uy, py = ux, t = TEAMS[s.team];
  for (const side of [-1, 1]) {
    const bx = s.x + ux * 36 + px * side * 20, by = s.y + uy * 36 + py * side * 20;
    const scrub = sweeping ? Math.sin(time * 26 + side) * 7 : 0;
    // brush head on the ice
    ctx.save(); ctx.translate(bx + px * scrub, by + py * scrub); ctx.rotate(Math.atan2(uy, ux));
    ctx.fillStyle = '#d9a441'; rr(-4, -15, 9, 30, 3); ctx.fill();
    ctx.fillStyle = '#8a6420'; for (let i = -12; i <= 12; i += 6) ctx.fillRect(3, i, 5, 3);
    ctx.restore();
    // sweeper figure
    const fx = bx - ux * 26 + px * side * 10, fy = by - uy * 26 + py * side * 10;
    ctx.strokeStyle = t.dark; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(bx + px * scrub, by + py * scrub); ctx.stroke(); // brush handle
    ctx.fillStyle = t.color; ctx.beginPath(); ctx.arc(fx, fy, 10, 0, 7); ctx.fill();
    ctx.fillStyle = '#f2c79b'; ctx.beginPath(); ctx.arc(fx, fy - 2, 5.6, 0, 7); ctx.fill();
    ctx.fillStyle = t.dark; ctx.beginPath(); ctx.arc(fx, fy - 5, 5.8, Math.PI, 7); ctx.fill(); // cap
    ctx.fillStyle = '#22303a';
    ctx.beginPath(); ctx.ellipse(fx - 5, fy + 11, 5, 3, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(fx + 6, fy + 11, 5, 3, 0, 0, 7); ctx.fill();
  }
  if (sweeping) text('SWEEP! SWEEP!', s.x + ux * 60, s.y - 44, 15, t.dark, 'center', 900);
}
function drawThrower(team) {
  // curler in the hack, stone ready
  const t = TEAMS[team];
  ctx.fillStyle = t.color; ctx.beginPath(); ctx.arc(HACK.x - 44, HACK.y, 13, 0, 7); ctx.fill();
  ctx.fillStyle = '#f2c79b'; ctx.beginPath(); ctx.arc(HACK.x - 44, HACK.y - 3, 7, 0, 7); ctx.fill();
  ctx.fillStyle = t.dark; ctx.beginPath(); ctx.arc(HACK.x - 44, HACK.y - 7, 7.2, Math.PI, 7); ctx.fill();
  text(team === 0 ? 'YOU' : 'CPU', HACK.x - 44, HACK.y + 30, 11, t.dark, 'center', 900);
  drawStone({ x: HACK.x, y: HACK.y, team, spin: 0, moving: false });
}
function drawAim() {
  const powShown = charging ? power : 0.62;
  const { pts, end: pe } = predict(aimAngle, powShown, curl);
  ctx.fillStyle = 'rgba(10,110,100,0.85)';
  pts.forEach((p, i) => { ctx.beginPath(); ctx.arc(p.x, p.y, i % 3 === 0 ? 3.4 : 2.2, 0, 7); ctx.fill(); });
  // predicted resting ring
  ctx.strokeStyle = '#0a6e64'; ctx.lineWidth = 2.4; ctx.setLineDash([5, 4]);
  ctx.beginPath(); ctx.arc(pe.x, pe.y, STONE_R + 3, 0, 7); ctx.stroke(); ctx.setLineDash([]);
  text('predicted rest (before sweeping)', Math.min(1010, pe.x), pe.y - 30, 11, '#0a6e64', 'center', 700);
  // aim arrow
  ctx.strokeStyle = '#0a6e64'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(HACK.x + 20, HACK.y);
  ctx.lineTo(HACK.x + 20 + Math.cos(aimAngle) * 74, HACK.y + Math.sin(aimAngle) * 74); ctx.stroke();
  // curl indicator: curved arrow
  ctx.strokeStyle = '#d9a441'; ctx.lineWidth = 3.4;
  ctx.beginPath(); ctx.arc(HACK.x + 128, HACK.y, 26, -0.9, 0.9, curl < 0); ctx.stroke();
  const ca = curl < 0 ? -0.9 : 0.9;
  const ax = HACK.x + 128 + Math.cos(ca) * 26, ay = HACK.y + Math.sin(ca) * 26;
  ctx.fillStyle = '#d9a441'; ctx.beginPath();
  ctx.moveTo(ax, ay); ctx.lineTo(ax - 11, ay - (curl < 0 ? -4 : 4)); ctx.lineTo(ax - 2, ay - (curl < 0 ? -12 : 12)); ctx.closePath(); ctx.fill();
  text(`CURL ${curl > 0 ? '↷ in-turn' : curl < 0 ? '↶ out-turn' : 'straight'} ${'●'.repeat(Math.abs(curl))}`, HACK.x + 128, HACK.y + 52, 13, '#8a6420', 'center', 800);
  // power meter
  const mx = 330, my = SHEET.y + SHEET.h - 34, mw = 380;
  rr(mx, my, mw, 20, 9); ctx.fillStyle = 'rgba(10,40,60,0.75)'; ctx.fill();
  const pg = ctx.createLinearGradient(mx, 0, mx + mw, 0);
  pg.addColorStop(0, '#12b5a5'); pg.addColorStop(0.62, '#ffd166'); pg.addColorStop(1, '#ff6b57');
  rr(mx + 3, my + 3, (mw - 6) * powShown, 14, 7); ctx.fillStyle = pg; ctx.fill();
  // weight markers: guard / draw / takeout
  for (const [f, label] of [[0.51, 'GUARD'], [0.62, 'DRAW'], [0.86, 'TAKEOUT']]) {
    const x = mx + mw * f;
    ctx.fillStyle = '#fff'; ctx.fillRect(x - 1, my - 5, 2, 30);
    text(label, x, my - 16, 10, '#123a52', 'center', 800);
  }
  text(charging ? `POWER ${Math.round(power * 100)}% — release to throw!` : 'HOLD Space / mouse to charge power, release to throw', mx + mw / 2, my + 10, 12.5, '#ffffff', 'center', 800);
}
function drawHUD() {
  // top bar: title, end, hammer, score, stones left
  rr(16, 16, W - 32, 48, 12); ctx.fillStyle = 'rgba(6,26,40,0.88)'; ctx.fill();
  ctx.strokeStyle = 'rgba(127,179,200,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
  text('🥌 BUTTON & BRUSH', 34, 40, 21, '#ffffff', 'left', 900);
  text(`END ${Math.min(end, ENDS)} / ${ENDS}`, 330, 40, 17, '#ffd166', 'center', 900);
  // hammer badge
  const hx = 470;
  rr(hx - 92, 24, 184, 32, 9); ctx.fillStyle = TEAMS[hammer].dark; ctx.fill();
  text(`🔨 HAMMER: ${TEAMS[hammer].short}`, hx, 40, 14.5, '#ffffff', 'center', 900);
  // score
  text(`${TEAMS[0].short}  ${scores[0]} — ${scores[1]}  ${TEAMS[1].short}`, 720, 40, 20, '#ffffff', 'center', 900);
  // stones remaining pips
  for (let team = 0; team < 2; team++) {
    const baseX = 880 + team * 168;
    text(TEAMS[team].short, baseX, 40, 12, TEAMS[team].light, 'left', 900);
    for (let i = 0; i < STONES_PER_END; i++) {
      const x = baseX + 44 + i * 24;
      ctx.beginPath(); ctx.arc(x, 40, 9, 0, 7);
      ctx.fillStyle = i < stonesLeft(team) ? TEAMS[team].color : 'rgba(255,255,255,0.16)'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1.2; ctx.stroke();
    }
  }
  // message ribbon
  if (messageT > 0 && message) {
    ctx.font = '700 15px system-ui, sans-serif';
    const w = Math.min(W - 80, ctx.measureText(message).width + 44);
    rr((W - w) / 2, SHEET.y + 10, w, 32, 10); ctx.fillStyle = 'rgba(6,26,40,0.82)'; ctx.fill();
    text(message, W / 2, SHEET.y + 26, 15, '#ffffff', 'center', 700);
  }
  // controls footer
  text('Mouse aim · A/D fine aim · Q/E curl · HOLD+release Space/mouse = throw · hold while sliding = SWEEP · H help · P pause · N mute · R restart',
    W / 2, H - 14, 12.5, '#9fc6d8', 'center', 600);
}
function panel(w, h) {
  rr((W - w) / 2, (H - h) / 2, w, h, 18);
  ctx.fillStyle = 'rgba(6,26,40,0.93)'; ctx.fill();
  ctx.strokeStyle = '#12b5a5'; ctx.lineWidth = 2.5; ctx.stroke();
}
function drawTitle() {
  panel(760, 330);
  text('🥌 BUTTON & BRUSH', W / 2, 118, 44, '#ffffff', 'center', 900);
  text('Top-down curling: Frostwick Otters (you, teal) vs the Coral Comets', W / 2, 152, 16, '#8ff0e2', 'center', 700);
  const lines = [
    '4 ends · 4 stones each per end · closest stone to the button scores',
    'Aim with the mouse (A/D fine), set the curl with Q / E, then',
    'HOLD and release Space or mouse to throw with the right weight:',
    'guard short, draw to the button, or crack a takeout.',
    'While your stone slides, HOLD to sweep — the brush trail carries',
    'it farther and holds it straighter against the curl.',
    'The 🔨 hammer (last stone) passes to whoever did not score.',
  ];
  lines.forEach((l, i) => text(l, W / 2, 188 + i * 24, 15.5, '#dceef5', 'center', 600));
  rr(W / 2 - 150, 362, 300, 44, 12); ctx.fillStyle = '#12b5a5'; ctx.fill();
  text('▶  CLICK or press ENTER to play', W / 2, 384, 17, '#06222e', 'center', 900);
}
function drawHelp() {
  panel(720, 320);
  text('HOW TO CURL', W / 2, 112, 30, '#ffffff', 'center', 900);
  const lines = [
    'MOUSE — aim line from the hack    A / D — fine aim',
    'Q / E — curl: out-turn ↶ / in-turn ↷ (●● bends hardest as it slows)',
    'HOLD Space or mouse — charge power (GUARD · DRAW · TAKEOUT marks)',
    'RELEASE — throw. Short of the red hog line = stone removed.',
    'HOLD while sliding — SWEEP: less friction, less curl, brush trail.',
    'Stone-on-stone: raises, freezes and takeouts all count.',
    'Scoring: only the team with the stone closest to the button scores,',
    'one point per stone nearer than the opponents’ best. Blank end =',
    'hammer stays. Most points after 4 ends wins the match.',
    'H close · P pause · N mute · R restart match',
  ];
  lines.forEach((l, i) => text(l, W / 2, 152 + i * 25, 15, '#dceef5', 'center', 600));
}
function drawEndScore() {
  panel(620, 240);
  text(`END ${end} COMPLETE`, W / 2, 158, 32, '#ffd166', 'center', 900);
  text(lastEndText, W / 2, 200, 16.5, '#ffffff', 'center', 700);
  text(`${TEAMS[0].name}  ${scores[0]} — ${scores[1]}  ${TEAMS[1].name}`, W / 2, 242, 21, '#8ff0e2', 'center', 900);
  const label = endScores[0].map((v, i) => `End ${i + 1}: ${v}–${endScores[1][i]}`).join('    ');
  text(label, W / 2, 282, 15, '#9fc6d8', 'center', 700);
  text(end >= ENDS ? 'Final result coming up…' : `🔨 Hammer next end: ${TEAMS[hammer].short} · next end starting…`, W / 2, 320, 15, '#dceef5', 'center', 700);
}
function drawMatchEnd() {
  panel(680, 300);
  const won = scores[0] > scores[1], tied = scores[0] === scores[1];
  text(tied ? '🤝 HONOURS EVEN!' : won ? '🏆 OTTERS WIN THE MATCH!' : 'CORAL COMETS TAKE IT', W / 2, 140, 36, won || tied ? '#ffd166' : '#ffc4b8', 'center', 900);
  text(`Final score  YOU ${scores[0]} — ${scores[1]} CPU  over ${ENDS} ends`, W / 2, 186, 20, '#ffffff', 'center', 800);
  const label = endScores[0].map((v, i) => `End ${i + 1}: ${v}–${endScores[1][i]}`).join('    ');
  text(label, W / 2, 226, 16, '#9fc6d8', 'center', 700);
  text(won ? 'Shot of the match: whatever you just did. Do it again.' : tied ? 'A blank last end would have kept the hammer. Rematch?' : 'The Comets read the ice better today. Sweep harder next time.', W / 2, 266, 15.5, '#dceef5', 'center', 600);
  rr(W / 2 - 150, 300, 300, 44, 12); ctx.fillStyle = '#12b5a5'; ctx.fill();
  text('↻  CLICK or press R for a rematch', W / 2, 322, 16.5, '#06222e', 'center', 900);
}
function draw() {
  const scale = Math.min(cv.width / W, cv.height / H);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#081a28'; ctx.fillRect(0, 0, cv.width, cv.height);
  ctx.setTransform(scale, 0, 0, scale, (cv.width - W * scale) / 2 + (shake ? (rnd() - 0.5) * shake : 0), (cv.height - H * scale) / 2);
  drawSheet();
  drawBrushTrail();
  // trails of sliding stones
  for (const s of stones) {
    if (s.dead) continue;
    ctx.strokeStyle = s.team === 0 ? 'rgba(18,181,165,0.35)' : 'rgba(255,107,87,0.35)';
    ctx.lineWidth = 5; ctx.beginPath();
    s.trail.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.stroke();
  }
  for (const s of stones) if (!s.dead) drawStone(s);
  const mv = movingStone();
  if (mv && state === 'sliding') drawSweepers(mv);
  if (state === 'aim') { drawThrower(0); drawAim(); }
  if (state === 'oppwait') drawThrower(1);
  if (state === 'title') { drawThrower(0); }
  drawHUD();
  if (state === 'title') drawTitle();
  if (state === 'endscore') drawEndScore();
  if (state === 'matchend') drawMatchEnd();
  if (help) drawHelp();
  if (paused && state !== 'title') { panel(360, 120); text('⏸ PAUSED — P to resume', W / 2, H / 2, 22, '#ffffff', 'center', 900); }
}

// ---------------- update ----------------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
  if (!paused && !help) {
    time += dt;
    if (messageT > 0) messageT -= dt;
    shake = Math.max(0, shake - dt * 14);
    if (charging && state === 'aim' && !SHOT) {
      power += chargeDir * dt * 0.85;
      if (power >= 1) { power = 1; chargeDir = -1; }
      if (power <= 0.05 && chargeDir < 0) { power = 0.05; chargeDir = 1; }
    }
    if (state === 'sliding') {
      // opponent sweeps its own stone sometimes
      const mv = movingStone();
      if (mv && mv.team === 1) sweeping = mv.x > 420 && Math.hypot(mv.vx, mv.vy) > 90 && rnd() < 0.92;
      stepPhysics(dt / 2); stepPhysics(dt / 2);
    }
    if (state === 'oppwait') {
      oppTimer -= dt;
      if (oppTimer <= 0) {
        const plan = opponentPlan();
        setMessage(plan.kind === 'takeout' ? 'Comets go for the takeout!' : plan.kind === 'guard' ? 'Comets put up a guard.' : 'Comets draw toward the button…', 1.8);
        throwStone(1, plan.angle, plan.pow, plan.spin);
      }
    }
    if (state === 'endscore') {
      endTimer -= dt;
      if (endTimer <= 0) {
        if (end >= ENDS) { state = 'matchend'; chime(scores[0] >= scores[1]); say('Match over'); }
        else { end++; resetEnd(); }
      }
    }
  }
  draw();
  requestAnimationFrame(frame);
}

// ---------------- input ----------------
function toLogical(e) {
  const scale = Math.min(cv.width / W, cv.height / H);
  const dpr = cv.width / innerWidth;
  return {
    x: (e.clientX * dpr - (cv.width - W * scale) / 2) / scale,
    y: (e.clientY * dpr - (cv.height - H * scale) / 2) / scale,
  };
}
cv.addEventListener('mousemove', e => {
  mouse = { ...mouse, ...toLogical(e) };
  if (state === 'aim' && !charging) {
    aimAngle = Math.max(-0.32, Math.min(0.32, Math.atan2(mouse.y - HACK.y, Math.max(60, mouse.x - HACK.x))));
  }
});
cv.addEventListener('mousedown', e => {
  ensureAudio(); mouse.down = true;
  if (state === 'title') { resetMatch(); return; }
  if (state === 'matchend') { resetMatch(); return; }
  if (state === 'aim' && !charging) { charging = true; power = 0.08; chargeDir = 1; }
  if (state === 'sliding') sweeping = true;
});
addEventListener('mouseup', () => {
  mouse.down = false;
  if (state === 'aim' && charging) playerThrow();
  if (state === 'sliding' && movingStone()?.team === 0) sweeping = false;
});
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if ([' ', 'arrowup', 'arrowdown'].includes(k)) e.preventDefault();
  ensureAudio();
  if (k === 'h') { help = !help; return; }
  if (k === 'p') { paused = !paused; return; }
  if (k === 'n') { muted = !muted; setMessage(muted ? 'Sound off' : 'Sound on', 1.2); return; }
  if (k === 'r') { resetMatch(); return; }
  if (state === 'title' && (k === 'enter' || k === ' ')) { resetMatch(); return; }
  if (state === 'matchend' && k === 'enter') { resetMatch(); return; }
  if (state === 'aim') {
    if (k === 'a' || k === 'arrowleft') aimAngle = Math.max(-0.32, aimAngle - 0.006);
    if (k === 'd' || k === 'arrowright') aimAngle = Math.min(0.32, aimAngle + 0.006);
    if (k === 'q') { curl = Math.max(-2, curl - 1); tone(500 + curl * 60, 0.06, 'sine', 0.03); }
    if (k === 'e') { curl = Math.min(2, curl + 1); tone(500 + curl * 60, 0.06, 'sine', 0.03); }
    if (k === ' ' && !charging && !e.repeat) { charging = true; power = 0.08; chargeDir = 1; }
  }
  if (state === 'sliding' && (k === ' ' || k === 'b')) sweeping = true;
});
addEventListener('keyup', e => {
  const k = e.key.toLowerCase();
  if (k === ' ' && state === 'aim' && charging) playerThrow();
  if ((k === ' ' || k === 'b') && state === 'sliding' && movingStone()?.team === 0) sweeping = false;
});

// ---------------- screenshot staging (real game state, posed) ----------------
function stageStone(x, y, team, spin = 1) {
  const s = { x, y, vx: 0, vy: 0, team, spin, moving: false, dead: false, trail: [], counted: true };
  stones.push(s); return s;
}
function stageCommon() {
  end = 3; hammer = 0; scores = [3, 2]; endScores = [[2, 1], [0, 2]];
  thrown = [2, 2]; turn = 0;
}
if (SHOT === 'cover') {
  // mid-end: both teams in/around the house, your stone sliding in with sweepers + brush trail
  stageCommon(); state = 'sliding'; sweeping = true;
  stageStone(HOUSE.x - 8, HOUSE.y - 26, 1, -1);
  stageStone(HOUSE.x + 44, HOUSE.y + 30, 0, 1);
  stageStone(HOUSE.x - 128, HOUSE.y + 8, 0, 1);      // guard
  stageStone(HOUSE.x - 62, HOUSE.y - 58, 1, -1);
  stageStone(HOUSE.x + 86, HOUSE.y - 40, 1, -1);
  const mv = stageStone(700, 322, 0, 1);
  mv.vx = 300; mv.vy = -38; mv.moving = true; thrown[0] = 3;
  for (let i = 0; i < 46; i++) {
    const t = i / 46;
    brushTrail.push({ x: 470 + t * 268, y: 356 - t * 30 + Math.sin(t * 9) * 5, life: 0.5 + t * 1.1, team: 0, w: 26 + t * 12 });
    mv.trail.push({ x: 470 + t * 230, y: 356 - t * 34 });
  }
  setMessage('End 3 — your draw is curling in. SWEEP to carry it to the button!', 99);
} else if (SHOT === 'aim') {
  stageCommon(); state = 'aim'; aimAngle = -0.045; curl = 2; charging = true; power = 0.62;
  stageStone(HOUSE.x - 10, HOUSE.y + 18, 1, -1);
  stageStone(HOUSE.x + 52, HOUSE.y - 34, 0, 1);
  stageStone(HOUSE.x - 132, HOUSE.y - 6, 1, -1);
  stageStone(HOUSE.x - 70, HOUSE.y + 64, 0, 1);
  for (let i = 0; i < 30; i++) { const t = i / 30; brushTrail.push({ x: 760 + t * 180, y: 330 - t * 44, life: 0.4 + t, team: 1, w: 24 + t * 10 }); }
  setMessage('Aim the line, set the curl (Q/E), hold for DRAW weight…', 99);
} else if (SHOT === 'house') {
  stageCommon(); end = 4; hammer = 1; scores = [4, 3]; endScores = [[2, 1, 1], [0, 2, 1]];
  thrown = [4, 3]; state = 'oppwait'; oppTimer = 99;
  stageStone(HOUSE.x - 6, HOUSE.y - 12, 0, 1);       // shot stone, near button
  stageStone(HOUSE.x + 30, HOUSE.y + 26, 0, 1);      // second counter
  stageStone(HOUSE.x - 54, HOUSE.y + 40, 1, -1);
  stageStone(HOUSE.x + 78, HOUSE.y - 52, 1, -1);
  stageStone(HOUSE.x - 126, HOUSE.y + 4, 0, 1);      // guard
  stageStone(HOUSE.x - 96, HOUSE.y - 78, 1, -1);
  stageStone(HOUSE.x + 96, HOUSE.y + 58, 0, 1);
  for (let i = 0; i < 36; i++) { const t = i / 36; brushTrail.push({ x: 700 + t * 300, y: 300 - t * 34 + Math.sin(t * 8) * 4, life: 0.4 + t * 1.1, team: 0, w: 25 + t * 11 }); }
  setMessage('End 4 — you sit two in the house. Comets have the hammer: last stone theirs.', 99);
} else if (SHOT === 'finish') {
  stageCommon(); end = 4; hammer = 1; scores = [6, 4]; endScores = [[2, 1, 1, 2], [0, 2, 1, 1]];
  thrown = [4, 4]; state = 'matchend';
  stageStone(HOUSE.x - 8, HOUSE.y - 10, 0, 1);
  stageStone(HOUSE.x + 36, HOUSE.y + 30, 0, 1);
  stageStone(HOUSE.x - 58, HOUSE.y + 44, 1, -1);
  stageStone(HOUSE.x + 84, HOUSE.y - 48, 1, -1);
  stageStone(HOUSE.x - 128, HOUSE.y + 2, 0, 1);
  for (let i = 0; i < 30; i++) { const t = i / 30; brushTrail.push({ x: 720 + t * 280, y: 316 - t * 40, life: 0.4 + t, team: 0, w: 24 + t * 10 }); }
  setMessage('Match complete — Otters 6, Comets 4.', 99);
} else {
  resetMatch(); state = 'title';
  // a posed house behind the title so the sheet reads instantly
  stageStone(HOUSE.x - 10, HOUSE.y - 20, 0, 1);
  stageStone(HOUSE.x + 48, HOUSE.y + 34, 1, -1);
  stageStone(HOUSE.x - 126, HOUSE.y + 6, 1, -1);
}
window.__game = {
  get state() { return state; }, get stones() { return stones; },
  get scores() { return scores; }, get end() { return end; },
  get hammer() { return hammer; }, get thrown() { return thrown; },
  get curl() { return curl; }, get power() { return power; },
  resetMatch, throwStone, scoreEnd,
  setAim(a, c) { aimAngle = a; curl = c; },
};
requestAnimationFrame(frame);
