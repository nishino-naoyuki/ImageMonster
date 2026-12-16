/**
 * セルルック2D「動く演出」試作ページ（S08 バトル画面のモックに見た目を合わせる）。
 * 既存の S01〜S04 には触れない独立ページ（battle2d.html）。
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { createAppearanceSnapshot } from '../core/appearance/appearanceGenetics.ts';
import type { AppearanceElementId } from '../core/types/appearance.ts';
import { loadAppMasters, type AppMasters } from '../ui/masterLoader.ts';
import { BattleStage, DEFAULT_TOGGLES, ELEMENT_COLOR, STAGE_H, STAGE_W, type EffectToggles } from './battleStage.ts';
import { MonsterSprite } from './monsterSprite.ts';
import type { FaceOverride } from './motion.ts';

const ELEMENTS: { id: AppearanceElementId; name: string }[] = [
  { id: 'fire', name: '炎' },
  { id: 'water', name: '水' },
  { id: 'grass', name: '草' },
  { id: 'lightning', name: '雷' },
  { id: 'earth', name: '土' },
  { id: 'light', name: '光' },
  { id: 'dark', name: '闇' }
];

const FACE_MODES: { id: FaceOverride; label: string }[] = [
  { id: 'auto', label: '自動' },
  { id: 'blink', label: 'まばたき' },
  { id: 'talk', label: '口の開閉' },
  { id: 'hurt', label: 'ダメージ顔' },
  { id: 'happy', label: '勝利顔' }
];

const TOGGLE_LABELS: [keyof EffectToggles, string][] = [
  ['idle', '呼吸・ゆれ'],
  ['flash', '白フラッシュ'],
  ['shake', '画面ゆれ'],
  ['hitstop', 'ヒットストップ'],
  ['afterimage', '残像'],
  ['speedlines', '集中線'],
  ['skillFx', '技エフェクト'],
  ['zoom', 'カメラズーム']
];

interface Pick {
  speciesId: string;
  element: AppearanceElementId;
}

function readPick(param: string, fallback: Pick): Pick {
  const v = new URLSearchParams(location.search).get(param);
  if (!v) return fallback;
  const [sp, el] = v.split('_');
  if (sp && el && ELEMENTS.some((e) => e.id === el)) return { speciesId: sp, element: el as AppearanceElementId };
  return fallback;
}

export function BattleProto() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<BattleStage | null>(null);
  const [masters, setMasters] = useState<AppMasters | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [me, setMe] = useState<Pick>(() => readPick('me', { speciesId: '00', element: 'fire' }));
  const [foe, setFoe] = useState<Pick>(() => readPick('foe', { speciesId: '05', element: 'lightning' }));
  const [hp, setHp] = useState<[number, number]>([100, 100]);
  const [toggles, setToggles] = useState<EffectToggles>({ ...DEFAULT_TOGGLES });
  const [speed, setSpeed] = useState(1);
  const [faces, setFaces] = useState<[FaceOverride, FaceOverride]>(['auto', 'auto']);
  const [notes, setNotes] = useState<string[]>([]);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    loadAppMasters().then(setMasters, (e: unknown) => setError(String(e)));
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stage = new BattleStage(canvas, (h) => setHp(h.hp));
    // ?cutout=0 で切り絵を使わず全員1枚絵（比較用）
    stage.useCutout = new URLSearchParams(location.search).get('cutout') !== '0';
    // ?frames=0 でコマ割りアニメを使わない（切り絵・1枚絵と比べる用）
    stage.useFrames = new URLSearchParams(location.search).get('frames') !== '0';
    stageRef.current = stage;
    (window as unknown as { __stage?: BattleStage }).__stage = stage;
    return () => stage.stop();
  }, []);

  useEffect(() => {
    const fit = () => setScale(Math.min(1, (window.innerWidth - 24) / STAGE_W));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  useEffect(() => {
    if (!masters || !stageRef.current) return;
    let cancelled = false;
    const build = (p: Pick) => {
      const baseline = masters.speciesDefaults[p.speciesId];
      const layout = masters.speciesLayouts[p.speciesId];
      if (!baseline || !layout) throw new Error(`種族 ${p.speciesId} の顔データがありません`);
      const snap = createAppearanceSnapshot(p.speciesId, p.element, baseline, baseline, layout);
      return MonsterSprite.load({ snapshot: snap, bodies: masters.bodies, commonParts: masters.commonParts });
    };
    Promise.all([build(me), build(foe)])
      .then(([a, b]) => {
        if (cancelled || !stageRef.current) return;
        stageRef.current.setActors(a, b);
        stageRef.current.start();
        setNotes([...a.limitations.map((s) => `自分：${s}`), ...b.limitations.map((s) => `相手：${s}`)]);
        setError(null);
      })
      .catch((e: unknown) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [masters, me, foe]);

  useEffect(() => {
    if (stageRef.current) stageRef.current.toggles = { ...toggles };
  }, [toggles]);
  useEffect(() => {
    if (stageRef.current) stageRef.current.speed = speed;
  }, [speed]);
  useEffect(() => {
    stageRef.current?.setFace(0, faces[0]);
    stageRef.current?.setFace(1, faces[1]);
  }, [faces]);

  const speciesName = (id: string) => masters?.species.find((s) => s.id === id)?.name ?? id;
  const elName = (id: AppearanceElementId) => ELEMENTS.find((e) => e.id === id)?.name ?? id;
  const stage = () => stageRef.current;

  const picker = (label: string, p: Pick, set: (p: Pick) => void) => (
    <div class="p2d-row">
      <span class="p2d-lbl">{label}</span>
      <select value={p.speciesId} onChange={(e) => set({ ...p, speciesId: (e.target as HTMLSelectElement).value })}>
        {(masters?.species ?? []).map((s) => (
          <option key={s.id} value={s.id}>
            {s.id} {s.name}
          </option>
        ))}
      </select>
      <select
        value={p.element}
        onChange={(e) => set({ ...p, element: (e.target as HTMLSelectElement).value as AppearanceElementId })}
      >
        {ELEMENTS.map((el) => (
          <option key={el.id} value={el.id}>
            {el.name}
          </option>
        ))}
      </select>
    </div>
  );

  const faceRow = (label: string, side: 0 | 1) => (
    <div class="p2d-row">
      <span class="p2d-lbl">{label}</span>
      {FACE_MODES.map((m) => (
        <button
          type="button"
          key={m.id}
          class={`p2d-chipbtn ${faces[side] === m.id ? 'is-on' : ''}`}
          onClick={() => {
            const next: [FaceOverride, FaceOverride] = [...faces];
            next[side] = m.id;
            if (m.id !== 'auto') stage()?.reset(false);
            setFaces(next);
          }}
        >
          {m.label}
        </button>
      ))}
    </div>
  );

  const hpPanel = (side: 0 | 1, p: Pick, name: string) => (
    <div class="p2d-pd p2d-hud" style={{ alignItems: 'stretch' }}>
      <div class="p2d-name" style={{ justifyContent: side === 0 ? 'flex-start' : 'flex-end' }}>
        {name}
        <span class="p2d-chip" style={{ background: ELEMENT_COLOR[p.element], color: '#fff' }}>
          {elName(p.element)}
        </span>
        <span class="p2d-sub">{speciesName(p.speciesId)}</span>
      </div>
      <div class="p2d-barrow">
        <span>HP</span>
        <div class="p2d-bar p2d-bar-hp">
          <i style={{ width: `${hp[side]}%`, marginLeft: side === 1 ? 'auto' : undefined }} />
        </div>
      </div>
    </div>
  );

  return (
    <div class="p2d-page">
      <div class="p2d-frame" style={{ width: `${STAGE_W * scale}px`, height: `${STAGE_H * scale}px` }}>
        <div class="p2d-stage" style={{ transform: `scale(${scale})` }}>
          <canvas ref={canvasRef} width={STAGE_W} height={STAGE_H} class="p2d-canvas" />
          <div class="p2d-top">
            {hpPanel(0, me, 'ボルケン')}
            <div class="p2d-timer">
              <span style={{ fontSize: '12px' }}>試作</span>
              <span style={{ fontSize: '26px', lineHeight: 1 }}>2D</span>
            </div>
            {hpPanel(1, foe, 'ライガ')}
          </div>
          <div class="p2d-tags">
            <span class="p2d-tag">セルルック2D 動く演出の試作（S08 とは別ページ）</span>
            <span class="p2d-tag" style={{ color: '#1f5fbf', borderColor: '#1f5fbf' }}>
              数値・名前・技名はすべて見本
            </span>
          </div>
          <div class="p2d-bottom">
            <div class="p2d-pd" style={{ padding: '6px 12px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <span style={{ fontSize: '14px', fontWeight: 900 }}>動きを見る</span>
              <div style={{ display: 'flex', gap: '10px' }}>
                <button type="button" class="p2d-btn p2d-red" onClick={() => stage()?.play('attack', 0)}>
                  攻撃
                </button>
                <button type="button" class="p2d-btn p2d-yellow" onClick={() => stage()?.play('special', 0)}>
                  技
                </button>
                <button type="button" class="p2d-btn p2d-blue" onClick={() => stage()?.play('attack', 1)}>
                  被弾
                </button>
                <button type="button" class="p2d-btn p2d-orange" onClick={() => stage()?.play('special', 1)}>
                  相手の技
                </button>
                <button type="button" class="p2d-btn p2d-green" onClick={() => stage()?.victory(0)}>
                  勝利
                </button>
              </div>
            </div>
          </div>
          <div class="p2d-bottom-right">
            <button type="button" class="p2d-btn p2d-white" style={{ width: '130px' }} onClick={() => stage()?.autoPlay()}>
              おまかせ
            </button>
            <button type="button" class="p2d-btn p2d-white" style={{ width: '110px' }} onClick={() => stage()?.reset()}>
              待機
            </button>
          </div>
          {error && <div class="p2d-error">{error}</div>}
        </div>
      </div>

      <div class="p2d-panel">
        <div class="p2d-col">
          <h2>モンスター（175体どれでも）</h2>
          {picker('自分', me, setMe)}
          {picker('相手', foe, setFoe)}
          <p class="p2d-note">URL でも指定できます：?me=00_fire&amp;foe=05_lightning</p>
        </div>
        <div class="p2d-col">
          <h2>顔の切り替え</h2>
          {faceRow('自分', 0)}
          {faceRow('相手', 1)}
          <p class="p2d-note">「自動」は待機中のまばたき＋動作に合わせた表情。手動は待機中に固定表示。</p>
        </div>
        <div class="p2d-col">
          <h2>演出のオン・オフ</h2>
          <div class="p2d-row p2d-wrap">
            {TOGGLE_LABELS.map(([k, label]) => (
              <label key={k} class="p2d-check">
                <input
                  type="checkbox"
                  checked={toggles[k]}
                  onChange={(e) => setToggles({ ...toggles, [k]: (e.target as HTMLInputElement).checked })}
                />
                {label}
              </label>
            ))}
          </div>
          <div class="p2d-row">
            <span class="p2d-lbl">速さ</span>
            {[1, 0.5, 0.25].map((v) => (
              <button
                type="button"
                key={v}
                class={`p2d-chipbtn ${speed === v ? 'is-on' : ''}`}
                onClick={() => setSpeed(v)}
              >
                ×{v}
              </button>
            ))}
          </div>
          {notes.length > 0 && (
            <ul class="p2d-limits">
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
