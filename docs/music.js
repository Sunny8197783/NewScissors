// 브라우저판의 음악 연주기. 게임(Scripts/Core/web_music.gd)이 부른다.
// 곡은 music/ 폴더에서 필요할 때 받는다. 차분한 겹과 싸움 겹은 같은 시각에 시작해 한 몸처럼 되풀이된다.
window.ScissorsMusic = (() => {
  const LAYERS = window.SCISSORS_MUSIC || {};   // 곡 이름 -> 겹 파일들. 만들 때 채운다
  const files = new Map();                      // 파일 이름 -> 받는 중이거나 푼 소리
  let ctx, tone, gains = [], voices = [], cue = '', turn = 0;

  const setup = () => {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
    tone = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 20500, Q: 0.7 });
    tone.connect(ctx.destination);
    gains = [0, 1].map(() => { const g = new GainNode(ctx, { gain: 0 }); g.connect(tone); return g; });
  };

  const address = (name) => `music/${name}.ogg`;

  const load = (name) => {
    if (!files.has(name)) {
      files.set(name, fetch(address(name))
        .then((r) => { if (!r.ok) throw new Error(`${name}: ${r.status}`); return r.arrayBuffer(); })
        .then((b) => ctx.decodeAudioData(b))
        .catch((e) => { files.delete(name); throw e; }));
    }
    return files.get(name);
  };

  const hush = (fade) => {
    const end = ctx.currentTime + Math.max(fade, 0.02);
    for (const v of voices) {
      v.out.gain.setValueAtTime(1, ctx.currentTime);
      v.out.gain.linearRampToValueAtTime(0, end);
      v.src.stop(end + 0.02);
    }
    voices = [];
  };

  const slide = (param, value) => param.setTargetAtTime(value, ctx.currentTime, 0.03);

  return {
    // 누른 순간에 부른다. 브라우저는 그 전에는 소리를 허락하지 않는다
    wake() {
      setup();
      ctx.resume();
    },
    // 곧 틀 곡을 미리 받아 둔다. 풀지는 않으므로 기억 장치를 거의 쓰지 않는다
    expect(name) {
      for (const part of LAYERS[name] || []) if (!files.has(part)) fetch(address(part)).then((r) => r.arrayBuffer()).catch(() => {});
    },
    async play(name, loop) {
      setup();
      cue = name;
      const mine = ++turn;
      hush(0.05);
      const parts = LAYERS[name];
      if (!parts) return console.warn('없는 곡:', name);
      for (const old of files.keys()) if (!parts.includes(old)) files.delete(old);   // 푼 소리는 곡마다 60MB 남짓이라 하나만 쥔다
      try {
        const sounds = await Promise.all(parts.map(load));
        if (mine !== turn) return;                // 받는 사이 다른 곡으로 넘어갔다
        const at = ctx.currentTime + 0.05;
        voices = sounds.map((buffer, i) => {
          const src = new AudioBufferSourceNode(ctx, { buffer, loop }), out = new GainNode(ctx);
          src.connect(out).connect(gains[i]);
          src.start(at);
          return { src, out };
        });
      } catch (e) {
        console.warn('음악을 틀지 못함', e);
        if (loop && mine === turn) setTimeout(() => { if (mine === turn) this.play(name, loop); }, 3000);   // 잠깐 끊긴 것이면 다시 받는다
      }
    },
    stop(fade) {
      if (!ctx) return;
      cue = '';
      turn++;
      hush(fade);
    },
    mix(calm, action, cutoff) {
      setup();
      slide(gains[0].gain, calm);
      slide(gains[1].gain, action);
      slide(tone.frequency, cutoff);
    },
    state: () => ({ cue, playing: voices.length, time: ctx ? ctx.currentTime : 0, run: ctx ? ctx.state : 'none', gains: gains.map((g) => g.gain.value), cutoff: tone ? tone.frequency.value : 0 }),
  };
})();
