// 极简 WebAudio 合成音效，无任何音频资产
let ctx = null;

function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  return ctx;
}

function tone({ f0 = 440, f1 = f0, dur = 0.1, type = 'square', vol = 0.12, delay = 0 }) {
  try {
    const c = ac();
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(f0, 1), t);
    o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.05);
  } catch (_) { /* 音频不可用时静默 */ }
}

export const sfx = {
  init() { ac().resume && ac().resume(); },
  shoot()  { tone({ f0: 900, f1: 240, dur: 0.07, type: 'square', vol: 0.04 }); },
  hit()    { tone({ f0: 300, f1: 140, dur: 0.06, type: 'sawtooth', vol: 0.07 }); },
  kill()   { tone({ f0: 500, f1: 60, dur: 0.22, type: 'sawtooth', vol: 0.1 }); },
  hurt()   { tone({ f0: 180, f1: 70, dur: 0.25, type: 'square', vol: 0.14 }); },
  pickup() { tone({ f0: 700, f1: 1200, dur: 0.09, type: 'triangle', vol: 0.1 }); tone({ f0: 1200, f1: 1600, dur: 0.08, type: 'triangle', vol: 0.08, delay: 0.07 }); },
  potion() { tone({ f0: 400, f1: 900, dur: 0.18, type: 'sine', vol: 0.12 }); },
  dash()   { tone({ f0: 200, f1: 700, dur: 0.12, type: 'sine', vol: 0.08 }); },
  portal() { tone({ f0: 300, f1: 600, dur: 0.3, type: 'sine', vol: 0.12 }); tone({ f0: 450, f1: 900, dur: 0.3, type: 'sine', vol: 0.1, delay: 0.15 }); },
  upgrade(){ tone({ f0: 523, f1: 523, dur: 0.1, type: 'triangle', vol: 0.12 }); tone({ f0: 659, f1: 659, dur: 0.1, type: 'triangle', vol: 0.12, delay: 0.1 }); tone({ f0: 784, f1: 1046, dur: 0.2, type: 'triangle', vol: 0.12, delay: 0.2 }); },
  death()  { tone({ f0: 300, f1: 40, dur: 0.8, type: 'sawtooth', vol: 0.16 }); },
};
