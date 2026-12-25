/**
 * コマ割りアニメ試作ページ（frames.html）。
 * 顔の無いコマ割りスプライト（public/sprites/frames_gpt/）に、ゲームの共通顔パーツを重ねて再生する。
 * 描き方はバトル画面と同じ部品（frameAnim.ts）を使う。
 *   ?sp=00&el=fire   種族・属性
 *   ?grid            全種族の主なコマを並べる確認ページ（FramesGrid.tsx）
 * 2026-12-19：炎以外の6属性は描き直した素材になり、顔の位置も属性ごと（{ID}_{属性}.json）。どちらを使っているかを画面に出す
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { createAppearanceSnapshot } from '../../core/appearance/appearanceGenetics.ts';
import type { AppearanceElementId, SpeciesFaceProfile } from '../../core/types/appearance.ts';
import { loadAppMasters, type AppMasters } from '../../ui/masterLoader.ts';
import { MonsterSprite } from '../monsterSprite.ts';
import { drawFrameAnim, facePos, loadFrameAnim, type FrameAnim, type FramePick } from './frameAnim.ts';
import { frameAt, type FrameAction } from './frameSprite.ts';

const ACTIONS: { id: FrameAction; label: string }[] = [
  { id: 'walk', label: '歩き' },
  { id: 'punch', label: 'パンチ' },
  { id: 'special', label: '必殺技' },
  // 2026-12-17 追加
  { id: 'dodge', label: '回避' },
  { id: 'guard', label: 'ガード' },
  { id: 'hurt', label: 'のけぞり' },
  { id: 'idle', label: '待機' },
  // 2026-12-18 追加
  { id: 'down', label: 'ダウン' }
];
const ELEMENTS: { id: AppearanceElementId; name: string }[] = [
  { id: 'fire', name: '炎' },
  { id: 'water', name: '水' },
  { id: 'grass', name: '草' },
  { id: 'lightning', name: '雷' },
  { id: 'earth', name: '土' },
  { id: 'light', name: '光' },
  { id: 'dark', name: '闇' }
];
const SPECIES = Array.from({ length: 25 }, (_, i) => String(i).padStart(2, '0'));
/** 1枠の大きさ（px）。スプライトの 800×800 をこの大きさに縮めて描く */
const VIEW = 480;

const params = new URLSearchParams(location.search);

/** 顔パーツ（目・鼻・口）をランダムに選び直す */
function randomProfile(base: SpeciesFaceProfile, masters: AppMasters): SpeciesFaceProfile {
  const next = structuredClone(base);
  for (const cat of ['eyes', 'noses', 'mouths'] as const) {
    const ids = Object.values(masters.commonParts)
      .filter((p) => p.category === cat)
      .map((p) => p.id);
    const id = ids[Math.floor(Math.random() * ids.length)];
    if (id) next[cat] = { ...next[cat], id, layout: 'auto' };
  }
  return next;
}

/** 動き・コマに合わせた表情（まばたき・口の開き） */
function faceFor(anim: FrameAnim, pick: FramePick, t: number) {
  const a = anim.set.def.actions[pick.action];
  let mouth = 1;
  if (pick.action === 'punch' && a?.hitFrame !== undefined && pick.frame >= a.hitFrame && pick.frame <= a.hitFrame + 1) mouth = 1.35;
  if (pick.action === 'special' && a?.fireFrame !== undefined) {
    if (pick.frame >= a.fireFrame && pick.frame <= a.fireFrame + 1) mouth = 1.5;
    else if (pick.frame >= 2 && pick.frame < a.fireFrame) mouth = 0.75;
  }
  // ダウン：倒れたあとは×目（バトルと同じ）
  if (pick.action === 'down') return { eyes: pick.frame >= 3 ? ('ko' as const) : ('hurt' as const), eyeScaleY: 1, mouthScaleY: 0.7, mouthTilt: 0 };
  return { eyes: 'open' as const, eyeScaleY: t % 3.2 < 0.13 ? 0.12 : 1, mouthScaleY: mouth, mouthTilt: 0 };
}

export function FramesProto() {
  const [masters, setMasters] = useState<AppMasters | null>(null);
  const [sp, setSp] = useState(params.get('sp') ?? '00');
  const [el, setEl] = useState<AppearanceElementId>((params.get('el') as AppearanceElementId) ?? 'fire');
  const [profile, setProfile] = useState<SpeciesFaceProfile | null>(null);
  const [actor, setActor] = useState<{ sprite: MonsterSprite; anim: FrameAnim } | null>(null);
  const [err, setErr] = useState('');
  const [showFace, setShowFace] = useState(params.get('face') !== '0');
  const [showMarker, setShowMarker] = useState(params.has('marker'));
  const [flip, setFlip] = useState(false);
  const [slow, setSlow] = useState(false);
  const [paused, setPaused] = useState(false);

  const tRef = useRef(0);
  const stepRef = useRef(0);
  const canvases = useRef<Partial<Record<FrameAction, HTMLCanvasElement | null>>>({});
  const live = useRef({ actor, showFace, showMarker, flip, slow, paused });
  live.current = { actor, showFace, showMarker, flip, slow, paused };

  useEffect(() => {
    loadAppMasters().then(setMasters, (e: unknown) => setErr(String(e)));
  }, []);

  // 種族が変わったら種族標準の顔に戻す
  useEffect(() => {
    if (masters) setProfile(masters.speciesDefaults[sp] ?? null);
  }, [masters, sp]);

  // スプライト（ボディ＋顔）とコマ割り素材を読む
  useEffect(() => {
    if (!masters || !profile) return;
    let cancelled = false;
    setErr('');
    (async () => {
      const base = masters.speciesDefaults[sp];
      const layout = masters.speciesLayouts[sp];
      if (!base || !layout) throw new Error(`種族 ${sp} の顔データがありません`);
      const snap = createAppearanceSnapshot(sp, el, profile, base, layout);
      const sprite = await MonsterSprite.load({ snapshot: snap, bodies: masters.bodies, commonParts: masters.commonParts });
      const anim = await loadFrameAnim(sprite, sprite.faceCenter);
      if (cancelled) return;
      if (!anim) {
        setActor(null);
        throw new Error(
          `public/sprites/frames_gpt/${sp}/ のコマ割り素材（${sp}_${el}_walk.png など）が読めません。開発サーバーを起動したあとに素材を置いた場合は、start-dev.bat を閉じて起動し直してください。`
        );
      }
      setActor({ sprite, anim });
    })().catch((e: unknown) => !cancelled && setErr(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [masters, profile, sp, el]);

  // 再生ループ
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const L = live.current;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!L.paused) tRef.current += dt * (L.slow ? 0.35 : 1);
      const A = L.actor;
      if (A) {
        for (const { id } of ACTIONS) {
          const cv = canvases.current[id];
          const def = A.anim.set.def.actions[id];
          if (!cv || !def) continue;
          const ctx = cv.getContext('2d');
          if (!ctx) continue;
          const frame = L.paused ? stepRef.current % def.frames : frameAt(def, tRef.current);
          const pick: FramePick = { action: id, frame };
          A.sprite.render(faceFor(A.anim, pick, tRef.current));
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, cv.width, cv.height);
          // 足元を枠の下の方へそろえ、800×800 のスプライト座標で描く
          const S = VIEW / 800;
          ctx.setTransform(L.flip ? -S : S, 0, 0, S, L.flip ? VIEW : 0, (770 - A.sprite.bbox.y1) * S);
          drawFrameAnim(ctx, A.anim, pick, L.showFace ? { canvas: A.sprite.faceCanvas, anchor: A.sprite.faceCenter } : null);
          if (L.showMarker) {
            const p = facePos(A.anim, pick);
            ctx.strokeStyle = '#00e5ff';
            ctx.lineWidth = 5;
            ctx.beginPath();
            ctx.moveTo(p.x - 24, p.y);
            ctx.lineTo(p.x + 24, p.y);
            ctx.moveTo(p.x, p.y - 24);
            ctx.lineTo(p.x, p.y + 24);
            ctx.stroke();
          }
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.fillStyle = 'rgba(255,255,255,0.85)';
          ctx.font = 'bold 20px sans-serif';
          ctx.fillText(`${frame + 1} / ${def.frames}`, 12, 28);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const speciesName = (id: string) => masters?.species.find((s) => s.id === id)?.name ?? '';

  return (
    <div class="fr-page">
      <h1>IMAMON コマ割りアニメ試作（顔パーツを重ねる）</h1>
      <div class="fr-bar">
        <select value={sp} onChange={(e) => setSp((e.target as HTMLSelectElement).value)}>
          {SPECIES.map((s) => (
            <option value={s}>
              {s} {speciesName(s)}
            </option>
          ))}
        </select>
        <select value={el} onChange={(e) => setEl((e.target as HTMLSelectElement).value as AppearanceElementId)}>
          {ELEMENTS.map((x) => (
            <option value={x.id}>{x.name}</option>
          ))}
        </select>
        <button onClick={() => setFlip(!flip)}>左右反転{flip ? '（左向き）' : ''}</button>
        <button onClick={() => setSlow(!slow)}>{slow ? '通常の速さ' : 'スロー'}</button>
        <button onClick={() => setPaused(!paused)}>{paused ? '再生' : '一時停止'}</button>
        {paused && <button onClick={() => (stepRef.current += 1)}>コマ送り ▶</button>}
      </div>
      <div class="fr-bar">
        <label>
          <input type="checkbox" checked={showFace} onChange={() => setShowFace(!showFace)} /> 顔を重ねる
        </label>
        <label>
          <input type="checkbox" checked={showMarker} onChange={() => setShowMarker(!showMarker)} /> 目印（顔の基準点）
        </label>
        <button onClick={() => masters && setProfile(randomProfile(masters.speciesDefaults[sp]!, masters))}>顔を変える</button>
        <button onClick={() => masters && setProfile(masters.speciesDefaults[sp] ?? null)}>種族標準の顔</button>
        <a href="?grid" style={{ color: '#9fd3ff' }}>
          全種族の一覧
        </a>
      </div>
      {err && <div class="fr-err">{err}</div>}
      {actor && (
        <div class="fr-bar">
          顔の位置：
          {actor.anim.set.ownArt
            ? `属性ごとの測定値（${sp}/${sp}_${el}.json、2026-12-19 の描き直し素材）`
            : `種族共通（${sp}/${sp}.json と face_fix.json。炎の素材）`}
          {' '}
          <a href={`?grid&all&marker&el=${el}&sp=${sp}`} style={{ color: '#9fd3ff' }}>
            この種族・属性の全コマ一覧
          </a>
        </div>
      )}
      <div class="fr-stage">
        {ACTIONS.map((a) => (
          <figure>
            <canvas
              width={VIEW}
              height={VIEW}
              ref={(c) => {
                canvases.current[a.id] = c;
              }}
            />
            <figcaption>{a.label}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
