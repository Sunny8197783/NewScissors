// 셰이더를 미리 만든다. 게임(고도)은 셰이더를 하나 맡길 때마다 다 될 때까지 멈춰 서서, 처음 보는 막에서 수십 초씩 굳는다.
// 그래서 게임이 맡길 글을 미리 적어 두었다가(shaders.json) 내려받는 동안 한꺼번에 맡긴다. 브라우저가 여러 스레드로 나눠 만든다.
// 게임이 같은 글을 맡기면 만들어 둔 것을 건넨다. 목록에 없는 글이면 원래대로 그 자리에서 만든다.
// 게임은 막을 치울 때 셰이더도 버린다. 버린 것은 지우지 않고 간직했다가, 막을 다시 할 때 그대로 건넨다.
window.ScissorsShaders = (() => {
  const STAGES = { VERTEX: 0x8B31, FRAGMENT: 0x8B30 }, COMPLETION = 0x91B1;
  const FIRST = 1;                              // 시작 단추를 내기 전에 기다릴 막. 나머지는 노는 동안 뒤에서 마저 만든다
  const ready = new Map();                      // 조각 셰이더 글 -> 지금 쓰이지 않는 것들 [{vertex, fragment, outs, program}]
  const source = new WeakMap(), late = new WeakSet(), pieces = new WeakMap(), outs = new WeakMap(), real = new WeakMap(), given = new WeakMap(), kind = new WeakMap();
  const absent = [];                            // 목록에 없어 그 자리에서 만든 글(capture.sh 가 받아 적는다)
  let gl, raw = {}, waiting = [], later = [], made = 0, used = 0, missed = 0;

  // 파일에는 줄마다 한 번만 적혀 있다. 글 하나는 [시작 줄, 줄 수] 묶음이다
  const unpack = ({ lines, texts, programs }) => {
    const full = texts.map((runs) => runs.map(([at, n]) => lines.slice(at, at + n).join('\n')).join('\n'));
    return programs.map(([v, f, o, act]) => ({ vertex: full[v], fragment: full[f], outs: o, act }));
  };

  const keep = (e) => { if (!ready.has(e.fragment)) ready.set(e.fragment, []); ready.get(e.fragment).push(e); };

  const build = ({ vertex, fragment, outs: o, act }) => {
    const program = raw.createProgram();
    for (const [kind, text] of [[STAGES.VERTEX, vertex], [STAGES.FRAGMENT, fragment]]) {
      const s = raw.createShader(kind);
      raw.shaderSource(s, text);
      raw.compileShader(s);
      raw.attachShader(program, s);
      raw.deleteShader(s);
    }
    if (o) raw.transformFeedbackVaryings(program, ...o);
    raw.linkProgram(program);
    keep({ vertex, fragment, outs: JSON.stringify(o), program });
    if (act === FIRST) waiting.push(program);
    made++;
  };

  // 미뤄 둔 글을 그제야 맡긴다
  const settle = (s) => {
    if (!late.delete(s)) return;
    raw.shaderSource(s, source.get(s));
    raw.compileShader(s);
  };

  // 게임이 맡긴 글 두 벌과 되돌려받을 값
  const order = (p) => {
    const text = (stage) => source.get((pieces.get(p) || []).find((s) => kind.get(s) === stage));
    return { vertex: text(STAGES.VERTEX), fragment: text(STAGES.FRAGMENT), outs: JSON.stringify(outs.get(p) || null), program: p };
  };

  const take = (want) => {
    const list = ready.get(want.fragment);
    const i = list ? list.findIndex((e) => e.outs === want.outs && e.vertex === want.vertex) : -1;
    return i < 0 ? null : list.splice(i, 1)[0];
  };

  const hook = () => {
    const all = ['createProgram', 'createShader', 'shaderSource', 'compileShader', 'attachShader', 'deleteShader', 'transformFeedbackVaryings', 'linkProgram', 'getProgramParameter', 'getShaderParameter', 'getShaderInfoLog'];
    for (const n of all) raw[n] = gl[n].bind(gl);
    gl.createShader = (stage) => { const s = raw.createShader(stage); kind.set(s, stage); return s; };
    gl.shaderSource = (s, text) => { source.set(s, text); late.add(s); };
    gl.compileShader = () => {};
    gl.attachShader = (p, s) => { pieces.set(p, [...(pieces.get(p) || []), s]); raw.attachShader(p, s); };
    gl.transformFeedbackVaryings = (p, list, mode) => { outs.set(p, [list, mode]); raw.transformFeedbackVaryings(p, list, mode); };
    // 오류를 물으면 미룰 수 없다. 다만 목록에 있는 글은 이미 만들어 본 것이라 그대로 답한다
    gl.getShaderParameter = (s, what) => { if (late.has(s) && what === gl.COMPILE_STATUS) return true; settle(s); return raw.getShaderParameter(s, what); };
    gl.getShaderInfoLog = (s) => { if (late.has(s)) return ''; return raw.getShaderInfoLog(s); };
    gl.linkProgram = (p) => {
      const want = order(p), done = take(want);
      given.set(p, done || want);
      if (done) { real.set(p, done.program); used++; return; }
      missed++;
      absent.push(want);
      (pieces.get(p) || []).forEach(settle);
      raw.linkProgram(p);
    };
    for (const n of ['useProgram', 'getProgramParameter', 'getProgramInfoLog', 'getUniformLocation', 'getActiveUniform', 'getActiveUniforms', 'getUniformIndices', 'getUniformBlockIndex', 'uniformBlockBinding',
      'getActiveUniformBlockParameter', 'getActiveUniformBlockName', 'getAttribLocation', 'getActiveAttrib', 'getFragDataLocation', 'getTransformFeedbackVarying', 'validateProgram', 'getUniform', 'isProgram']) {
      const call = gl[n].bind(gl);
      gl[n] = (p, ...rest) => call(real.get(p) || p, ...rest);
    }
    const drop = gl.deleteProgram.bind(gl);
    gl.deleteProgram = (p) => {
      const e = given.get(p);
      if (e) { given.delete(p); keep(e); }
      if (!e || e.program !== p) drop(p);
    };
  };

  return {
    // 게임이 쓸 화면(canvas)에 먼저 자리를 잡는다. 게임이 나중에 같은 화면을 청하면 브라우저가 이것을 그대로 돌려준다
    async begin(canvas, address, attrs) {
      gl = canvas.getContext('webgl2', attrs);
      if (!gl || !gl.getExtension('KHR_parallel_shader_compile')) return;   // 나눠 만들지 못하는 브라우저는 원래대로 둔다
      const list = unpack(await (await fetch(address)).json());
      hook();
      later = list.filter((e) => e.act !== FIRST);
      for (const e of list) {
        if (e.act === FIRST) build(e);
        if (made % 6 === 0) await new Promise((ok) => setTimeout(ok));       // 내려받는 표시가 굳지 않게
      }
      return true;                                                           // 이 값이 없으면 페이지가 오래 멈출 수 있다고 알린다
    },
    // 시작하기 전에 아직 기다릴 것의 수. 0 이 되면 나머지 막의 몫을 하나씩 맡기기 시작한다
    left() {
      waiting = waiting.filter((p) => !raw.getProgramParameter(p, COMPLETION));
      if (waiting.length === 0) (function next() { if (later.length) { build(later.shift()); setTimeout(next, 30); } })();
      return waiting.length;
    },
    absent: () => absent.map((e) => [e.vertex, e.fragment, JSON.parse(e.outs)]),
    state: () => ({ made, used, missed, left: waiting.length }),
  };
})();
