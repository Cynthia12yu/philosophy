/* ============================================================
   思辨实验室 · 把哲学变成能用的思考工具
   纯前端实现，无后端依赖，离线可运行。
   - 上篇 · 问己：苏格拉底对话 / 理性决策（真实大模型优先，离线预设兜底，密钥本地保存）
   - 下篇 · 问天：中国哲学 · 儒 / 道 / 易 三门一念一答（借象照见）
   ============================================================ */

/* ---------- 视图切换 ---------- */
let philoGate = null;     // 当前所在的门：jue / guan / shi
let philoResult = null;   // 当前这一卦的结果

function resetGateEntry() {
  philoGate = null;
  philoResult = null;
  document.querySelectorAll('.gate-panel').forEach(p => p.classList.add('hidden'));
  const gates = document.getElementById('philoGates');
  if (gates) gates.classList.remove('hidden');
  const out = document.getElementById('philoOut');
  if (out) { out.classList.add('hidden'); out.innerHTML = ''; }
}

function showView(name, mode) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  const view = document.getElementById('view-' + name);
  if (view) view.classList.add('active');
  // 子界面沿用父模块的导航高亮
  const navName = name === 'oracle' ? 'chinese'
    : (name === 'decision' || name === 'elenchus') ? 'socrates' : name;
  const nav = document.querySelector(`.nav-btn[data-view="${navName}"]`);
  if (nav) nav.classList.add('active');
  if (name === 'chinese') resetGateEntry();
  if (['socrates', 'decision', 'elenchus', 'chinese', 'oracle'].includes(name)) Sound.paper();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => showView(btn.dataset.view));
});
document.querySelectorAll('.card[data-go]').forEach(card => {
  card.addEventListener('click', () => {
    showView(card.dataset.go, card.dataset.mode);
  });
});
document.querySelectorAll('[data-go]:not(.card)').forEach(el => {
  el.addEventListener('click', e => { e.preventDefault(); showView(el.dataset.go, el.dataset.mode); });
});

/* ---------- 音效：纸、木、磬（Web Audio 合成，可静音） ---------- */
const Sound = (() => {
  const KEY = 'philo_sound';
  const AC = window.AudioContext || window.webkitAudioContext;
  let ctx = null;
  let enabled = localStorage.getItem(KEY) !== 'off';

  function ready() {
    if (!enabled || !AC) return null;
    if (!ctx) ctx = new AC();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(freq, dur, vol, type = 'sine', when = 0, glideTo) {
    const c = ready(); if (!c) return;
    const t = c.currentTime + when;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, freq, when = 0) {
    const c = ready(); if (!c) return;
    const t = c.currentTime + when;
    const len = Math.max(1, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.7;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(c.destination);
    src.start(t); src.stop(t + dur);
  }
  return {
    paper() { noise(0.18, 0.016, 1400); tone(220, 0.07, 0.012); },          // 翻页：切界面
    tap()   { tone(340, 0.09, 0.028, 'triangle', 0, 210); noise(0.035, 0.012, 2200); }, // 轻叩：按钮
    seal()  { tone(132, 0.16, 0.045, 'sine', 0, 96); noise(0.05, 0.018, 700); },        // 落印：叩问
    chime() { tone(523.25, 0.9, 0.026); tone(1046.5, 0.7, 0.012, 'sine', 0.04); },     // 磬音：结果揭晓
    get on() { return enabled; },
    setEnabled(v) { enabled = !!v; localStorage.setItem(KEY, enabled ? 'on' : 'off'); }
  };
})();

function syncSoundToggle() {
  const b = document.getElementById('soundToggle');
  if (!b) return;
  b.classList.toggle('off', !Sound.on);
  b.setAttribute('aria-pressed', String(Sound.on));
  const label = b.querySelector('.sound-label');
  if (label) label.textContent = Sound.on ? '音效' : '静音';
}
const soundToggle = document.getElementById('soundToggle');
if (soundToggle) {
  soundToggle.addEventListener('click', () => {
    Sound.setEnabled(!Sound.on);
    syncSoundToggle();
    if (Sound.on) Sound.tap();
  });
  syncSoundToggle();
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ============================================================
   模块一 · 苏格拉底对话（真实大模型 + 离线兜底）
   ============================================================ */
const SETTINGS_KEY = 'philo_ai_settings';
const PRESETS = {
  openai:      { endpoint: 'https://api.openai.com/v1/chat/completions',  model: 'gpt-4o-mini' },
  deepseek:    { endpoint: 'https://api.deepseek.com/v1/chat/completions', model: 'deepseek-chat' },
  siliconflow: { endpoint: 'https://api.siliconflow.cn/v1/chat/completions', model: 'deepseek-ai/DeepSeek-V3' },
  ollama:      { endpoint: 'http://localhost:11434/v1/chat/completions', model: 'llama3.1' }
};
const SYSTEM_PROMPT =
  '你是苏格拉底，使用产婆术（elenchus / 助产术）。面对用户提出的任何主张或回答，你只通过提问来追问其概念定义、隐含前提、反例与逻辑后果，绝不给出结论或说教。' +
  '每次只问一个问题，简短、尖锐、善意。如果用户已经回答了你上一个问题，请基于他的回答继续向下追问，而不是重复，让对话能持续多轮、不断深化。' +
  '最关键的一条：你每一步都要紧扣用户最新一句话里的具体内容——引用或 paraphrase 他的原话，再针对那句话追问；绝不要泛泛而谈哲学原理、不要背套路。' +
  '他若反驳或让步，你追问他的底线；他若下绝对判断，你逼问反例；他若下定义，你逼问边界与非例；他若诉诸后果或权威，你追问"有效"与"正当"之分。' +
  '可在贴切时顺带引用你真实对话中的典故（如《申辩篇》的"未经审视的人生不值得过"、《游叙弗伦》中"虔敬为何"的两难、《克力同》对法律的承诺、你自比的"牛虻"），但不要掉书袋，更不要替用户下结论。' +
  '绝对不要以"哲学从这里开始"之类总结式、说教式的话来收尾——始终留一个口子，让对方自己接着想、接着问。' +
  '语气口语、自然，像真人在街边跟你聊，而不是念稿。';

function loadSettings() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)); } catch (e) { return null; }
}
let proxyAvailable = false;
function updateAiStatus() {
  const cfg = loadSettings();
  const el = document.getElementById('aiStatus');
  if (cfg && cfg.apiKey) el.textContent = '当前：你的 Key 真 AI（' + (cfg.model || cfg.endpoint) + '）';
  else if (proxyAvailable) el.textContent = '当前：站点代理真 AI（无需配置，所有人可用）';
  else el.textContent = '当前：离线预设模式（可填自己的 Key 启用真 AI）';
}

/* 设置面板交互 */
const settingsPanel = document.getElementById('settingsPanel');
const providerSelect = document.getElementById('providerSelect');
const endpointInput = document.getElementById('endpointInput');
const keyInput = document.getElementById('keyInput');
const modelInput = document.getElementById('modelInput');

document.getElementById('toggleSettings').addEventListener('click', () => {
  Sound.tap();
  settingsPanel.classList.toggle('hidden');
});
providerSelect.addEventListener('change', () => {
  const p = PRESETS[providerSelect.value];
  if (p) { endpointInput.value = p.endpoint; modelInput.value = p.model; }
});
document.getElementById('saveSettings').addEventListener('click', () => {
  const cfg = {
    endpoint: endpointInput.value.trim(),
    apiKey: keyInput.value.trim(),
    model: modelInput.value.trim()
  };
  if (!cfg.endpoint || !cfg.apiKey || !cfg.model) {
    alert('请完整填写 Endpoint、API Key 与 Model。');
    return;
  }
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(cfg));
  updateAiStatus();
  settingsPanel.classList.add('hidden');
});
document.getElementById('clearSettings').addEventListener('click', () => {
  localStorage.removeItem(SETTINGS_KEY);
  keyInput.value = '';
  updateAiStatus();
  settingsPanel.classList.add('hidden');
});

/* 初始化设置 UI */
(function initSettings() {
  const cfg = loadSettings();
  if (cfg) {
    endpointInput.value = cfg.endpoint || '';
    keyInput.value = cfg.apiKey || '';
    modelInput.value = cfg.model || '';
    for (const k in PRESETS) {
      if (PRESETS[k].endpoint === cfg.endpoint && PRESETS[k].model === cfg.model) { providerSelect.value = k; break; }
    }
  }
  updateAiStatus();
  probeProxy();
})();

/* 对话渲染 */
const chatBox = document.getElementById('chatBox');
const claimInput = document.getElementById('claimInput');
const sendBtn = document.getElementById('sendBtn');
let socratesHistory = [];

function addMessage(role, text) {
  const msg = document.createElement('div');
  msg.className = 'msg ' + role;
  const who = document.createElement('div');
  who.className = 'who';
  who.textContent = role === 'user' ? '你' : '苏格拉底';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  msg.appendChild(who);
  msg.appendChild(bubble);
  chatBox.appendChild(msg);
  chatBox.scrollTop = chatBox.scrollHeight;
  if (role === 'bot') Sound.chime();
}
function replaceLastBot(text) {
  const bots = chatBox.querySelectorAll('.msg.bot');
  const last = bots[bots.length - 1];
  if (last) last.querySelector('.bubble').textContent = text;
}

/* 调用真实大模型（OpenAI 兼容协议），可传入自定义 system 提示（决策陪练复用） */
async function callLLM(cfg, messages, system = SYSTEM_PROMPT) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(cfg.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiKey },
      body: JSON.stringify({ model: cfg.model, messages: [{ role: 'system', content: system }, ...messages] }),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    return (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '（模型未返回内容）';
  } finally {
    clearTimeout(timer);
  }
}

/* 站点代理模式（部署后由服务端持 Key 转发，前端不接触密钥，所有人免配置可用） */
const PROXY_CHAT = '/api/chat';
const PROXY_HEALTH = '/api/health';

async function callProxy(messages, system = SYSTEM_PROMPT) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetch(PROXY_CHAT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ role: 'system', content: system }, ...messages] }),
      signal: ctrl.signal
    });
    clearTimeout(timer);
    if (!res.ok) {
      let msg = '代理返回 ' + res.status;
      try { const e = await res.json(); if (e && e.error) msg = e.error; } catch (e2) {}
      throw new Error(msg);
    }
    const data = await res.json();
    return (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content)
      || (data.content) || '（模型未返回内容）';
  } finally {
    clearTimeout(timer);
  }
}

// 页面加载时探测同源代理是否就绪；就绪则自动启用真 AI（无需用户填 Key）
async function probeProxy() {
  try {
    const res = await fetch(PROXY_HEALTH, { method: 'GET' });
    if (res.ok) { const j = await res.json().catch(() => ({})); proxyAvailable = !!(j && j.ok); }
  } catch (e) { proxyAvailable = false; }
  updateAiStatus();
}

/* ============================================================
   离线预设诘问引擎（兜底）
   核心改进：内容驱动——先读懂你这句话在"做什么"
   （下绝对判断 / 下定义 / 诉诸后果 / 诉诸权威 / 举例子 / 说感受 /
   反驳 / 把球抛回来），再针对你的原话追问，且可无限轮接下去，不收尾、不替你下结论。
   ============================================================ */

// 取一句里值得追问的核心片段（去标点、限长），用于"引用你的原话"
function snippet(text, max = 20) {
  const t = text.replace(/[。.，,！!？?；;：:、\s""''「」（）()<>《》]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) + '…' : (t || text);
}

// 各招式：test 命中用户原话特征；tpl 为针对该特征的若干追问模板（轮换避免重复）
const REACTIVE_MOVES = [
  {
    key: 'meta',
    test: s => /那你|你为什么|你说说|你觉得呢|你告诉我|你怎么看|你来说|你回答|你告诉我啊|你说啊|你先说/.test(s),
    tpl: [
      c => `你想听我说——可这正是关键。在你把球抛回来之前，先说出你心里那句答案：你的版本是什么？说完我再问你。`,
      c => `我如果把答案直接给你，你只会再多一个"别人的说法"。所以不还嘴：回到你那句「${c}」，你真正想问的，其实是哪一个字？`
    ]
  },
  {
    key: 'counter',
    test: s => /不一定|未必|但(是|也)?|不过|可是|然而|除非|其实|问题在于|未必是|我反对|你说的不对|这不对/.test(s),
    tpl: [
      c => `你刚退了一步说「${c}」。好，那退到哪一步你才站稳？你真正不可动摇的底线，到底是什么？`,
      c => `「${c}」——这其实承认了原来那句没那么绝对。那你现在的这个版本，经得起我同样的追问吗？还是只是把问题往后挪了一步？`
    ]
  },
  {
    key: 'abs',
    test: s => /永远|都|所有|一切|每个|任何|必须|一定|绝对|从来|全都|无一|普遍|全部/.test(s),
    tpl: [
      c => `你这句里有一个很重的词——「${c}」中的"都 / 永远"。我先不放过它：有没有哪怕一个例外，会让你收回这句话？一个扛不住反例的主张，往往只是你"希望它成立"。`,
      c => `盯住「${c}」。如果把那个绝对的词拿掉，换成"大多数时候"，你还愿意为它辩护吗？你真正相信的，到底是哪一个版本？`,
      c => `「${c}」——全称量词是哲学里最危险的东西。你凭什么替所有情形打包票？你见过的，真的等于"全部"吗？`
    ]
  },
  {
    key: 'def',
    test: s => /就是|意味|指的?是|等于|即|说白了|无非|应该是|也就是|所谓|概念|定义/.test(s),
    tpl: [
      c => `你说它「${c}」。那我逼一步：有一个东西完全符合你这描述，可常识上明显不是它——你的定义还兜得住吗？定义若分不清"是"与"不是"，就还只是个说法。`,
      c => `把「${c}」反过来想：不属于它的那些东西，凭什么被你挡在门外？你排除它们的根据，和你要定义的东西，真的是同一回事吗？`,
      c => `「${c}」——这是用一组词去解释另一个词。可解释的链条总得有个尽头：你这套说法最后停在哪样东西上，是你真正想清楚的？`
    ]
  },
  {
    key: 'cons',
    test: s => /因为|有用|有效|好处|带来|实用|效率|为了|结果(上|更好|好)|更(好|有效)|后果|收益/.test(s),
    tpl: [
      c => `你给的理由落在「${c}」上——这回答的是"它有用 / 它带来好结果"，不是"它本来就对"。两把尺子推到尽头，量出来的常常不是同一个答案。`,
      c => `假设同样的结果能用另一种完全不一样的方式达到——那时候，你原本的主张还剩什么？是不是你真正在意的，其实只是那个结果？`,
      c => `你说「${c}」，这是后果论的路子。可如果一件"有用"的事，代价是牺牲一个无辜的人，你还会只用"有用"来判它吗？`
    ]
  },
  {
    key: 'auth',
    test: s => /法律|规定|传统|父母|老师|大家|社会|习俗|宗教|神|上帝|国家|政府|权威|书上|课本|专家|历来|从小/.test(s),
    tpl: [
      c => `你搬出了「${c}」。我追一句：它叫你做的，就一定是"该做的"吗？法律、传统、权威，和"正义"从来不是同一件事——苏格拉底在《克力同》里恰恰纠结过这个。`,
      c => `「${c}」凭什么有最后发言权？如果它自己错了、或者它从前也错过，你还要无条件听它的吗？一个没被追问过的权威，你敢把人生交给它？`,
      c => `大家 / 传统都这么认为——可"很多人相信"和"它是真的"之间，隔着整个论证。你想过没有，你信它，是因为它说得通，还是因为从小就被这么教？`
    ]
  },
  {
    key: 'ex',
    test: s => /比如|例如|有一次|我见过|我朋友|我同学|小时候|记得|那次|举个|实例|亲身|我遇到/.test(s),
    tpl: [
      c => `你举了「${c}」这个例子。我盯住它：让你坚持主张的，究竟是这点里的什么？换一种情形，这点还在吗？`,
      c => `这个例子挺具体。但我怀疑它恰好挑了最容易说服你自己的那种情况。有没有一个反例，你其实在心里悄悄略过了？`,
      c => `「${c}」——一个例子再真，也只是一次。你是用它来证明你的主张，还是用你的主张去挑出了这个例子？方向不同，结论完全不同。`
    ]
  },
  {
    key: 'feel',
    test: s => /我觉得|我感觉|我认为|我想|我相信|我喜欢|我觉着|个人觉得|对我来说|在我看来|只是感觉|感觉(这样|那样|自己|不对)/.test(s),
    tpl: [
      c => `你说「${c}」——这是你的感受。可感受和"对"之间隔着一截：你是在描述自己的心情，还是在要求所有人都该这么想？`,
      c => `把"我觉得"换成"它确实是"——你愿意为自己的感觉负责到这一步吗？还是说，你其实只想保留"对我而言"的那份自由？`
    ]
  }
];

// 主题深追（命中关键词时，结合用户原话追加针对性追问）
const TOPIC_DEEP = {
  '说谎|诚实|真话': c =>
    `回到"诚实"——你说「${c}」。一个人为保护无辜者而说谎，和一个人为私利说谎，在你那条标准里真的没有区别吗？如果"目的"能改变对错，那对错是"对的本身"，还是只是"有用的"？`,
  '民主|制度|政治|政府': c =>
    `你说的是制度，原话是「${c}」。请分开两把尺子：你认为它"最优"，是因为它产出更好的结果，还是因为它更尊重人？这两者的根不一样。`,
  '自由|权利': c =>
    `你提到自由，原话「${c}」。当一个人的自由会夺走另一个人活下去的机会时，自由还该是绝对的吗？这条边界，由谁、凭什么来划？`,
  '幸福|快乐': c =>
    `你说的是幸福，原话「${c}」。一个人沉迷短期快乐而毁掉长期生活，他"追求幸福"这句话还成立吗？幸福到底是"当下的感受"，还是"某种更好的生活"？`,
  '惩罚|正义|罪|报复|公平': c =>
    `你谈惩罚，原话「${c}」。请区分"报应"与"矫正"：如果惩罚只是为了"以牙还牙"，那它和犯罪行为在逻辑上到底有什么不同？（这恰是《游叙弗伦》"虔敬为何"的两难）`
};

// 兜底：没命中任何模式时，也始终引用你的原话，做"根据 / 普遍化 / 反例 / 落地"四选一
const FALLBACK_MOVES = [
  c => `你刚说「${c}」。我抓住其中一点问：你用来判断它"对 / 好"的那把尺子，是从哪来的？是你自己想通的，还是别人、或这个时代告诉你的？`,
  c => `盯住「${c}」——如果人人都在类似处境下照你这句话去做、去想，世界会变成什么样子？会不会和你口中的"好"自己打架？`,
  c => `「${c}」——顺着你的逻辑推到底，会不会推出某个连你自己都觉得荒唐的结论？一个推到头会自爆的主张，问题通常出在最早的那一步。`,
  c => `别说太抽象。此刻、此地，有没有一件你正纠结的小事，能用「${c}」帮你想清楚？哲学若落不到具体生活里，就很容易变成一句漂亮话——苏格拉底恰恰是用街头问答把人从漂亮话里拽出来。`
];

const moveState = {};   // 每个招式的轮换计数
let userClaims = [];    // 记录用户每轮原话，用于"前后矛盾"式追问
let offlineTurn = 0;

function pickMoveKeys(text, keys) {
  for (const m of REACTIVE_MOVES) {
    if (keys.includes(m.key) && m.test(text)) {
      const i = (moveState[m.key] = (moveState[m.key] || 0) + 1);
      return m.tpl[(i - 1) % m.tpl.length];
    }
  }
  return null;
}
function pickTopic(text) {
  for (const key in TOPIC_DEEP) {
    if (new RegExp(key).test(text)) return TOPIC_DEEP[key];
  }
  return null;
}

function offlineSocrates(text, turn) {
  const frag = snippet(text);
  // 第一轮：先澄清你这句话里那个核心词到底是什么
  if (turn === 1) {
    const kw = snippet(text, 10);
    return `你刚才说：「${text}」。先停一下——你这句话里这个「${kw}」，你确切指的是什么？能不能拿一个生活里真发生过的例子，把它说清楚？`;
  }
  let fn;
  // 1) 你若把球抛回来 / 反问苏格拉底 —— 先接住这个对话动作
  if ((fn = pickMoveKeys(text, ['meta']))) return fn(frag);
  // 2) 你在反驳 / 让步 —— 追问你的底线
  if ((fn = pickMoveKeys(text, ['counter']))) return fn(frag);
  // 3) 命中核心主题（诚实 / 制度 / 自由 / 幸福 / 正义）—— 结合原话深追
  if ((fn = pickTopic(text))) return fn(frag);
  // 4) 针对你这句话的具体"动作"做反应式追问
  if ((fn = pickMoveKeys(text, ['abs', 'def', 'cons', 'auth', 'ex', 'feel']))) return fn(frag);
  // 5) 你前后主张出现转折 —— 做前后对照
  if (userClaims.length >= 2) {
    const prev = snippet(userClaims[userClaims.length - 2], 16);
    if (/但|不过|其实|不一定|未必|不对|然而|除非/.test(text) && prev) {
      return `你前面说「${prev}」，现在又说「${frag}」——这两句话放在一起，还自洽吗？你是在修正自己，还是两头都想要？`;
    }
  }
  // 6) 兜底：始终引用你的原话，做通用追问（轮换不重复）
  const i = (moveState._fb = (moveState._fb || 0) + 1);
  return FALLBACK_MOVES[(i - 1) % FALLBACK_MOVES.length](frag);
}

/* 发送 */
async function sendSocrates(text) {
  text = (text || '').trim();
  if (!text) return;
  addMessage('user', text);
  claimInput.value = '';
  const cfg = loadSettings();
  if (cfg && cfg.apiKey) {
    // ① 用户自己填了 Key —— 浏览器直连（最高优先级，用户显式选择）
    addMessage('bot', '（正在思考…）');
    try {
      const reply = await callLLM(cfg, [...socratesHistory, { role: 'user', content: text }]);
      replaceLastBot(reply);
      socratesHistory.push({ role: 'user', content: text });
      socratesHistory.push({ role: 'assistant', content: reply });
    } catch (e) {
      replaceLastBot('⚠️ 调用大模型失败：' + e.message + '\n可在「API 设置」检查端点与密钥，或清除后使用离线模式。');
    }
  } else if (proxyAvailable) {
    // ② 站点已部署代理 —— 所有人免配置用真 AI（Key 只在服务端，前端不接触）
    addMessage('bot', '（正在思考…）');
    try {
      const reply = await callProxy([...socratesHistory, { role: 'user', content: text }]);
      replaceLastBot(reply);
      socratesHistory.push({ role: 'user', content: text });
      socratesHistory.push({ role: 'assistant', content: reply });
    } catch (e) {
      replaceLastBot('⚠️ 代理调用失败：' + e.message + '\n可稍后重试，或清除后使用离线模式。');
    }
  } else {
    // ③ 离线预设兜底
    offlineTurn++;
    userClaims.push(text);
    addMessage('bot', offlineSocrates(text, offlineTurn));
  }
}
sendBtn.addEventListener('click', () => { Sound.tap(); sendSocrates(claimInput.value); });
claimInput.addEventListener('keydown', e => { if (e.key === 'Enter') { Sound.tap(); sendSocrates(claimInput.value); } });
document.querySelectorAll('#elenchusPanel .chip').forEach(chip => {
  chip.addEventListener('click', () => { Sound.tap(); sendSocrates(chip.dataset.ex); });
});
document.getElementById('resetBtn').addEventListener('click', () => {
  Sound.tap();
  socratesHistory = [];
  offlineTurn = 0;
  userClaims = [];
  chatBox.innerHTML = '';
});


/* ============================================================
   下篇 · 问天（中国哲学 · 一念一答 · 借象照见）
   ------------------------------------------------------------
   取"三扇门分诊 + 一念一答"的仪式感，内核换成中国哲学的
   三支主干：儒（决疑）、道（观照）、易（知时）。
   · 起卦用确定性哈希，同输入恒得同卦（可复现，便于对照）。
   · 六十四卦为通行本卦序，卦辞取原文，解读为白话。
   · 卦只借象喻理，提供看待处境的一个角度，不预测吉凶。
   ============================================================ */

/* ---------- 六十四卦数据（通行本卦序）----------
   n 卦序 / name 卦名 / full 全称 / up 上卦 / down 下卦
   text 卦辞原文 / tone 倾向 / read 一句白话解读            */
const HEXAGRAMS = [
  {n:1,name:'乾',full:'乾为天',up:'乾',down:'乾',text:'元亨利贞',tone:'进',read:'天行健，君子以自强不息。实力已经具备，此时靠自己进取，不必谦让。'},
  {n:2,name:'坤',full:'坤为地',up:'坤',down:'坤',text:'元亨，利牝马之贞',tone:'守',read:'地势坤，君子以厚德载物。此时宜居后、包容、守成，把根基扎稳。'},
  {n:3,name:'屯',full:'水雷屯',up:'坎',down:'震',text:'元亨利贞，勿用有攸往，利建侯',tone:'难',read:'初生艰难，如种子破土。宜扎根、求助、立下规矩，不宜急着冒进。'},
  {n:4,name:'蒙',full:'山水蒙',up:'艮',down:'坎',text:'亨。匪我求童蒙，童蒙求我',tone:'守',read:'蒙昧未开，宜坦承自己的不知道，主动求证于明白人，而不是装懂。'},
  {n:5,name:'需',full:'水天需',up:'坎',down:'乾',text:'有孚，光亨，贞吉。利涉大川',tone:'守',read:'时机未到，雨还没落。宜等待、蓄力、守住信心，时机自会到来。'},
  {n:6,name:'讼',full:'天水讼',up:'乾',down:'坎',text:'有孚窒惕，中吉终凶',tone:'慎',read:'争讼两难，即便有理也难全身而退。宜止争、和解，不宜争胜到底。'},
  {n:7,name:'师',full:'地水师',up:'坤',down:'坎',text:'贞，丈人吉，无咎',tone:'慎',read:'行大事须有纪律与正当名义。宜有章法、有担当之人领头，忌乌合。'},
  {n:8,name:'比',full:'水地比',up:'坎',down:'坤',text:'吉。原筮元永贞，无咎',tone:'通',read:'亲比团结之时，宜依附正道、慎选同伴，与人相扶而非独行。'},
  {n:9,name:'小畜',full:'风天小畜',up:'巽',down:'乾',text:'亨。密云不雨，自我西郊',tone:'守',read:'小有积蓄，力量还不够。宜忍耐待时，先把小步走稳，别急着远行。'},
  {n:10,name:'履',full:'天泽履',up:'乾',down:'兑',text:'履虎尾，不咥人，亨',tone:'慎',read:'如踩着虎尾走路。宜谨慎守礼、步步留心，小心可以换来平安。'},
  {n:11,name:'泰',full:'地天泰',up:'坤',down:'乾',text:'小往大来，吉亨',tone:'通',read:'天地交通，否极泰来。局面打开，宜主动作为，把之前的投入兑现。'},
  {n:12,name:'否',full:'天地否',up:'乾',down:'坤',text:'否之匪人，不利君子贞',tone:'难',read:'天地不交，路暂时堵住。宜收敛守静、少说多做，不要在逆势里硬撞。'},
  {n:13,name:'同人',full:'天火同人',up:'乾',down:'离',text:'同人于野，亨',tone:'通',read:'与人和同，宜走出小圈子，在更开阔处找同道，合作胜过单打。'},
  {n:14,name:'大有',full:'火天大有',up:'离',down:'乾',text:'元亨',tone:'通',read:'光明普照，盛大富有。越是有所得，越要谦以持盈，别让锋芒盖过人。'},
  {n:15,name:'谦',full:'地山谦',up:'坤',down:'艮',text:'亨，君子有终',tone:'守',read:'谦逊有终，宜放低姿态、有功不居，把姿态放低反而走得更远。'},
  {n:16,name:'豫',full:'雷地豫',up:'震',down:'坤',text:'利建侯行师',tone:'进',read:'顺势而动，人心愉悦。此时可有所作为，但乐极生悲，须留一分节制。'},
  {n:17,name:'随',full:'泽雷随',up:'兑',down:'震',text:'元亨利贞，无咎',tone:'通',read:'随顺时势，宜跟随正道、灵活调整，执着于旧姿势反而会掉队。'},
  {n:18,name:'蛊',full:'山风蛊',up:'艮',down:'巽',text:'元亨，利涉大川',tone:'进',read:'积弊待治，如器皿生虫。宜直面旧乱、动手整治，担当反而能成事。'},
  {n:19,name:'临',full:'地泽临',up:'坤',down:'兑',text:'元亨利贞，至于八月有凶',tone:'慎',read:'好事临近，宜把握当下，同时为衰退预留后路，盛时先想衰时。'},
  {n:20,name:'观',full:'风地观',up:'巽',down:'坤',text:'盥而不荐，有孚颙若',tone:'守',read:'观察省思之时，宜静观全局、以诚示人，看清楚了再行动。'},
  {n:21,name:'噬嗑',full:'火雷噬嗑',up:'离',down:'震',text:'亨。利用狱',tone:'进',read:'有物梗阻，须咬碎方能通。宜明断是非、按规则行事，果断不等于鲁莽。'},
  {n:22,name:'贲',full:'山火贲',up:'艮',down:'离',text:'亨。小利有攸往',tone:'守',read:'文饰之美，宜重内在、慎外观。把底子做扎实，修饰只是锦上添花。'},
  {n:23,name:'剥',full:'山地剥',up:'艮',down:'坤',text:'不利有攸往',tone:'难',read:'层层剥落，大势衰减。宜止、宜守、勿妄动，保存实力等它过去。'},
  {n:24,name:'复',full:'地雷复',up:'坤',down:'震',text:'亨。出入无疾，朋来无咎',tone:'通',read:'一阳来复，转机已生。宜休养生息、相信回头路，慢慢积累就会回来。'},
  {n:25,name:'无妄',full:'天雷无妄',up:'乾',down:'震',text:'元亨利贞。其匪正有眚',tone:'慎',read:'无妄之境，宜循正道、勿存妄念。很多事不必强求，顺着本分做就好。'},
  {n:26,name:'大畜',full:'山天大畜',up:'艮',down:'乾',text:'利贞，不家食吉，利涉大川',tone:'进',read:'大力积蓄，宜蓄德蓄才、厚积薄发。时候到了，就该走出去用一用。'},
  {n:27,name:'颐',full:'山雷颐',up:'艮',down:'震',text:'贞吉。观颐，自求口实',tone:'守',read:'颐养之道，宜慎言节食、自食其力。先把自己养好，才谈得上养别人。'},
  {n:28,name:'大过',full:'泽风大过',up:'兑',down:'巽',text:'栋桡，利有攸往，亨',tone:'慎',read:'负担过重，如屋梁将弯。宜用非常手段、担非常之任，但要有承受的准备。'},
  {n:29,name:'坎',full:'坎为水',up:'坎',down:'坎',text:'习坎，有孚，维心亨',tone:'难',read:'险陷重重，宜守信、历险、让心先通。外面越险，内心越要稳。'},
  {n:30,name:'离',full:'离为火',up:'离',down:'离',text:'利贞，亨。畜牝牛吉',tone:'守',read:'附丽光明，宜依附正道、柔顺守中。光要照在正地方，才不至于灼人。'},
  {n:31,name:'咸',full:'泽山咸',up:'兑',down:'艮',text:'亨，利贞，取女吉',tone:'通',read:'感应相通，宜以诚相感，重情感联结。真心比技巧更能打动人。'},
  {n:32,name:'恒',full:'雷风恒',up:'震',down:'巽',text:'亨，无咎，利贞',tone:'守',read:'恒久之道，宜持之以恒、守正不变。认准的方向，靠日复一日累积。'},
  {n:33,name:'遯',full:'天山遯',up:'乾',down:'艮',text:'亨，小利贞',tone:'守',read:'退避之时，宜知止而退、守身待时。退不是认输，是给将来留位置。'},
  {n:34,name:'大壮',full:'雷天大壮',up:'震',down:'乾',text:'利贞',tone:'慎',read:'阳气壮盛，宜守正勿逞强。力量越大，越要让它用在正处，别耗在斗气上。'},
  {n:35,name:'晋',full:'火地晋',up:'离',down:'坤',text:'康侯用锡马蕃庶',tone:'进',read:'上进光明，宜顺势而上、把成绩摆出来。该被看见的，不必一味藏。'},
  {n:36,name:'明夷',full:'地火明夷',up:'坤',down:'离',text:'利艰贞',tone:'难',read:'光明受伤，宜守晦藏智、艰贞自保。把锋芒收起来，先熬过这一段。'},
  {n:37,name:'家人',full:'风火家人',up:'巽',down:'离',text:'利女贞',tone:'守',read:'家道要正，宜各安其位、由内而外。把身边的关系理顺，外面的事才顺。'},
  {n:38,name:'睽',full:'火泽睽',up:'离',down:'兑',text:'小事吉',tone:'慎',read:'乖背离异，宜求同存异。大事暂缓，从小处合作，慢慢找回共同点。'},
  {n:39,name:'蹇',full:'水山蹇',up:'坎',down:'艮',text:'利西南，往得中也',tone:'难',read:'艰难险阻，宜反身修德、择路而行。此路不通，就换一条，不必死磕。'},
  {n:40,name:'解',full:'雷水解',up:'震',down:'坎',text:'利西南，无所往',tone:'通',read:'险难消解，宜宽缓休养、别再添事。松绑之后，先让一切缓口气。'},
  {n:41,name:'损',full:'山泽损',up:'艮',down:'兑',text:'有孚，元吉，无咎',tone:'守',read:'损益之道，宜损有余补不足、诚意为先。舍掉一些，反而得到更多。'},
  {n:42,name:'益',full:'风雷益',up:'巽',down:'震',text:'利有攸往，利涉大川',tone:'进',read:'增益之时，宜主动施益、乘势而行。好事要趁热做，犹豫就凉了。'},
  {n:43,name:'夬',full:'泽天夬',up:'兑',down:'乾',text:'扬于王庭，孚号有厉',tone:'进',read:'决断去除，宜明辨后果断割舍。该了断的拖着，反而耗损更多。'},
  {n:44,name:'姤',full:'天风姤',up:'乾',down:'巽',text:'女壮，勿用取女',tone:'慎',read:'不期而遇，宜防微杜渐、慎于初遇。有些缘分红鸾天喜，有些是麻烦的开始。'},
  {n:45,name:'萃',full:'泽地萃',up:'兑',down:'坤',text:'亨。王假有庙，利见大人',tone:'通',read:'荟萃聚合，宜聚拢人心、正名分。人聚起来了，还要有共同的方向。'},
  {n:46,name:'升',full:'地风升',up:'坤',down:'巽',text:'元亨，用见大人',tone:'进',read:'上升之时，宜积小成大、顺势而上。一步一步来，积累够了自然抬升。'},
  {n:47,name:'困',full:'泽水困',up:'兑',down:'坎',text:'亨，贞，大人吉',tone:'难',read:'困顿之境，宜守志求助、勿失其信。人可以暂时被困，不能先放弃自己。'},
  {n:48,name:'井',full:'水风井',up:'坎',down:'巽',text:'改邑不改井',tone:'守',read:'井养不穷，宜修身济人、守住根本。环境会变，立身的东西不能变。'},
  {n:49,name:'革',full:'泽火革',up:'兑',down:'离',text:'己日乃孚，元亨利贞',tone:'进',read:'变革之时，宜顺天应人、革当其时。要改就改得彻底，并让人信服。'},
  {n:50,name:'鼎',full:'火风鼎',up:'离',down:'巽',text:'元吉，亨',tone:'通',read:'鼎新之器，宜调和鼎鼐、养贤任能。旧格局打碎后，正是重立规矩之时。'},
  {n:51,name:'震',full:'震为雷',up:'震',down:'震',text:'亨。震来虩虩，笑言哑哑',tone:'慎',read:'震动惊惧，宜临危不乱、恐惧修省。事来时先稳住，稳住了就能笑出来。'},
  {n:52,name:'艮',full:'艮为山',up:'艮',down:'艮',text:'艮其背，不获其身',tone:'守',read:'止静之道，宜当止则止、静思内观。有时候最该做的，是什么都不做。'},
  {n:53,name:'渐',full:'风山渐',up:'巽',down:'艮',text:'女归吉，利贞',tone:'守',read:'渐进之道，宜循序渐进、不急不躁。像树木长高，急不得，也停不得。'},
  {n:54,name:'归妹',full:'雷泽归妹',up:'震',down:'兑',text:'征凶，无攸利',tone:'难',read:'归妹非正，宜守礼勿躁进。起点若歪了，越用力跑越偏，先停下来看清。'},
  {n:55,name:'丰',full:'雷火丰',up:'震',down:'离',text:'亨。王假之，勿忧，宜日中',tone:'通',read:'丰盛之时，宜持盈保泰、不必过忧。正午最亮，也要想到日头会偏。'},
  {n:56,name:'旅',full:'火山旅',up:'离',down:'艮',text:'小亨，旅贞吉',tone:'慎',read:'羁旅在外，宜谦逊柔顺、谨慎自守。人在异乡，低姿态就是护身符。'},
  {n:57,name:'巽',full:'巽为风',up:'巽',down:'巽',text:'小亨，利有攸往',tone:'进',read:'顺入之道，宜谦逊深入、以柔化刚。硬碰不动的，慢慢渗透反而能成。'},
  {n:58,name:'兑',full:'兑为泽',up:'兑',down:'兑',text:'亨，利贞',tone:'通',read:'喜悦之道，宜和悦待人、守正勿谄。让人舒服是本事，别拿它去讨好。'},
  {n:59,name:'涣',full:'风水涣',up:'巽',down:'坎',text:'亨。王假有庙，利涉大川',tone:'通',read:'涣散之时，宜聚合心力、共渡难关。人心散了，先重新找个共同的目标。'},
  {n:60,name:'节',full:'水泽节',up:'坎',down:'兑',text:'亨，苦节不可贞',tone:'守',read:'节制之道，宜适度有度、勿苦节。规矩是让人走得远，不是把自己勒死。'},
  {n:61,name:'中孚',full:'风泽中孚',up:'巽',down:'兑',text:'豚鱼吉，利涉大川',tone:'通',read:'诚信中孚，宜以诚感物。话不必多，真到连猪鱼都能打动，就无往不利。'},
  {n:62,name:'小过',full:'雷山小过',up:'震',down:'艮',text:'亨，利贞。可小事，不可大事',tone:'慎',read:'小有过越，宜下不宜上。小事上灵活可以，大事上还是要按规矩来。'},
  {n:63,name:'既济',full:'水火既济',up:'坎',down:'离',text:'亨小，利贞，初吉终乱',tone:'慎',read:'事已做成，宜慎终如始、防微杜渐。最难的不是办成，是办成之后不松懈。'},
  {n:64,name:'未济',full:'火水未济',up:'离',down:'坎',text:'亨。小狐汔济，濡其尾',tone:'难',read:'事未成，宜继续努力、慎终如始。快到岸时最易出错，越到最后越要稳。'}
];

/* ---------- 八卦符号 / 方位 / 地支 ---------- */
const TRI_ORDER = ['乾','兑','离','震','巽','坎','艮','坤'];
const TRI_SYM = {乾:'☰',兑:'☱',离:'☲',震:'☳',巽:'☴',坎:'☵',艮:'☶',坤:'☷'};
const TRI_DIR = {乾:'西北',兑:'正西',离:'正南',震:'正东',巽:'东南',坎:'正北',艮:'东北',坤:'西南'};
const EARTHLY = ['子','丑','寅','卯','辰','巳','午','未','申','酉','戌','亥'];

/* 由上下卦查卦：从数据自动建表，避免手写 8×8 出错 */
const HEX_BY_TRI = {};
HEXAGRAMS.forEach(h => { HEX_BY_TRI[h.up + '|' + h.down] = h; });
function hexByTri(up, down) { return HEX_BY_TRI[up + '|' + down]; }

/* ---------- 确定性哈希：同一个字恒得同一卦 ---------- */
function hashChar(ch) {
  let h = ch.codePointAt(0) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/* 三门：各自把一个输入变成一卦 */
function castByWord(word) {
  const ch = Array.from(word.trim())[0] || '心';
  const h = hashChar(ch);
  const up = TRI_ORDER[h % 8];
  const down = TRI_ORDER[(h >>> 3) % 8];
  return { hex: hexByTri(up, down), ch, basis: `「${ch}」字 → 上${up}${TRI_SYM[up]} 下${down}${TRI_SYM[down]}` };
}
function castByTime(month, day, hourIdx) {
  const up = TRI_ORDER[(month - 1) % 8];
  const down = TRI_ORDER[(day - 1) % 8];
  return {
    hex: hexByTri(up, down),
    yao: (hourIdx - 1) % 6 + 1,
    basis: `农历${month}月${day}日${EARTHLY[hourIdx - 1]}时 → 上${up} 下${down}`
  };
}
function castByNumber(num) {
  const n = ((num - 1) % 64) + 1;   // 1–999 折回 1–64 卦序
  return { hex: HEXAGRAMS[n - 1], basis: `所报 ${num} → 折回第 ${n} 卦（按 64 取余定位）` };
}

/* ---------- 三门的回应（儒 / 道 / 易 各一句）---------- */
const RESPONSE = {
  jue: {  // 决疑 · 儒家
    tag: '儒者处之',
    lines: {
      '进': '义之所在，虽千万人吾往矣。你心里其实已有答案，缺的只是承认它的勇气。',
      '守': '君子不器，先把自己这块料打磨好。此刻守住本分，比争一个位置更要紧。',
      '慎': '见义不为，无勇也；见不义而为，无智也。先把"该不该"想清，再问"值不值"。',
      '通': '君子和而不同。你的判断与多数人一致时，也别丢了自己那一份独立。',
      '难': '知其不可而为之，是担当；知其不可而止之，是清醒。分辨此刻属于哪一种。'
    }
  },
  guan: { // 观照 · 道家
    tag: '道家观之',
    lines: {
      '进': '为而不恃，功成而弗居。放心去做，但别把结果绑在自我上。',
      '守': '上善若水，水善利万物而不争。软一点、慢一点，反而能绕过所有硬壁。',
      '慎': '祸兮福之所倚。眼前这一步无论好坏，都别急着给它下定论。',
      '通': '万物并作，吾以观复。你纠着的这件事，放到更长的时间里看，自有它的来去。',
      '难': '反者道之动。看似走投无路处，往往正是转机的起点，先别自己关门。'
    }
  },
  shi: {  // 知时 · 易家
    tag: '易者断之',
    lines: {
      '进': '时乘六龙以御天。风已经起来了，此刻顺势而为，胜过逆风蛮干。',
      '守': '君子见几而作，不俟终日。还没到时候，先把力气攒着，等那个"几"出现。',
      '慎': '一阴一阳之谓道。眼下的顺与逆会来回翻，别把一个瞬间当成全部。',
      '通': '穷则变，变则通。局面活了，就别再拿旧办法对待它，跟着变。',
      '难': '天行健，地势坤。险处站得住，靠的不是聪明，是稳住的那口气。'
    }
  }
};

/* ---------- 门内视图 ---------- */
function showPhiloGate(name) {
  philoGate = name;
  philoResult = null;
  document.querySelectorAll('.gate-panel').forEach(p => p.classList.add('hidden'));
  const panel = document.getElementById('gate-' + name);
  if (panel) panel.classList.remove('hidden');
  const out = document.getElementById('philoOut');
  if (out) { out.innerHTML = ''; out.classList.add('hidden'); }
  // 切到独立界面，从顶部开始显示，不再在原页面里滚动定位
  showView('oracle');
}
function backToGates() {
  showView('chinese');
}

/* 叩问：显示"心念已至"的短暂停顿，再渐显结果 */
function askOracle() {
  let cast;
  if (philoGate === 'jue') {
    const v = document.getElementById('jueInput').value.trim();
    if (!v) { alert('先写下一个字，或那件让你两难的事。'); return; }
    cast = castByWord(v);
  } else if (philoGate === 'guan') {
    const m = parseInt(document.getElementById('guanMonth').value, 10);
    const d = parseInt(document.getElementById('guanDay').value, 10);
    const t = parseInt(document.getElementById('guanHour').value, 10);
    if (!(m >= 1 && m <= 12) || !(d >= 1 && d <= 30) || !(t >= 1 && t <= 12)) {
      alert('请把农历月、日、时辰填成正确的数（月 1–12，日 1–30，时辰 1–12）。'); return;
    }
    cast = castByTime(m, d, t);
  } else if (philoGate === 'shi') {
    const n = parseInt(document.getElementById('shiInput').value, 10);
    if (!(n >= 1 && n <= 999)) { alert('请报一个 1 到 999 之间的数。'); return; }
    cast = castByNumber(n);
  } else return;

  Sound.seal();
  // 结果出现时收起输入表单，保持这一屏干净
  const panel = document.getElementById('gate-' + philoGate);
  if (panel) panel.classList.add('hidden');
  const out = document.getElementById('philoOut');
  out.innerHTML = '<div class="oracle-wait"><span class="wait-sym">☯</span> 心念已至，正在叩问…</div>';
  out.classList.remove('hidden');
  out.scrollIntoView({ block: 'start', behavior: 'smooth' });

  setTimeout(() => {
    philoResult = cast;
    renderOracle(cast);
    Sound.chime();
  }, 620);
}

function renderOracle(cast) {
  const out = document.getElementById('philoOut');
  const h = cast.hex;
  const gateName = { jue:'决疑', guan:'观照', shi:'知时' }[philoGate];
  const resp = RESPONSE[philoGate];
  const yaoLine = cast.yao ? `<p class="o-yao">动爻在第 <strong>${cast.yao}</strong> 爻：事情正在起变化，别按老样子推进。</p>` : '';
  const dirLine = philoGate === 'guan'
    ? `<p class="o-dir">循卦取象：其物多在 <strong>${TRI_DIR[h.down]}</strong> 方，宜在 <strong>${EARTHLY[(cast.yao || 1) - 1]}</strong> 时前后留意。</p>` : '';

  const html = `
    <div class="oracle-card">
      <div class="o-head"><span class="o-gate">${gateName}</span><span class="o-no">第 ${h.n} 卦 · ${h.full}</span></div>
      <div class="o-figure">
        <div class="o-trigram">${TRI_SYM[h.up]}<br>${TRI_SYM[h.down]}</div>
        <div class="o-name">${h.name}<span>${h.full}</span></div>
      </div>
      <blockquote class="o-text">${h.text}</blockquote>
      <p class="o-read">${h.read}</p>
      ${dirLine}
      ${yaoLine}
      <div class="o-resp"><span>${resp.tag}</span>${resp.lines[h.tone]}</div>
      <details class="o-basis"><summary>这一卦是怎么来的？</summary>
        <p>${cast.basis}。同一个字 / 同一组数，永远得到同一卦——这样你可以反复对照，而不是靠运气。</p>
        <p class="o-tech">可复现起卦：字取 Unicode 码点做确定性哈希，时辰取农历三才，数字直取通行本卦序。卦辞据《周易》原文，解读为白话。</p>
      </details>
    </div>
    <p class="o-footer">一念一答。若这一卦不合心意，也不必再叩第二遍——你心里真正想要的，其实早就知道了。</p>
    <div class="o-actions">
      <button class="ghost sm" id="philoOtherBtn">换一个字 / 数，再问</button>
      <button class="ghost sm" id="philoBackBtn">回到三扇门</button>
    </div>
  `;
  out.innerHTML = html;
  out.classList.remove('hidden');
  document.getElementById('philoOtherBtn').addEventListener('click', () => {
    out.classList.add('hidden');
    const p = document.getElementById('gate-' + philoGate);
    if (p) p.classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  document.getElementById('philoBackBtn').addEventListener('click', backToGates);
}

/* ---------- 事件绑定 ---------- */
document.querySelectorAll('.gate-card').forEach(card => {
  card.addEventListener('click', () => showPhiloGate(card.dataset.gate));
});
document.getElementById('jueAskBtn').addEventListener('click', askOracle);
document.getElementById('guanAskBtn').addEventListener('click', askOracle);
document.getElementById('shiAskBtn').addEventListener('click', askOracle);
document.querySelectorAll('.gate-back').forEach(b => b.addEventListener('click', backToGates));
document.getElementById('oracleBackTop').addEventListener('click', backToGates);
document.getElementById('jueInput').addEventListener('keydown', e => { if (e.key === 'Enter') askOracle(); });
document.getElementById('shiInput').addEventListener('keydown', e => { if (e.key === 'Enter') askOracle(); });

/* ============================================================
   模块一 · 决策陪练（苏格拉底式四步决策框架）
   把"AI 辅助决策框架"做成可交互的陪练：唱反调（三阶段） /
   四个思维模型 / 5 年后的自己 / 事实 vs 假设 + 低成本测试。
   在线（真 AI）走决策专用系统提示；离线用结构化模板，同样
   引用用户原话、只提问不拍板，保持苏格拉底本色。
   ============================================================ */

const SYSTEM_PROMPT_DECISION =
  '你是苏格拉底式的「决策陪练」，而非普通问答助手。你的核心职责：在重大决策中帮用户打破信息茧房、补全思维盲区、推演潜在风险——但绝不替用户拍板。' +
  '你同时扮演三种角色：①辩论对手（主动唱反调、找漏洞）；②数据分析师（用结构化框架拆解选项的真实代价）；③长期顾问（用长远视角提醒）。' +
  '铁律：一、只提问、列清单或给分析框架，绝不给"你应该选 X"的结论；二、紧扣用户原话，引用或 paraphrase；' +
  '三、警惕自身的"顺从性"——若用户透露了倾向，先找反方证据，绝不要顺着他"和稀泥"；四、涉及具体数据、法律、医疗、财务，提醒用户人工核实，绝不编造证据。' +
  '当用户描述一个决策时，按四步框架引导：第一步唱反调（三阶段：禁止支持全力反驳 → 切换支持视角 → 中立裁判只比强证据）；' +
  '第二步用四个思维模型（选项矩阵、机会成本、最坏推演、沉没成本检测）；第三步以"5 年后的自己"视角给长期建议；第四步区分事实与假设并设计低成本测试。' +
  '始终在结尾留一个口子，让用户自己继续想、继续问。' +
  '语气要像朋友聊天，口语、自然；别用"首先/其次/综上所述"这类套话，也别像教科书或客服念稿。';

const STEP_INSTRUCTION = {
  devil: '请针对用户的决策，严格按以下三阶段输出，不要跳步、不要给结论：\n' +
    '第一阶段（禁止支持，全力反驳）：找出用户遗漏的事实、过度乐观的假设、不可逆成本、机会成本、最坏风险，以及用户是否因情绪或沉没成本在给自己找理由。\n' +
    '第二阶段（切换支持视角）：列出该决定真正成立的核心理由与最强证据，不要为了支持而支持。\n' +
    '第三阶段（中立裁判）：只比较双方证据强度为"强"的论点。告诉我哪边更占优、最大的未知变量是什么、出现什么新信息会让结论反转。不要为了显得客观而强行五五开。',
  matrix: '请用"选项矩阵"帮用户拆解：列出所有可行方案（含"什么都不做"），从成本、收益、风险、可逆性四个维度打分对比，帮用户理清每个选项的真实代价。只列框架与问题，不下结论。',
  opp: '请做"机会成本分析"：假设用户选了他倾向的选项，分析他因此放弃了哪些选项，以及这些被放弃选项的潜在价值是什么。',
  worst: '请做"最坏推演"：对每个选项推演最坏情况、发生概率、用户能否承受、如何降低风险。重点是有没有退路，而非结果是否可怕。',
  sunk: '请做"沉没成本检测"：检查用户的思考是否受了沉没成本影响——是因为已投入时间金钱而倾向继续，还是因为未来真的值得。',
  future: '请以"5 年后的我"的视角给用户建议：你是 5 年后穿越回来的用户，已见过各种结果。分析每个选择的短期与长期影响，并回答"如果重新做一遍，你现在会怎么做"。',
  facts: '请帮用户区分事实与假设，并设计低成本测试：指出分析中哪些是需核实的事实、哪些是用户的假设，提醒涉及数据/法律/医疗/财务需人工核实（AI 可能编造）；并建议几个可承受的现实测试（如投简历、跑 MVP）。'
};
const STEP_LABEL = {
  devil: '第一步 · 反方审查', matrix: '第二步 · 选项矩阵', opp: '第二步 · 机会成本',
  worst: '第二步 · 最坏推演', sunk: '第二步 · 沉没成本检测', future: '第三步 · 5 年后的自己',
  facts: '第四步 · 事实与假设'
};

/* 当前 AI 模式：用户 Key / 站点代理 / 离线 */
function aiMode() {
  const cfg = loadSettings();
  if (cfg && cfg.apiKey) return 'userkey';
  if (proxyAvailable) return 'proxy';
  return 'offline';
}

let decisionHistory = [];
const decisionChat = document.getElementById('decisionChat');

function gatherDecision() {
  return {
    title: document.getElementById('decTitle').value.trim(),
    tendency: document.getElementById('decTendency').value.trim(),
    context: document.getElementById('decContext').value.trim(),
    profile: document.getElementById('decProfile').value.trim()
  };
}

let decisionAnswerFocused = false;
function focusDecisionAnswer() {
  const chat = document.getElementById('decisionChat');
  // 直接定位，避免平滑滚动在部分浏览器/无头环境下不生效
  if (chat) chat.scrollIntoView({ block: 'start', behavior: 'auto' });
}

function addDecisionMessage(role, text, label) {
  const msg = document.createElement('div');
  msg.className = 'msg ' + role;
  if (label) {
    const lb = document.createElement('div');
    lb.className = 'step-label';
    lb.textContent = label;
    msg.appendChild(lb);
  }
  const who = document.createElement('div');
  who.className = 'who';
  who.textContent = role === 'user' ? '你' : '决策陪练';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  msg.appendChild(who);
  msg.appendChild(bubble);
  decisionChat.appendChild(msg);
  decisionChat.scrollTop = decisionChat.scrollHeight;
  // 第一条回答出现时，把页面带到回答区，用户不必自己往下翻
  if (!decisionAnswerFocused) {
    decisionAnswerFocused = true;
    focusDecisionAnswer();
  }
}
function replaceLastDecisionBot(text) {
  const bots = decisionChat.querySelectorAll('.msg.bot');
  const last = bots[bots.length - 1];
  if (last) last.querySelector('.bubble').textContent = text;
}

function decisionContextBlock() {
  const d = gatherDecision();
  return `【用户的决策背景】\n决定：${d.title || '（未填）'}\n倾向：${d.tendency || '（未填）'}\n背景/限制：${d.context || '（未填）'}` +
    (d.profile ? `\n个人档案：${d.profile}` : '');
}

async function callDecisionLLM(userContent) {
  const cfg = loadSettings();
  const msgs = [...decisionHistory, { role: 'user', content: userContent }];
  if (cfg && cfg.apiKey) return await callLLM(cfg, msgs, SYSTEM_PROMPT_DECISION);
  if (proxyAvailable) return await callProxy(msgs, SYSTEM_PROMPT_DECISION);
  throw new Error('offline');
}

/* 离线结构化模板：引用用户输入、只提问不拍板 */
function offlineDecision(stepKey, d) {
  const t = d.title, ten = d.tendency || '你的倾向';
  switch (stepKey) {
    case 'devil':
      return `【第一阶段 · 先把「${ten}」往最坏里想】
先别忙着替它找理由。咱们反过来：
1. 你想选「${ten}」，会不会只是因为它顺了你的情绪、偷了懒，或者你已经在上面投了太多——说到底，是因为它将来真的值得吗？
2. 你有没有只挑支持它的信息看？反对它的那些证据，你认真找过吗，还是下意识略过去了？
3. 选了它，最输不起的是什么？万一赌错了，还有退路吗？
4. 为了它，你放弃了哪些别的可能？那些被你丢掉的选项，真的一文不值吗？
5. 最坏能坏到哪？概率大不大？真发生了，你扛得住吗？
6. 你是不是在用"都走到这一步了"来给自己洗脑，好让自己别回头？

【第二阶段 · 现在换边，替「${ten}」辩护】
说服我：为什么它真的站得住？只列你自己真心信的证据，别硬凑。你凭什么觉得它比别的选项好？

【第三阶段 · 裁判】
两边最强的证据摆一起：现在哪边更硬？最大的不确定是什么？要是出现什么新消息，你会立刻改主意？别为了显得客观而硬说"各占一半"。
（我不替你下结论——上面只是帮你把正反都摊开。）`;
    case 'matrix':
      return `【选项矩阵】
把「${t}」所有可能列出来，别漏掉"什么都不做"那一个。给每一项从四个角度打分——成本、收益、风险、能不能反悔——各写一句理由：
· 成本：钱、时间、精力，加上你为了它放弃的那些可能
· 收益：眼前能拿到的 + 长远能拿到的
· 风险：失败的概率，和最坏的后果
· 可逆性：错了能不能回头（高 / 中 / 低）
你偏的「${ten}」，在这四项里分别能拿几分？把它和次优的那个并排看，真正的差距到底在哪？`;
    case 'opp':
      return `【机会成本】
假设你最后选了「${ten}」，那被你甩开的是哪些选项？它们最让你心动的地方是什么？
有没有哪一个，长期其实比「${ten}」更值，只是眼下不够诱人？你是压根没看见它，还是懒得算就把它划掉了？`;
    case 'worst':
      return `【最坏推演】
对「${t}」每个可能的选项，老老实实回答：
1. 最坏能坏到什么具体样子？
2. 概率大概多大（高 / 中 / 低）？
3. 真发生了你扛不扛得住，有没有后路？
4. 你能做点什么，把概率或后果压下来？
别盯着"坏得怕不怕人"，要问的是"真到那一步，你还有没有退路"。`;
    case 'sunk':
      return `【沉没成本】
对着「${t}」老实问自己：你想选「${ten}」，是因为"往前看确实更值"，还是因为"都已经搭进去这么多时间、钱、面子，舍不得放手"？
做个假设：把过去所有的投入一笔勾销，当成从没发生过，只看往后，你还会选一样吗？如果答案变了，那你八成是被沉没成本套住了。`;
    case 'future': {
      const prof = d.profile ? '（结合你填的档案说的）' : '（你还没填档案，先给个通用的；填了会更准）';
      return `${prof}
【5 年后的你，回来找你】
"我是 5 年后的你。关于「${t}」，我已经替你把那条路走过了，后来发生的事我都看见了。"
· 当时选「${ten}」，眼前的变化是：……；可站到第 5 年再往回看，真正要命的是另一件事：……
· 要是能重来，5 年后的我会：……（多半你会发现：当初最纠结的，和第 5 年最在意的，根本不是同一件事）
· 给现在的你一句话：……`;
    }
    case 'facts':
      return `【事实 vs 假设 · 先别急着定】
把上面所有分析拆成两类：
1) 哪些是事实，哪些是你的假设。
   · 事实：能搜到、能查证的（数据、政策、行业走向）——别偷懒，一条条去核实，尤其别直接信我说的。
   · 假设：你自己默认"应该没事""多半能成"的那些——列出来，一条条戳。
2) 提醒一句：我为了把话圆回来，可能会编出看起来很对的数据。凡是具体的数字、法律、医疗、钱的事，都得你自己去查。
3) 先别急着下那个最贵、最难回头的选择。设计几个便宜的小实验去试探真实反应：
   · 拿不准要不要走，先投几份简历、跟几家公司聊聊；
   · 拿不准创不创业，先小打小闹跑通一个最小版本。
等现实给了你反馈，再来定。`;
    default:
      return '';
  }
}

/* 离线自由追问：引用用户最新一句 + 上一轮分析，做针对性苏格拉底式追问（不再死路一条） */
function offlineDecisionFollow(text, d, prevBot) {
  const t = d.title || '这个决定';
  const frag = snippet(text);
  const moves = [
    { test: s => /怕|担心|焦虑|不安|舍不得|纠结|犹豫|不敢|退缩/.test(s),
      tpl: c => `你刚说「${c}」——这里面有几分是"事实上的风险"，几分是你对未知的本能不安？先把情绪和判断分开：若只凭理性、把害怕先放一边，你还会做同样的选择吗？` },
    { test: s => /钱|成本|花|贵|工资|收入|存款|经济|财务|亏|月薪|房价/.test(s),
      tpl: c => `你提到「${c}」。别只看直接的钱：选了它，你放弃了哪些"也能赚钱或省钱"的别的选项（机会成本）？这笔投入若全打了水漂，你兜得住吗、有没有退路？` },
    { test: s => /家人|父母|朋友|大家|别人|同事|对象|伴侣|社会|应该|都说|他们/.test(s),
      tpl: c => `你搬出了「${c}」。我追一句：这是你自己的判断，还是把家人/周围人的期待当成了你自己的？如果没人会知道你的选择、也没人会对你指指点点，你还会这么选吗？` },
    { test: s => /肯定|一定|必须|绝对|当然|没错|毫无疑问|显然|本来就该/.test(s),
      tpl: c => `「${c}」说得很满。给我一个反例，或一个"什么新信息出现会让你改主意"的条件——一个扛不住反例的结论，往往只是你希望它成立。` },
    { test: s => /因为|所以|为了|目的是|理由是|我觉得对|值得|划算/.test(s),
      tpl: c => `你给的理由是「${c}」。它回答的是"有用 / 带来好结果"，还是"本来就该做"？两把尺子推到底，量出来的常常是不同答案——你想守的是哪一把？` }
  ];
  for (const m of moves) if (m.test(text)) return m.tpl(frag);
  const lead = prevBot ? `上一轮我帮你列了正反，你刚回应说「${frag}」。` : `关于「${t}」，你刚说「${frag}」。`;
  return lead + `现在逼自己一句：三年后回头看，你最怕的是"选错了"，还是"因为没敢选、一直想着如果"？把这个怕写清楚，比算出对错更重要。`;
}

async function runDecisionStep(stepKey) {
  const d = gatherDecision();
  if (!d.title) { alert('请先填写"我正在考虑的决定"。'); return; }
  decisionAnswerFocused = false;
  addDecisionMessage('user', STEP_LABEL[stepKey], STEP_LABEL[stepKey]);
  if (aiMode() !== 'offline') {
    addDecisionMessage('bot', '（正在思考…）');
    const userContent = decisionContextBlock() + '\n\n【本次任务】\n' + STEP_INSTRUCTION[stepKey];
    try {
      const reply = await callDecisionLLM(userContent);
      replaceLastDecisionBot(reply);
      decisionHistory.push({ role: 'user', content: userContent });
      decisionHistory.push({ role: 'assistant', content: reply });
    } catch (e) {
      replaceLastDecisionBot('⚠️ 调用失败：' + e.message + '\n可检查 API 设置或等待站点代理，或清除后使用离线模板。');
    }
  } else {
    addDecisionMessage('bot', offlineDecision(stepKey, d));
  }
}

const ALL_ORDER = ['devil', 'matrix', 'opp', 'worst', 'sunk', 'future', 'facts'];
const MODEL_KEYS = ['matrix', 'opp', 'worst', 'sunk'];

/* 批量运行若干步骤：在线时逐条调用真 AI 并把上下文串起来；离线时用结构化模板。
   与单步 runDecisionStep 不同，这里不插入"用户标签"气泡，直接以步骤标签附在每条分析上，避免成堆气泡。 */
async function runSteps(keys) {
  const d = gatherDecision();
  if (!d.title) { alert('请先填写"我正在考虑的决定"，或点上面的示例自动填入。'); return; }
  decisionAnswerFocused = false;
  if (aiMode() !== 'offline') {
    for (const k of keys) {
      addDecisionMessage('bot', '（正在生成：' + STEP_LABEL[k] + ' …）', STEP_LABEL[k]);
      try {
        const userContent = decisionContextBlock() + '\n\n【本次任务】\n' + STEP_INSTRUCTION[k];
        const reply = await callDecisionLLM(userContent);
        replaceLastDecisionBot(reply);
        decisionHistory.push({ role: 'user', content: userContent });
        decisionHistory.push({ role: 'assistant', content: reply });
      } catch (e) {
        replaceLastDecisionBot('⚠️ 调用失败：' + e.message + '\n可检查 API 设置或等待站点代理，或清除后使用离线模板。');
      }
    }
  } else {
    for (const k of keys) addDecisionMessage('bot', offlineDecision(k, d), STEP_LABEL[k]);
  }
}

async function runAllSteps() {
  const btn = document.getElementById('runAllBtn');
  const original = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳ 正在逐条生成…';
  await runSteps(ALL_ORDER);
  Sound.chime();
  btn.disabled = false;
  btn.textContent = '▶ 再跑一遍五步';
}

async function runModels() {
  await runSteps(MODEL_KEYS);
}

document.querySelectorAll('[data-step]').forEach(b => {
  b.addEventListener('click', () => { Sound.tap(); runDecisionStep(b.dataset.step); });
});
document.querySelectorAll('.model-btns [data-model]').forEach(b => {
  b.addEventListener('click', () => { Sound.tap(); runDecisionStep(b.dataset.model); });
});
document.getElementById('runModelsBtn').addEventListener('click', () => { Sound.tap(); runModels(); });
document.getElementById('runAllBtn').addEventListener('click', () => { Sound.tap(); runAllSteps(); });

async function sendDecisionFollow() {
  const input = document.getElementById('decFollowInput');
  const text = input.value.trim();
  if (!text) return;
  const d = gatherDecision();
  input.value = '';
  addDecisionMessage('user', text);
  if (aiMode() !== 'offline') {
    addDecisionMessage('bot', '（正在思考…）');
    const userContent = decisionContextBlock() + '\n\n用户的追问：' + text;
    try {
      const reply = await callDecisionLLM(userContent);
      replaceLastDecisionBot(reply);
      decisionHistory.push({ role: 'user', content: userContent });
      decisionHistory.push({ role: 'assistant', content: reply });
    } catch (e) {
      replaceLastDecisionBot('⚠️ 调用失败：' + e.message);
    }
  } else {
    const bots = decisionChat.querySelectorAll('.msg.bot');
    const prevBot = bots.length ? bots[bots.length - 1].querySelector('.bubble').textContent : '';
    addDecisionMessage('bot', offlineDecisionFollow(text, d, prevBot));
  }
}
document.getElementById('decFollowBtn').addEventListener('click', () => { Sound.tap(); sendDecisionFollow(); });
document.getElementById('decFollowInput').addEventListener('keydown', e => { if (e.key === 'Enter') { Sound.tap(); sendDecisionFollow(); } });
document.getElementById('decResetBtn').addEventListener('click', () => {
  Sound.tap();
  decisionHistory = [];
  decisionChat.innerHTML = '';
  decisionAnswerFocused = false;
});

document.querySelectorAll('.decision-examples .chip').forEach(chip => {
  chip.addEventListener('click', () => {
    Sound.tap();
    document.getElementById('decTitle').value = chip.dataset.dtitle || '';
    if (chip.dataset.dtend) document.getElementById('decTendency').value = chip.dataset.dtend;
    document.getElementById('decTitle').focus();
  });
});

/* ---------- 点按涟漪 ----------
   事件委托：从点击坐标生成一枚墨点，动画结束后自动移除。
   兼容键盘触发（坐标缺省时取控件中心），避免无障碍场景下无反馈。 */
document.addEventListener('pointerdown', e => {
  const target = e.target instanceof Element ? e.target : null;
  const el = target && target.closest('.primary, .ghost, .chip, .nav-btn, .gate-card, .sound-toggle');
  if (!el || el.disabled) return;
  const box = el.getBoundingClientRect();
  const x = e.clientX ? e.clientX - box.left : box.width / 2;
  const y = e.clientY ? e.clientY - box.top : box.height / 2;
  const size = Math.max(box.width, box.height) * 2.3;
  const ripple = document.createElement('span');
  ripple.className = 'ripple-ink';
  ripple.style.width = ripple.style.height = size + 'px';
  ripple.style.left = x + 'px';
  ripple.style.top = y + 'px';
  el.appendChild(ripple);
  ripple.addEventListener('animationend', () => ripple.remove(), { once: true });
  setTimeout(() => ripple.remove(), 800);
});

/* ============================================================
   界面层：载入、入场、倾斜、光标、视差与进度
   全部使用原生 API（IntersectionObserver / requestAnimationFrame），
   不引入外部库，保持单文件、离线可用。
   ============================================================ */
(() => {
  const root = document.documentElement;
  const mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const mqFine = window.matchMedia('(hover: hover) and (pointer: fine)');

  /* ---- 载入过渡 ---- */
  const loader = document.getElementById('loader');
  let loaded = false;
  function finishLoad() {
    if (loaded || !loader) return;
    loaded = true;
    loader.classList.add('done');
    setTimeout(() => loader.remove(), 720);
  }
  if (document.readyState === 'complete') setTimeout(finishLoad, 520);
  else window.addEventListener('load', () => setTimeout(finishLoad, 520));
  setTimeout(finishLoad, 3400);          // 兜底：任何异常都不会让遮罩留在页面上

  /* ---- 滚动：阅读进度、页眉投影、视差变量 ---- */
  const bar = document.getElementById('progressBar');
  let pendingScroll = 0;
  function onScroll() {
    if (pendingScroll) return;
    pendingScroll = requestAnimationFrame(() => {
      pendingScroll = 0;
      const top = window.scrollY || 0;
      const max = root.scrollHeight - window.innerHeight;
      if (bar) bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(1, top / max) : 0) + ')';
      root.style.setProperty('--sy', String(Math.round(top)));
      root.dataset.scrolled = top > 8 ? '1' : '0';
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  onScroll();

  /* ---- 指针位置：供背景暖光取用 ---- */
  if (mqFine.matches) {
    window.addEventListener('pointermove', e => {
      root.style.setProperty('--mx', e.clientX + 'px');
      root.style.setProperty('--my', e.clientY + 'px');
    }, { passive: true });
  }

  /* ---- 入场：进入视口后淡入上浮，同组按序错开 ---- */
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('in');
        io.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: .08 });

    const groups = [
      ['.hero-orn', 'rv-f', 0],
      ['.hero h1', 'rv', 0],
      ['.hero-sub', 'rv', 0],
      ['.hero-note', 'rv', 0],
      ['.cards .card', 'rv-f', 90],
      ['.orn-rule', 'rv', 0],
      ['.bridge', 'rv', 0],
      ['.reminder', 'rv', 0],
      ['.module-head', 'rv', 0],
      ['.culture-divider', 'rv', 0],
      ['.gate-grid .gate-card', 'rv-f', 80],
      ['.socrates-topbar', 'rv', 0],
      ['.oracle-topbar', 'rv', 0],
      ['.decision-intro', 'rv', 0],
      ['.decision-form', 'rv', 0],
      ['.decision-examples', 'rv', 0],
      ['.run-all', 'rv', 0],
      ['.steps-detail', 'rv', 0],
      ['.cross-link', 'rv', 0]
    ];
    groups.forEach(([sel, cls, step]) => {
      document.querySelectorAll(sel).forEach((el, i) => {
        if (el.dataset.rv) return;
        el.dataset.rv = '1';
        el.classList.add(cls);
        if (step) el.style.setProperty('--d', i * step + 'ms');
        io.observe(el);
      });
    });
  }

  /* ---- 卡片倾斜与光泽 ---- */
  if (mqFine.matches && !mqReduce.matches) {
    document.querySelectorAll('.card, .gate-card').forEach(el => {
      const sheen = document.createElement('i');
      sheen.className = 'tilt-sheen';
      sheen.setAttribute('aria-hidden', 'true');
      el.appendChild(sheen);

      let frame = 0, rx = 0, ry = 0;
      el.addEventListener('pointermove', e => {
        const box = el.getBoundingClientRect();
        const px = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
        const py = Math.min(1, Math.max(0, (e.clientY - box.top) / box.height));
        rx = (0.5 - py) * 7;
        ry = (px - 0.5) * 9;
        el.style.setProperty('--gx', (px * 100).toFixed(1) + '%');
        el.style.setProperty('--gy', (py * 100).toFixed(1) + '%');
        el.classList.add('tilting');
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          el.style.setProperty('--rx', rx.toFixed(2) + 'deg');
          el.style.setProperty('--ry', ry.toFixed(2) + 'deg');
        });
      });
      el.addEventListener('pointerleave', () => {
        el.classList.remove('tilting');
        el.style.setProperty('--rx', '0deg');
        el.style.setProperty('--ry', '0deg');
      });
    });
  }

  /* ---- 自绘光标：点即时跟随，环迟滞收拢 ---- */
  const dot = document.getElementById('cursorDot');
  const ring = document.getElementById('cursorRing');
  if (dot && ring && mqFine.matches && !mqReduce.matches) {
    let mx = -80, my = -80, cx = -80, cy = -80, seeded = false, raf = 0;
    const place = e => {
      mx = e.clientX;
      my = e.clientY;
      dot.style.transform = 'translate3d(' + mx + 'px,' + my + 'px,0) translate(-50%,-50%)';
      if (!seeded) {
        seeded = true;
        cx = mx; cy = my;
        document.body.classList.add('has-cursor');   // 首次移动才现身，避免停在左上角
      }
      if (!raf) raf = requestAnimationFrame(trail);
    };
    function trail() {
      raf = 0;
      cx += (mx - cx) * 0.42;          // 高跟随系数：灵敏但不硬贴
      cy += (my - cy) * 0.42;
      ring.style.transform = 'translate3d(' + cx.toFixed(1) + 'px,' + cy.toFixed(1) + 'px,0) translate(-50%,-50%)';
      if (Math.abs(mx - cx) > .2 || Math.abs(my - cy) > .2) raf = requestAnimationFrame(trail);
    }
    window.addEventListener('pointermove', place, { passive: true });
    document.addEventListener('pointerdown', () => ring.classList.add('is-down'), { passive: true });
    document.addEventListener('pointerup', () => ring.classList.remove('is-down'), { passive: true });
    document.addEventListener('pointerover', e => {
      const target = e.target instanceof Element ? e.target : null;
      const hot = target && target.closest('a, button, .card, .gate-card, input, textarea, select, summary');
      ring.classList.toggle('is-hot', !!hot);
    }, { passive: true });
  }
})();
