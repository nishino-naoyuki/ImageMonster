import { AMULET_GRADES, AMULET_LABEL, AMULET_PHOTO_CAP_ADD, AMULET_POT_RATE, amuletStock, type AmuletGrade } from '../../core/game/rival.ts';
import { AmuletIcon } from '../components/RivalUi.tsx';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formatHudDate } from '../../app/gameSession.ts';
import {
  CONSTITUTION_LABEL,
  JUVENILE_SLOT_MAX,
  MONSTER_NAME_MAX,
  countJuveniles,
  createPhotoBirthCandidate,
  hasFreeJuvenileSlot,
  isRareBirth,
  photoPotCapOf,
  suggestMonsterName,
  validateMonsterName,
  type PhotoBirthCandidate
} from '../../app/photoBirth.ts';
import { dexOf, dexPhotoBoost } from '../../core/game/dex.ts';
import { PHOTO_COIN_COST, PHOTO_COIN_DAILY, PHOTO_COIN_MAX, PHOTO_COIN_PRICE_YEN, photoCoinsOf } from '../../core/game/photoCoins.ts';
import type { PedigreeEntry } from '../../core/genetics/pedigreeService.ts';
import { toMonsterPublicView } from '../../core/types/monster.ts';
import type { WorldSnapshot } from '../../core/types/world.ts';
import { analyzePhotoBlobAndDiscard } from '../../infra/photo/browserPhotoAnalyzer.ts';
import { MonsterCanvas } from '../components/MonsterCanvas.tsx';
import { PhotoCoinIcon, PhotoCoinPileIcon } from '../components/ItemIcons.tsx';
import { birthVideoKey } from '../specialVideo.ts';
import { birthSe, playSe } from '../sound.ts';
import type { AppMasters } from '../masterLoader.ts';
import '../styles/s03.css';
import '../styles/s04.css';

/**
 * S04 写真誕生（2026-12-12）。見た目は S04 モック（https://claude.ai/artifact/HHtDvLGaLDAigBFXAEN9Dr、レビュー前）に合わせた。
 * 流れ：写真を選ぶ → 解析 → 誕生 → 名前 → 幼年枠に登録 → S03 へ戻る。
 * - 元の写真は解析後すぐに捨てる。プレビューもメモリ上だけで、保存しない（正本 §3、06 LOG-001 ⑥）。
 * - 画面に出すのは MonsterPublicViewDTO の項目だけ（潜在値・寿命・安定度などは出さない）。
 * - 【仮決め】費用なし・日付は進まない・名前は10文字まで。
 */

type Phase = 'select' | 'analyzing' | 'cracking' | 'born';

const LOGO_URL = '/assets/logo_hud.png';
/** 演出の長さ（ms）【仮置き】。結果は演出の前に決まっていて、演出では変わらない */
const ANALYZE_MIN_MS = 2800; // タマゴが脈打つ
const CRACK_MS = 1700; // ヒビが入って激しく揺れる
const FLASH_SWITCH_MS = 300; // フラッシュで画面が真っ白になってから誕生画面へ切り替えるまで
const FLASH_TOTAL_MS = 1000;

/** 解析中の焦らしメッセージ（属性や仕組みには触れない） */
const TEASE_MESSAGES = ['なにかが目をさましそう…', 'ドキドキ…', 'あったかい光があつまってきた！', 'もうすぐ…！'];
const CRACK_MESSAGE = 'うまれる…！';
/** レア誕生の演出（ヒビの段階から通常と分かれる。それまでは同じ） */
const RARE_CRACK_MS = 3000;
const RARE_CRACK_MESSAGE = 'すごい光だ…！！';
const RARE_FLASH_TOTAL_MS = 1900;
const RARE_FLASH_SWITCH_MS = 700;

/** 開発時だけ、URL に ?forceRare=1 を付けるとレア誕生を強制できる（確認用。本番ビルドでは無効） */
const FORCE_RARE =
  import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('forceRare') === '1';

/**
 * 演出の待ち時間。2026-12-14 変更：以前は OS の「アニメーションを減らす」設定（Windows の視覚効果を
 * 「パフォーマンス優先」にしたときや、スマホの「視差効果を減らす」）が入っていると、待ち時間を 0.3 秒に縮めていた。
 * そのせいで PC によっては演出がほとんど見えなかったので、設定に関係なく最後まで見せる。
 */
const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

const CONFETTI_COLORS = ['#ff5a3c', '#ffd426', '#3fb4ff', '#7ed957', '#b98cff', '#ff8fb1'];
/** 紙吹雪・光の粒の位置は固定の並べ方で作る（毎回同じ見た目で、結果とは無関係） */
const CONFETTI = Array.from({ length: 44 }, (_, i) => ({
  left: (i * 37) % 100,
  delay: ((i * 53) % 100) / 100,
  dur: 1.8 + ((i * 29) % 10) / 10,
  rot: (i * 47) % 360,
  color: CONFETTI_COLORS[i % CONFETTI_COLORS.length]!
}));
const RARE_CONFETTI_COLORS = ['#ffd426', '#fff6b0', '#ffffff', '#ff8fb1', '#7fe0ff', '#b98cff', '#ffb347'];
const RARE_CONFETTI = Array.from({ length: 110 }, (_, i) => ({
  left: (i * 31) % 100,
  delay: ((i * 41) % 140) / 100,
  dur: 1.5 + ((i * 23) % 12) / 10,
  rot: (i * 61) % 360,
  color: RARE_CONFETTI_COLORS[i % RARE_CONFETTI_COLORS.length]!
}));
const GATHER = Array.from({ length: 16 }, (_, i) => {
  const a = (i / 16) * Math.PI * 2 + (i % 3) * 0.2;
  const r = 230 + (i % 4) * 30;
  return { x: Math.cos(a) * r, y: Math.sin(a) * r, delay: (i % 8) * 0.22 };
});

function BigEgg(props: { cracked: boolean }) {
  return (
    <svg class="s04-egg-svg" width="250" height="300" viewBox="0 0 40 48" aria-hidden="true">
      <path d="M20 2C9 2 3 18 3 29a17 17 0 0 0 34 0C37 18 31 2 20 2z" fill="#ffffff" stroke="#0f1b33" stroke-width="1.6" />
      <circle cx="13" cy="21" r="3" fill="#3fb4ff" />
      <circle cx="26" cy="31" r="4" fill="#ffd426" />
      <circle cx="27" cy="15" r="2.2" fill="#ff8fb1" />
      <circle cx="12" cy="35" r="2.4" fill="#7ed957" />
      <ellipse cx="13" cy="12" rx="3" ry="5" fill="#ffffff" opacity="0.8" transform="rotate(25 13 12)" />
      {props.cracked && (
        <g class="s04-cracks" fill="none" stroke="#0f1b33" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20 3l-3 6 4 4-4 5 3 5-2 5" />
          <path d="M21 13l5 2M17 18l-5 1M19 23l6 3" />
        </g>
      )}
    </svg>
  );
}

const ATTR_COLORS: Record<number, string> = {
  0: '#ff5a3c',
  1: '#2f8fff',
  2: '#3fbf3f',
  3: '#ffd21f',
  4: '#b07a3c',
  5: '#fff6b0',
  6: '#7a3fc8',
  7: '#c8ccd4'
};
/** 文字色（白地では読みにくい属性色のときは濃紺） */
const ATTR_TEXT: Record<number, string> = { 3: '#0f1b33', 5: '#0f1b33', 7: '#0f1b33' };

const STEPS = ['写真', '解析', '誕生', '名前', '登録'] as const;

function EggIcon(props: { size?: number }) {
  const s = props.size ?? 30;
  return (
    <svg width={s} height={(s * 48) / 40} viewBox="0 0 40 48" aria-hidden="true">
      <path d="M20 3C10 3 4 18 4 29a16 16 0 0 0 32 0C36 18 30 3 20 3z" fill="#fff" stroke="#0f1b33" stroke-width="3.5" />
      <circle cx="14" cy="22" r="3.5" fill="#3fb4ff" />
      <circle cx="25" cy="31" r="4.5" fill="#3fb4ff" />
    </svg>
  );
}

function StepBar(props: { current: number }) {
  return (
    <div class="s04-steps-wrap">
      <ol class="s04-steps s04-pnl" aria-label="誕生の手順">
        {STEPS.map((label, i) => (
          <li key={label} class="s04-step" aria-current={i === props.current ? 'step' : undefined}>
            {i > 0 && <span class="s04-step-line" aria-hidden="true" />}
            <span class={`s04-step-num ${i < props.current ? 'is-done' : i === props.current ? 'is-current' : ''}`}>
              {i + 1}
            </span>
            <span class="s04-step-label">{label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function PhotoBirthScreen(props: {
  snapshot: WorldSnapshot;
  masters: AppMasters;
  onBack: () => void;
  onRegister: (candidate: PhotoBirthCandidate, name: string) => Promise<void>;
  /** 写真コインを1回分使って保存する（足りなければ false、DEC-20261218-06） */
  /** amulet：いっしょに使う能力アップお守り（docs/design/27 §5）。コインと一緒に減らす */
  onSpendCoin: (amulet: AmuletGrade | null) => Promise<boolean>;
}) {
  const { snapshot, masters, onBack, onRegister, onSpendCoin } = props;
  const [phase, setPhase] = useState<Phase>('select');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [tease, setTease] = useState(0);
  const [flash, setFlash] = useState(false);
  const [rare, setRare] = useState(false);
  const [candidate, setCandidate] = useState<PhotoBirthCandidate | null>(null);
  const [name, setName] = useState('');
  const [nameSeed, setNameSeed] = useState(() => (Date.now() >>> 0) || 1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);
  /** 写真を読み込む前に使うかを選ぶお守り（docs/design/27 §5） */
  const [amulet, setAmulet] = useState<AmuletGrade | null>(null);
  const stock = snapshot.progress ? amuletStock(snapshot.progress) : { normal: 0, mid: 0, high: 0 };
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const juveniles = countJuveniles(snapshot);
  const slotFree = hasFreeJuvenileSlot(snapshot);
  // 写真コイン（1回1枚・ログインした日に1枚・30枚まで、DEC-20261218-06）
  const coins = photoCoinsOf(snapshot.progress);
  const coinOk = coins >= PHOTO_COIN_COST;

  // プレビュー用 URL はこの画面だけで使い、離れたら必ず解放する
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const pickFile = (f: File | null | undefined) => {
    if (!f) return;
    if (!f.type.startsWith('image/') && !/\.(png|jpe?g|webp|gif|bmp|avif|heic)$/i.test(f.name)) {
      setError('画像ファイル（PNG / JPEG / WebP など）を選んでください');
      return;
    }
    setError(null);
    setFile(f);
    setPreviewUrl(URL.createObjectURL(f));
  };

  // 解析中は焦らしメッセージを切り替える
  useEffect(() => {
    if (phase !== 'analyzing') return;
    setTease(0);
    const t = window.setInterval(() => setTease((n) => n + 1), 700);
    return () => window.clearInterval(t);
  }, [phase]);

  const startAnalysis = async () => {
    if (!file || busy || !slotFree || !coinOk) return;
    setBusy(true);
    setError(null);
    setPhase('analyzing');
    try {
      const started = Date.now();
      const result = await analyzePhotoBlobAndDiscard(file);
      setFile(null); // 元の写真への参照を手放す
      // 結果はここで決まる。以降の演出は結果に影響しない
      // 図鑑の報酬：A 水準の割合と、7属性そろった種族の因子ボーナス（DEC-20261218-02）
      const dexBoost = snapshot.progress ? dexPhotoBoost(dexOf(snapshot.progress), masters.species.map((sp) => sp.id)) : undefined;
      const c = createPhotoBirthCandidate({ analysis: result, snapshot, masters, forceProto: FORCE_RARE, dexBoost, photoPotCap: photoPotCapOf(snapshot), withPhotoSkill: true, amulet: amulet && stock[amulet] > 0 ? amulet : null });
      const isRare = isRareBirth(c, masters.species);
      // 結果が決まったところでコインを使う（読み込みに失敗したときは使わない）。使ったことはすぐ保存する
      if (!(await onSpendCoin(amulet && stock[amulet] > 0 ? amulet : null))) throw new Error('写真コインが足りません');
      setAmulet(null);
      const wait = ANALYZE_MIN_MS - (Date.now() - started);
      if (wait > 0) await sleep(wait);
      // 写真からの誕生では誕生の動画を流さない（2026-12-18 ユーザー指示「写真からモンスターが生まれる場合は動画不要」）。交配の誕生（BirthScene）は動画のまま
      // ここまでは通常もレアも同じ見え方。ヒビが入る段階から分かれる
      setRare(isRare);
      setPhase('cracking');
      // 卵にヒビ → 割れる音、白く光って生まれる瞬間に誕生の音（期待度で3種類。2026-12-18）
      playSe('eggCrack');
      await sleep(isRare ? RARE_CRACK_MS : CRACK_MS);
      setFlash(true);
      playSe(isRare ? 'birthStar' : birthSe(birthVideoKey(c.monster, masters.species)));
      await sleep(isRare ? RARE_FLASH_SWITCH_MS : FLASH_SWITCH_MS);
      setCandidate(c);
      setName(c.monster.name);
      setPhase('born');
      setPreviewUrl(null); // 誕生後は写真を表示しない（解放は effect で行う）
      window.setTimeout(
        () => setFlash(false),
        isRare ? RARE_FLASH_TOTAL_MS - RARE_FLASH_SWITCH_MS : FLASH_TOTAL_MS - FLASH_SWITCH_MS
      );
    } catch (e) {
      setFlash(false);
      setRare(false);
      setPhase('select');
      const noCoin = e instanceof Error && e.message === '写真コインが足りません';
      setError(noCoin ? '写真コインが足りません' :
        `写真を読み込めませんでした（${e instanceof Error ? e.message : String(e)}）。PNG / JPEG / WebP をお試しください`
      );
    } finally {
      setBusy(false);
    }
  };

  const register = async () => {
    if (!candidate || busy) return;
    const err = validateMonsterName(name);
    if (err) {
      setError(err);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onRegister(candidate, name);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const back = () => {
    if (busy) return;
    if (candidate) {
      setConfirmLeave(true);
      return;
    }
    onBack();
  };

  const view = useMemo(() => (candidate ? toMonsterPublicView(candidate.monster) : null), [candidate]);
  const speciesName = (id: string) => masters.species.find((s) => s.id === id)?.name ?? id;
  const attrName = (numId: number) => masters.attributes.find((a) => a.numId === numId)?.name ?? '?';

  const ancestorsById = useMemo(() => {
    const m = new Map<string, PedigreeEntry>();
    for (const a of candidate?.ancestors ?? []) m.set(a.monsterId, a);
    return m;
  }, [candidate]);

  const stepIndex = phase === 'select' ? (file ? 1 : 0) : phase === 'born' ? 3 : 1;

  return (
    <div class={`s04 ${phase === 'born' ? 'is-born' : ''} ${rare && phase !== 'select' ? 'is-rare' : ''}`}>
      <header class="s04-hud">
        <button type="button" class="s04-btn s04-btn-white s04-back" onClick={back} disabled={busy}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#0f1b33" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
          ホーム
        </button>
        <img class="s04-hud-logo" src={LOGO_URL} alt="IMAMON" />
        <div class="s04-title">
          <EggIcon />
          写真誕生
        </div>
        <div class="s04-spacer" />
        <div class="s04-pd s04-hud-box">{formatHudDate(snapshot.meta.currentDay)}</div>
        <div class="s04-pd s04-hud-box is-mil">
          <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="13" fill="#f5b400" stroke="#0f1b33" stroke-width="2.5" />
            <circle cx="16" cy="16" r="8.5" fill="#ffd426" stroke="#c98a00" stroke-width="2" />
          </svg>
          {snapshot.meta.playerMil.toLocaleString()} MIL
        </div>
        <div class="s04-pd s04-hud-box is-coin" title="写真から誕生は1回1枚。ログインした日に1枚もらえます（30枚まで）">
          <PhotoCoinIcon size={34} label="写真コイン" />
          <span class="s04-coin-num">{coins} / {PHOTO_COIN_MAX}</span>
          <button type="button" class="s04-coin-buy" onClick={() => setBuyOpen(true)} disabled={busy}>
            買う
          </button>
        </div>
      </header>

      <StepBar current={stepIndex} />

      {phase !== 'born' && (
        <>
          <div class="s04-pd s04-slot">
            幼年枠 <span class="s04-slot-num">{juveniles} / {JUVENILE_SLOT_MAX}</span>
          </div>

          <div class="s04-polaroid">
            {previewUrl ? (
              <img class="s04-photo" src={previewUrl} alt="選んだ写真" />
            ) : (
              <div class="s04-photo-empty">
                写真を選んでね
                <span>カメラで撮るか、ファイルから選んでください</span>
              </div>
            )}
            {phase === 'analyzing' && <div class="s04-scanline" aria-hidden="true" />}
            <div class="s04-polaroid-caption">この写真から生まれるよ！</div>
          </div>
          <div class="s04-tape" aria-hidden="true" />

          <div class={`s04-egg-stage is-${phase}`} aria-live="polite">
            <div class="s04-egg-glow" aria-hidden="true" />
            {phase !== 'select' &&
              GATHER.map((g, k) => (
                <span
                  key={k}
                  class="s04-gather"
                  aria-hidden="true"
                  style={{ '--gx': `${g.x}px`, '--gy': `${g.y}px`, animationDelay: `${g.delay}s` } as never}
                />
              ))}
            <div class="s04-egg">
              <BigEgg cracked={phase === 'cracking'} />
            </div>
            <div class="s04-egg-shadow" aria-hidden="true" />
            <div class="s04-egg-text">
              {phase === 'select'
                ? file
                  ? 'タマゴが ワクワクしてる！'
                  : '写真を選ぶと、タマゴが目をさますよ'
                : phase === 'cracking'
                  ? rare
                    ? RARE_CRACK_MESSAGE
                    : CRACK_MESSAGE
                  : TEASE_MESSAGES[Math.min(tease, TEASE_MESSAGES.length - 1)]}
            </div>
          </div>

          <div class="s04-pick">
            <button
              type="button"
              class="s04-btn s04-btn-white"
              disabled={busy || !slotFree}
              onClick={() => cameraRef.current?.click()}
            >
              <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#0f1b33" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 8h4l2-3h6l2 3h4v11H3z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
              カメラで撮る
            </button>
            <button
              type="button"
              class="s04-btn s04-btn-white"
              disabled={busy || !slotFree}
              onClick={() => fileRef.current?.click()}
            >
              <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#0f1b33" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <circle cx="9" cy="10" r="2" />
                <path d="M21 17l-6-6-9 9" />
              </svg>
              ファイルから選ぶ
            </button>
            <input
              ref={cameraRef}
              class="s04-hidden-input"
              type="file"
              accept="image/*"
              capture="environment"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                pickFile(e.currentTarget.files?.[0]);
                e.currentTarget.value = '';
              }}
            />
            <input
              ref={fileRef}
              class="s04-hidden-input"
              type="file"
              accept="image/*"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                pickFile(e.currentTarget.files?.[0]);
                e.currentTarget.value = '';
              }}
            />
          </div>

          {!slotFree && (
            <div class="s04-full" role="alert">
              幼年枠がいっぱいです（{JUVENILE_SLOT_MAX}体まで）。1歳になって現役に上がると空きます
            </div>
          )}

          {slotFree && !coinOk && phase === 'select' && (
            <div class="s04-full" role="alert">
              写真コインがありません。ログインした日に{PHOTO_COIN_DAILY}枚もらえます
            </div>
          )}

          {phase === 'select' && AMULET_GRADES.some((g) => stock[g] > 0) && (
            <div class="s04-amulet" style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
              <span>お守りを使う？</span>
              <button type="button" class={`s04-btn ${amulet === null ? 's04-btn-blue' : ''}`} style={{ padding: '4px 12px', fontSize: '16px' }} onClick={() => setAmulet(null)}>
                使わない
              </button>
              {AMULET_GRADES.filter((g) => stock[g] > 0).map((g) => (
                <button
                  key={g}
                  type="button"
                  class={`s04-btn ${amulet === g ? 's04-btn-blue' : ''}`}
                  style={{ padding: '4px 12px', fontSize: '16px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  title={`潜在能力 +${Math.round(AMULET_POT_RATE[g] * 100)}%・潜在の上限 +${AMULET_PHOTO_CAP_ADD[g]}`}
                  onClick={() => setAmulet(g)}
                >
                  <AmuletIcon grade={g} size={22} />
                  {AMULET_LABEL[g]}×{stock[g]}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            class="s04-btn s04-btn-blue s04-main-btn"
            disabled={!file || busy || !slotFree || !coinOk}
            onClick={() => void startAnalysis()}
          >
            <EggIcon />
            {phase === 'select' ? '解析スタート' : 'ドキドキ…'}
            {phase === 'select' && <span class="s04-coin-cost"><PhotoCoinIcon size={22} />×{PHOTO_COIN_COST}</span>}
          </button>
        </>
      )}

      {phase === 'born' && candidate && view && (
        <>
          <div class="s04-stage">
            <div class="s04-rays" aria-hidden="true" />
            {rare && <div class="s04-rays is-rare" aria-hidden="true" />}
            <div class="s04-burst" aria-hidden="true" />
            <div class="s04-born-text">誕生！</div>
            <MonsterCanvas
              class="s04-monster"
              appearance={view.appearance}
              bodies={masters.bodies}
              commonParts={masters.commonParts}
              size={340}
              label={`誕生したモンスター（${speciesName(view.speciesId)}・${attrName(view.attrId)}）`}
            />
            <div class="s04-shadow" aria-hidden="true" />
          </div>

          <div class="s04-right is-born">
            <div class="s04-pnl s04-name-panel">
              <div class="s04-chips">
                <span
                  class="s04-chip is-big"
                  style={{ background: ATTR_COLORS[view.attrId], color: ATTR_TEXT[view.attrId] ?? '#ffffff' }}
                >
                  {attrName(view.attrId)}
                </span>
                <span class="s04-chip is-big is-yellow">{speciesName(view.speciesId)}</span>
                {candidate.isProto && <span class="s04-chip is-rare">めずらしい！</span>}
                <span class="s04-chip">{view.sex === 0 ? '♂ オス' : '♀ メス'}</span>
                <span class="s04-chip">0歳（幼年）</span>
                <span class="s04-chip">体質：{CONSTITUTION_LABEL[view.constitution]}</span>
              </div>
              <label for="s04-name" class="s04-label">
                なまえをつけよう
              </label>
              <div class="s04-name-row">
                <input
                  id="s04-name"
                  type="text"
                  class="s04-name-input"
                  value={name}
                  maxLength={MONSTER_NAME_MAX * 2}
                  onInput={(e) => setName(e.currentTarget.value)}
                  aria-describedby="s04-name-hint"
                />
                <button
                  type="button"
                  class="s04-btn s04-btn-yellow s04-omakase"
                  onClick={() => {
                    const next = (nameSeed * 1103515245 + 12345) >>> 0;
                    setNameSeed(next);
                    setName(suggestMonsterName(next));
                  }}
                >
                  おまかせ
                </button>
              </div>
              <div id="s04-name-hint" class="s04-note is-sub">
                {MONSTER_NAME_MAX}文字まで
              </div>
            </div>

            <div class="s04-pnl s04-pedigree">
              <div class="s04-panel-title is-small">血統（写真誕生の擬似5代血統）</div>
              <PedigreePreview
                founderSireId={candidate.monster.sireId}
                founderDamId={candidate.monster.damId}
                byId={ancestorsById}
                speciesName={speciesName}
                attrName={attrName}
              />
              <button type="button" class="s04-btn s04-btn-white s04-pedigree-btn" disabled>
                5代血統表は詳細画面（S06）で見られるようになります
              </button>
            </div>
          </div>

          <div class="s04-register">
            <div class="s04-pd s04-register-slot">
              登録先：幼年枠 {juveniles + 1} / {JUVENILE_SLOT_MAX}
            </div>
            <button
              type="button"
              class="s04-btn s04-btn-orange s04-main-btn is-inline"
              disabled={busy || !slotFree}
              onClick={() => void register()}
            >
              幼年枠に登録する
            </button>
          </div>
        </>
      )}

      {phase === 'born' && (
        <div class="s04-confetti" aria-hidden="true">
          {(rare ? RARE_CONFETTI : CONFETTI).map((c, k) => (
            <i
              key={k}
              style={{
                left: `${c.left}%`,
                background: c.color,
                animationDelay: `${c.delay}s`,
                animationDuration: `${c.dur}s`,
                transform: `rotate(${c.rot}deg)`
              }}
            />
          ))}
        </div>
      )}

      {flash && <div class={`s04-flash ${rare ? 'is-rare' : ''}`} aria-hidden="true" />}
      {rare && phase === 'born' && (
        <div class="s04-rare-banner" role="status">
          <span>RARE!</span>
          <small>めずらしいモンスターが生まれた！</small>
        </div>
      )}

      {error && (
        <button type="button" class="s04-notice is-error" role="alert" onClick={() => setError(null)}>
          {error}
        </button>
      )}

      {buyOpen && (
        <div class="s03-modal-backdrop" onClick={(e) => e.target === e.currentTarget && setBuyOpen(false)}>
          <div class="s03-modal" role="dialog" aria-modal="true" aria-labelledby="s04-buy-title">
            <h2 id="s04-buy-title" class="s03-modal-title">
              写真コインを買う
            </h2>
            <div class="s04-coin-pile">
              <PhotoCoinPileIcon size={140} />
            </div>
            <p class="s03-modal-text">
              {PHOTO_COIN_PRICE_YEN === null ? '価格：未定' : `1枚 ${PHOTO_COIN_PRICE_YEN.toLocaleString()}円`}
              <br />
              購入は準備中です。
              <br />
              写真コインはログインした日に{PHOTO_COIN_DAILY}枚もらえます（{PHOTO_COIN_MAX}枚まで持てます）。
            </p>
            <div class="s03-modal-actions">
              <button type="button" class="s03-modal-btn" disabled>
                購入（準備中）
              </button>
              <button type="button" class="s03-modal-btn is-primary" onClick={() => setBuyOpen(false)}>
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmLeave && (
        <div class="s03-modal-backdrop" onClick={(e) => e.target === e.currentTarget && setConfirmLeave(false)}>
          <div class="s03-modal" role="dialog" aria-modal="true" aria-labelledby="s04-leave-title">
            <h2 id="s04-leave-title" class="s03-modal-title">
              ホームへ戻る
            </h2>
            <p class="s03-modal-text">
              まだ登録していません。
              <br />
              戻ると、このモンスターはいなくなります。
            </p>
            <div class="s03-modal-actions">
              <button type="button" class="s03-modal-btn" onClick={onBack}>
                登録せずに戻る
              </button>
              <button type="button" class="s03-modal-btn is-primary" onClick={() => setConfirmLeave(false)}>
                名前をつける
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PedigreePreview(props: {
  founderSireId: string | null;
  founderDamId: string | null;
  byId: Map<string, PedigreeEntry>;
  speciesName: (id: string) => string;
  attrName: (numId: number) => string;
}) {
  const { byId, speciesName, attrName } = props;
  const get = (id: string | null | undefined) => (id ? byId.get(id) : undefined);
  const sire = get(props.founderSireId);
  const dam = get(props.founderDamId);
  const cols: { label: string; e: PedigreeEntry | undefined }[][] = [
    [
      { label: '父', e: sire },
      { label: '母', e: dam }
    ],
    [
      { label: '父父', e: get(sire?.sireId) },
      { label: '父母', e: get(sire?.damId) }
    ],
    [
      { label: '母父', e: get(dam?.sireId) },
      { label: '母母', e: get(dam?.damId) }
    ]
  ];
  return (
    <div class="s04-ped-grid">
      {cols.map((col, ci) => (
        <div key={ci} class="s04-ped-col">
          {col.map(({ label, e }) => (
            <div
              key={label}
              class="s04-ped-card"
              style={{ borderLeftColor: e ? ATTR_COLORS[e.attrId] : '#dfe6f0' }}
            >
              {label}
              <div class="s04-ped-sub">{e ? `${speciesName(e.speciesId)}・${attrName(e.attrId)}` : '—'}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
