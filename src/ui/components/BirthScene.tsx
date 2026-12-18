import { useEffect, useMemo, useState } from 'preact/hooks';
import { CONSTITUTION_LABEL } from '../../app/photoBirth.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import type { MonsterEntity } from '../../core/types/monster.ts';
import type { AppMasters } from '../masterLoader.ts';
import '../styles/birth-scene.css';
import { birthVideoKey } from '../specialVideo.ts';
import { SpecialVideo } from './SpecialVideo.tsx';
import { birthSe, playSe } from '../sound.ts';
import { Portrait, attrName, sexMark, speciesName } from './GameUi.tsx';

/**
 * 誕生シーン（強制イベント、DEC-20261212-44）。種付けした子が生まれた日（3月最終週）にホームで必ず出る。
 * 暗転 → 光の柱とタマゴ → タマゴがゆれてひびが入る → 白い閃光と光の粒 → 子が飛び出す → 「誕生！」と紙吹雪。
 * 演出の途中は閉じられない（最後まで見るとボタンが出る）。2体以上生まれたときは順に見せる。
 * 2026-12-14：暗転〜タマゴが割れるまでを特殊演出動画（docs/design/24）に置きかえた。期待度（通常・上等・スター）で動画を変え、
 * ドラゴンは専用の動画。動画（タップで飛ばせる）のあと、白い閃光から子が飛び出すところだけを見せる。
 */
const ATTR_COLORS = ['#ff6b3d', '#3da5ff', '#4cd964', '#ffd60a', '#c08a4a', '#fff4b0', '#9b5cff'];
/** 動画のあとの演出（閃光 → 子が飛び出す → 「誕生！」）の長さ */
const AFTER_VIDEO_MS = 2100;
/** 動画のあとは演出を 2.15 秒ぶん前へずらす（birth-scene.css の .is-after-video と同じ） */
const AFTER_VIDEO_SHIFT_S = 2.15;

export function BirthScene(props: { snapshot: Snap; masters: AppMasters; onDone: (next: Snap) => Promise<void> }) {
  const { snapshot: s, masters } = props;
  const queue = s.progress.birthScenes ?? [];
  const [idx, setIdx] = useState(0);
  const [ready, setReady] = useState(false);
  /** その子の誕生動画を見終えた（飛ばした）か */
  const [videoDone, setVideoDone] = useState(false);
  const child: MonsterEntity | undefined = s.monsters.find((m) => m.monsterId === queue[idx]);
  const parentName = (id: string | null) => (id ? (s.monsters.find((m) => m.monsterId === id)?.name ?? s.pedigreeAncestors?.find((a) => a.monsterId === id)?.name ?? '不明') : '不明');
  const color = child ? (ATTR_COLORS[child.attrId] ?? '#ffe066') : '#ffe066';
  const sparks = useMemo(() => Array.from({ length: 36 }, (_, i) => ({ a: (360 / 36) * i + ((i * 37) % 11), d: 180 + ((i * 53) % 160), t: 0.6 + ((i * 29) % 7) / 10 })), []);
  const confetti = useMemo(() => Array.from({ length: 60 }, (_, i) => ({ x: (i * 97) % 100, delay: ((i * 13) % 20) / 10, dur: 2.6 + ((i * 7) % 15) / 10, hue: (i * 47) % 360 })), []);

  useEffect(() => {
    setReady(false);
    if (!videoDone) return;
    // 動画のあとの閃光で子が飛び出すところに誕生の音（期待度で3種類。2026-12-18）
    if (child) playSe(birthSe(birthVideoKey(child, masters.species)));
    const t = window.setTimeout(() => setReady(true), AFTER_VIDEO_MS);
    return () => window.clearTimeout(t);
  }, [idx, videoDone]);

  const next = async () => {
    if (!ready) return;
    if (idx + 1 < queue.length && s.monsters.some((m) => m.monsterId === queue[idx + 1])) {
      setIdx(idx + 1);
      setVideoDone(false);
      return;
    }
    await props.onDone({ ...s, progress: { ...s.progress, birthScenes: [] } });
  };

  if (!child) {
    // 見せる子がいない（売却など）ときは記録だけ片付ける
    void props.onDone({ ...s, progress: { ...s.progress, birthScenes: [] } });
    return null;
  }

  if (!videoDone) {
    return <SpecialVideo key={child.monsterId} videoKey={birthVideoKey(child, masters.species)} onDone={() => setVideoDone(true)} />;
  }

  return (
    <div class="bs-root is-after-video" key={child.monsterId} style={{ ['--bs-color' as string]: color }} onClick={() => void next()}>
      <div class="bs-rays" />
      <div class="bs-pillar" />
      <div class="bs-ground" />
      <div class="bs-egg">
        <div class="bs-egg-shell" />
        <div class="bs-crack" />
      </div>
      <div class="bs-flash" />
      <div class="bs-sparks">
        {sparks.map((p, i) => (
          <i key={i} style={{ ['--a' as string]: `${p.a}deg`, ['--d' as string]: `${p.d}px`, ['--t' as string]: `${p.t}s` }} />
        ))}
      </div>
      <div class="bs-ring" />
      <div class="bs-monster">
        <Portrait monster={child} masters={masters} size={260} />
      </div>
      <div class="bs-title">誕 生 ！</div>
      <div class="bs-info">
        <div class="bs-name">
          {child.name} {sexMark(child.sex)}
        </div>
        <div>
          {speciesName(masters, child.speciesId)}・{attrName(masters, child.attrId)}属性・体質 {CONSTITUTION_LABEL[child.constitution]}・第{child.generation}世代
        </div>
        <div>
          父 {parentName(child.sireId)} × 母 {parentName(child.damId)}
        </div>
      </div>
      <div class="bs-confetti">
        {confetti.map((c, i) => (
          <i key={i} style={{ left: `${c.x}%`, animationDelay: `${3 - AFTER_VIDEO_SHIFT_S + c.delay}s`, animationDuration: `${c.dur}s`, background: `hsl(${c.hue} 90% 60%)` }} />
        ))}
      </div>
      {ready && (
        <button type="button" class="bs-next" onClick={(e) => (e.stopPropagation(), void next())}>
          {idx + 1 < queue.length ? `つぎの子へ（${idx + 1}/${queue.length}）` : '幼年枠へ迎える'}
        </button>
      )}
      {queue.length > 1 && <div class="bs-count">{idx + 1} / {queue.length}</div>}
    </div>
  );
}
