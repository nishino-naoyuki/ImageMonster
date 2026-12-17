/**
 * 効果音（2026-12-17 ユーザー依頼「sound フォルダの効果音をゲームに入れる」）。
 * 音のファイルは public/sound/ に置く（元の名前は下の SE_FILES のコメント）。
 * Web Audio で鳴らす（同じ音を重ねて鳴らせて、遅れが少ない）。ブラウザは最初のクリック・タップまで音を出せないので、
 * そのときに音の準備を始める。音のオン・オフは localStorage に覚える。
 * ファイルが無い・読めないときは、何も鳴らさずにゲームを続ける。
 */

export type SeId =
  | 'decide'
  | 'select'
  | 'cancel'
  | 'gong'
  | 'ko'
  | 'punchLight'
  | 'punchHeavy'
  | 'whiff'
  | 'slowmo'
  | 'roar'
  | 'fire'
  | 'water'
  | 'wind'
  | 'thunder'
  | 'quake'
  | 'holy'
  | 'cheer'
  | 'cheerBig'
  | 'applause'
  | 'applauseBig'
  | 'crowd';

/** 効果音のファイル（public/sound/ の中）と、基本の音量 */
const SE_FILES: Record<SeId, { file: string; vol: number }> = {
  decide: { file: 'decide.mp3', vol: 0.6 }, // 決定ボタンを押す7
  select: { file: 'select.mp3', vol: 0.5 }, // 選択音
  cancel: { file: 'cancel.mp3', vol: 0.55 }, // キャンセル1
  gong: { file: 'gong.mp3', vol: 0.7 }, // 試合開始のゴング
  ko: { file: 'ko.mp3', vol: 0.9 }, // KO
  punchLight: { file: 'punch1.mp3', vol: 0.65 }, // punch1
  punchHeavy: { file: 'punch2.mp3', vol: 0.8 }, // punch2
  whiff: { file: 'whiff.mp3', vol: 0.55 }, // karaburi（空振り）
  slowmo: { file: 'slowmo.mp3', vol: 0.75 }, // スローモーション突入
  roar: { file: 'roar.mp3', vol: 0.8 }, // 咆哮
  fire: { file: 'fire.mp3', vol: 0.6 }, // 火炎魔法2
  water: { file: 'water.mp3', vol: 0.6 }, // 水魔法2
  wind: { file: 'wind.mp3', vol: 0.65 }, // 風魔法1（草属性）
  thunder: { file: 'thunder.mp3', vol: 0.55 }, // 雷魔法2
  quake: { file: 'quake.mp3', vol: 0.6 }, // 地震魔法1
  holy: { file: 'holy.mp3', vol: 0.55 }, // 聖魔法（光属性）
  cheer: { file: 'cheer.mp3', vol: 0.5 }, // 歓声
  cheerBig: { file: 'stadium_cheer.mp3', vol: 0.5 }, // スタジアムの歓声2
  applause: { file: 'applause1.mp3', vol: 0.6 }, // 歓声と拍手1
  applauseBig: { file: 'applause2.mp3', vol: 0.65 }, // 歓声と拍手2
  crowd: { file: 'stadium_crowd.mp3', vol: 0.35 } // スタジアムのざわめき（ループ）
};

/** 属性（見た目の element）ごとの技の音。闇は合う音が無いので打撃音だけ */
export const ELEMENT_SE: Partial<Record<string, SeId>> = {
  fire: 'fire',
  water: 'water',
  grass: 'wind',
  lightning: 'thunder',
  earth: 'quake',
  light: 'holy'
};

const STORAGE_KEY = 'imamon.sound.on';
const BASE = '/sound/';
/** 同じ音を続けて鳴らすときの最短の間（秒）。連続ヒットで音が割れないように */
const MIN_GAP = 0.04;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
const buffers = new Map<SeId, AudioBuffer>();
const loading = new Map<SeId, Promise<AudioBuffer | null>>();
const lastPlayed = new Map<SeId, number>();
let enabled = readEnabled();
const listeners = new Set<(on: boolean) => void>();
/** 鳴らしている環境音（ループ）と、その音量 */
let loop: { id: SeId; src: AudioBufferSourceNode; gain: GainNode } | null = null;
let wantLoop: { id: SeId; vol: number } | null = null;

function readEnabled(): boolean {
  try {
    return typeof localStorage === 'undefined' || localStorage.getItem(STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

function ensureCtx(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
    master = ctx.createGain();
    master.gain.value = enabled ? 1 : 0;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
  }
  return ctx;
}

function load(id: SeId): Promise<AudioBuffer | null> {
  const have = buffers.get(id);
  if (have) return Promise.resolve(have);
  const p0 = loading.get(id);
  if (p0) return p0;
  const c = ensureCtx();
  if (!c) return Promise.resolve(null);
  const p = fetch(BASE + SE_FILES[id].file)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((ab) => c.decodeAudioData(ab))
    .then((buf) => {
      buffers.set(id, buf);
      return buf;
    })
    .catch(() => null);
  loading.set(id, p);
  return p;
}

/** 音を先に読み込んでおく（試合の前など） */
export function preloadSe(ids: readonly SeId[] = Object.keys(SE_FILES) as SeId[]): void {
  if (!ensureCtx()) return;
  for (const id of ids) void load(id);
}

/**
 * 効果音を鳴らす。vol は基本の音量に掛ける倍率、rate は再生の速さ（スロー中に低く・遅くするなど）。
 * まだ読み込んでいない音は、読み込めしだい鳴らす（ただし 0.3 秒以上遅れたら鳴らさない）
 */
export function playSe(id: SeId, opts: { vol?: number; rate?: number } = {}): void {
  if (!enabled) return;
  const c = ensureCtx();
  if (!c || !master) return;
  if (c.state === 'suspended') void c.resume().catch(() => undefined);
  const now = c.currentTime;
  if (now - (lastPlayed.get(id) ?? -1) < MIN_GAP) return;
  lastPlayed.set(id, now);
  const start = (buf: AudioBuffer) => {
    if (!ctx || !master || !enabled) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1;
    const g = ctx.createGain();
    g.gain.value = SE_FILES[id].vol * (opts.vol ?? 1);
    src.connect(g).connect(master);
    src.start();
  };
  const buf = buffers.get(id);
  if (buf) start(buf);
  else {
    void load(id).then((b) => {
      if (b && ctx && ctx.currentTime - now < 0.3) start(b);
    });
  }
}

/** ループの環境音（スタジアムのざわめき）を流す。vol 0 か null で止める。音量はゆっくり変える */
export function setLoopSe(id: SeId | null, vol = 1): void {
  wantLoop = id && vol > 0 ? { id, vol } : null;
  const c = ensureCtx();
  if (!c || !master) return;
  if (loop && (!wantLoop || loop.id !== wantLoop.id)) {
    const old = loop;
    loop = null;
    old.gain.gain.setTargetAtTime(0, c.currentTime, 0.25);
    window.setTimeout(() => {
      try {
        old.src.stop();
      } catch {
        /* 止まっている */
      }
    }, 1500);
  }
  if (!wantLoop) return;
  const target = SE_FILES[wantLoop.id].vol * wantLoop.vol;
  if (loop) {
    loop.gain.gain.setTargetAtTime(target, c.currentTime, 0.3);
    return;
  }
  const want = wantLoop;
  void load(want.id).then((buf) => {
    if (!buf || !ctx || !master || wantLoop !== want || loop) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(target, ctx.currentTime, 0.4);
    src.connect(g).connect(master);
    src.start();
    loop = { id: want.id, src, gain: g };
  });
}

export function isSoundOn(): boolean {
  return enabled;
}

/** 音のオン・オフ（覚えておく） */
export function setSoundOn(on: boolean): void {
  enabled = on;
  try {
    localStorage.setItem(STORAGE_KEY, on ? '1' : '0');
  } catch {
    /* 保存できなくても続ける */
  }
  const c = ensureCtx();
  if (c && master) master.gain.setTargetAtTime(on ? 1 : 0, c.currentTime, 0.05);
  if (on && c?.state === 'suspended') void c.resume().catch(() => undefined);
  listeners.forEach((f) => f(on));
}

export function onSoundToggle(f: (on: boolean) => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** ボタンの文字で「やめる」系かどうかを見る */
const CANCEL_WORDS = /^(?:◀|✕|×)|キャンセル|やめる|閉じる|戻る|もどる|いいえ|しない/;

/**
 * 画面じゅうのボタンに操作音をつける（App から一度だけ呼ぶ）。
 * 決定（is-primary・大きなボタン）＝決定音、戻る・キャンセル＝キャンセル音、それ以外＝選択音。
 * data-se="none" のボタンは鳴らさない（自分で音を鳴らすボタン用）。最初のクリックで音の準備も始める
 */
export function installUiSounds(): () => void {
  if (typeof document === 'undefined') return () => undefined;
  let primed = false;
  const onDown = () => {
    const c = ensureCtx();
    if (c?.state === 'suspended') void c.resume().catch(() => undefined);
    if (!primed && c) {
      primed = true;
      // 最初の操作で全部の音を読み込んでおく（読み込み待ちで最初の音が鳴らないことを減らす）
      preloadSe();
      if (wantLoop) setLoopSe(wantLoop.id, wantLoop.vol);
    }
  };
  const onClick = (ev: MouseEvent) => {
    const t = ev.target as Element | null;
    const btn = t?.closest?.('button, [role="button"], .g-monster-item');
    if (!btn || (btn as HTMLButtonElement).disabled) return;
    const se = (btn as HTMLElement).dataset.se;
    if (se === 'none') return;
    const label = (btn.textContent ?? '').trim();
    const cls = btn.classList;
    const id: SeId =
      se === 'decide' || se === 'select' || se === 'cancel'
        ? se
        : cls.contains('g-back') || cls.contains('is-cancel') || CANCEL_WORDS.test(label)
          ? 'cancel'
          : cls.contains('is-primary') || cls.contains('is-big') || cls.contains('is-danger') || cls.contains('title-menu-btn')
            ? 'decide'
            : 'select';
    playSe(id);
  };
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('keydown', onDown, true);
  document.addEventListener('click', onClick, true);
  return () => {
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onDown, true);
    document.removeEventListener('click', onClick, true);
  };
}
