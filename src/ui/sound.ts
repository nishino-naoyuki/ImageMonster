/**
 * 効果音（2026-12-17 ユーザー依頼「sound フォルダの効果音をゲームに入れる」）。
 * 音のファイルは public/sound/ に置く（元の名前は下の SE_FILES のコメント）。
 * Web Audio で鳴らす（同じ音を重ねて鳴らせて、遅れが少ない）。ファイルはページを開いたときに全部取りに行き、
 * ブラウザが音を出せるようになる最初のクリック・タップで、使える形（AudioBuffer）にして覚えておく（毎回は読まない）。
 * 音のオン・オフは localStorage に覚える。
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
  | 'crowd'
  | 'eggCrack'
  | 'birthNormal'
  | 'birthGood'
  | 'birthStar'
  | 'win'
  | 'lose'
  | 'crit'
  | 'alarm'
  | 'register'
  | 'event'
  | 'vsCard';

/** 効果音のファイル（public/sound/ の中）と、基本の音量 */
const SE_FILES: Record<SeId, { file: string; vol: number }> = {
  decide: { file: 'decide.mp3', vol: 0.6 }, // 決定ボタンを押す7
  select: { file: 'cursor.mp3', vol: 0.55 }, // カーソル移動5（2026-12-18 選択音を差し替え。マップ・ショップなどで選ぶ音）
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
  crowd: { file: 'stadium_crowd.mp3', vol: 0.35 }, // スタジアムのざわめき（ループ）
  // ここから 2026-12-18 追加（sound/20061218 の音）
  eggCrack: { file: 'egg_crack.mp3', vol: 0.75 }, // 卵が割れる
  birthNormal: { file: 'birth_normal.mp3', vol: 0.7 }, // 誕生ー普通
  birthGood: { file: 'birth_good.mp3', vol: 0.7 }, // 誕生ーGOOD
  birthStar: { file: 'birth_star.mp3', vol: 0.75 }, // 誕生ー上等（いちばん長く派手なので、スター・レア・ドラゴンに）
  win: { file: 'win.mp3', vol: 0.7 }, // 勝利（ファンファーレ）
  lose: { file: 'lose.mp3', vol: 0.6 }, // 敗北
  crit: { file: 'crit.mp3', vol: 0.8 }, // 会心の一撃2
  alarm: { file: 'alarm.mp3', vol: 0.2 }, // 警報（体力が半分以下・赤になった。ユーザー依頼で小さめ）
  register: { file: 'register.mp3', vol: 0.6 }, // レジスターで精算（ショップで買う）
  event: { file: 'event.mp3', vol: 0.6 }, // イベント開始（できごとの知らせ）
  vsCard: { file: 'vs_card.mp3', vol: 0.85 } // 対戦カード表示2（対戦前画面）
};

/** 誕生の動画の種類（期待度）に合わせた誕生の音。スターとドラゴンはいちばん派手な音 */
export function birthSe(videoKey: string): SeId {
  return videoKey === 'birth_normal' ? 'birthNormal' : videoKey === 'birth_good' ? 'birthGood' : 'birthStar';
}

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
/** 読み込み待ちの音を、頼まれてから何ミリ秒までなら鳴らすか */
const LATE_LIMIT_MS = 600;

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

/** ファイルの中身（まだ音にしていないもの）。AudioContext はクリック前に作れないので、中身だけ先に取っておく */
const raws = new Map<SeId, Promise<ArrayBuffer>>();

function fetchRaw(id: SeId): Promise<ArrayBuffer> {
  const p0 = raws.get(id);
  if (p0) return p0;
  const p = fetch(BASE + SE_FILES[id].file).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))));
  raws.set(id, p);
  // 失敗したら覚えない（次にもう一度取りに行く）
  p.catch(() => raws.delete(id));
  return p;
}

function load(id: SeId): Promise<AudioBuffer | null> {
  const have = buffers.get(id);
  if (have) return Promise.resolve(have);
  const p0 = loading.get(id);
  if (p0) return p0;
  const c = ensureCtx();
  if (!c) return Promise.resolve(null);
  const p = fetchRaw(id)
    .then((ab) => {
      // decodeAudioData は中身を使い切るので、取っておいた中身はここで手放す
      raws.delete(id);
      return c.decodeAudioData(ab);
    })
    .then((buf) => {
      buffers.set(id, buf);
      return buf;
    })
    .catch(() => {
      // 読み込みに失敗したら覚えておかない（次に鳴らすときにもう一度読む）。
      // 以前は失敗を覚えたままにしていたため、一度読み損ねた音はページを開き直すまで二度と鳴らなかった（2026-12-18）
      loading.delete(id);
      return null;
    });
  loading.set(id, p);
  return p;
}

/** 音を出せる状態にする（止まっている・iOS で中断されたときに再開する） */
function wake(c: AudioContext): void {
  if (c.state !== 'running') void c.resume().catch(() => undefined);
}

/** 音を先に読み込んでおく（試合の前など）。音を出せる状態になる前は、ファイルの中身だけ取っておく */
export function preloadSe(ids: readonly SeId[] = Object.keys(SE_FILES) as SeId[]): void {
  for (const id of ids) {
    if (ctx) void load(id);
    else if (typeof fetch !== 'undefined') fetchRaw(id).catch(() => undefined);
  }
}

/**
 * 効果音を鳴らす。vol は基本の音量に掛ける倍率、rate は再生の速さ（スロー中に低く・遅くするなど）、dur は鳴らす長さ（秒、省くと最後まで）。
 * まだ読み込んでいない音は、読み込めしだい鳴らす（ただし LATE_LIMIT_MS 以上遅れたら鳴らさない。遅れた打撃音は場違いなので）
 */
export function playSe(id: SeId, opts: { vol?: number; rate?: number; dur?: number } = {}): void {
  if (!enabled) return;
  const c = ensureCtx();
  if (!c || !master) return;
  wake(c);
  const now = c.currentTime;
  if (now - (lastPlayed.get(id) ?? -1) < MIN_GAP) return;
  lastPlayed.set(id, now);
  const askedAt = performance.now();
  const start = (buf: AudioBuffer) => {
    if (!ctx || !master || !enabled) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1;
    const g = ctx.createGain();
    const vol = SE_FILES[id].vol * (opts.vol ?? 1);
    g.gain.value = vol;
    src.connect(g).connect(master);
    src.start();
    // dur（秒）があれば、そこで小さくして止める（長い警報を短く鳴らすため）
    if (opts.dur) {
      const t = ctx.currentTime;
      g.gain.setValueAtTime(vol, t + Math.max(0, opts.dur - 0.2));
      g.gain.linearRampToValueAtTime(0, t + opts.dur);
      src.stop(t + opts.dur + 0.05);
    }
  };
  const buf = buffers.get(id);
  if (buf) start(buf);
  else {
    // 待ち時間は実時間で測る（止まっている AudioContext は currentTime が進まず、判定がずれていた）
    void load(id).then((b) => {
      if (b && performance.now() - askedAt < LATE_LIMIT_MS) start(b);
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
  if (on && c) wake(c);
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
  // ページを開いたらすぐ全部の音のファイルを取りに行く（2026-12-18）。
  // 以前は最初のクリックで取りに行っていたので、最初のころの音が読み込み待ちで鳴らないことがあった
  preloadSe();
  const onDown = () => {
    const c = ensureCtx();
    if (c) wake(c);
    if (!primed && c) {
      primed = true;
      // 最初の操作で全部の音を使える形にしておく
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
