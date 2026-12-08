import { useEffect, useRef } from 'preact/hooks';
import { renderMonsterAppearance } from '../appearance/canvasRenderer.ts';
import type {
  AppearancePartInheritanceTrace,
  StatInheritanceTrace
} from '../core/genetics/breedingService.ts';
import type { AncestorSlot, InbreedingAnalysis } from '../core/genetics/pedigreeService.ts';
import type {
  AppearancePartCategory,
  BodyAssetDef,
  CommonPartDef,
  MonsterAppearanceSnapshot,
  PartRelativeGene
} from '../core/types/appearance.ts';
import type { AttributeDef, SpeciesDef } from '../core/types/master.ts';
import type { Constitution, GrowthType, MonsterEntity } from '../core/types/monster.ts';

export const STAT_NAMES = [
  '生命力',
  '筋力',
  '知力',
  '頑丈さ',
  '精神力',
  '素早さ',
  '器用さ',
  '持久力'
] as const;

export const GROWTH_TYPE_LABELS: Record<GrowthType, string> = {
  0: '早熟',
  1: '普通',
  2: '晩成',
  3: '持続成長'
};

export const CONSTITUTION_LABELS: Record<Constitution, string> = {
  0: '非常に虚弱',
  1: '虚弱',
  2: '普通',
  3: '健康',
  4: '非常に健康'
};

export const FACTOR_LABELS: readonly string[] = [
  '生命力',
  '筋力',
  '知力',
  '頑丈さ',
  '精神力',
  '素早さ',
  '器用さ',
  '持久力',
  '早熟',
  '普通',
  '晩成',
  '持続'
];

export function decodeFactors(mask32: number): string[] {
  const u = mask32 >>> 0;
  const out: string[] = [];
  for (let i = 0; i < FACTOR_LABELS.length; i++) {
    if ((u & (1 << i)) !== 0) {
      out.push(FACTOR_LABELS[i]!);
    }
  }
  return out;
}

export function sumStats(stats: readonly number[]): number {
  return Math.round(stats.reduce((a, b) => a + b, 0));
}

export function MonsterCanvasView(props: {
  snapshot: MonsterAppearanceSnapshot;
  bodies: BodyAssetDef[];
  commonParts: Record<string, CommonPartDef>;
  compact?: boolean;
}) {
  const { snapshot, bodies, commonParts, compact = false } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const body = bodies.find(
      (b) => b.speciesId === snapshot.speciesId && b.element === snapshot.element
    );
    if (!body) return;
    renderMonsterAppearance({
      canvas,
      snapshot,
      body,
      commonParts
    }).catch((err) => {
      console.error('Canvas render failed:', err);
    });
  }, [snapshot, bodies, commonParts]);

  return (
    <div class={compact ? 'monster-canvas-wrap-sm' : 'monster-canvas-wrap'}>
      <canvas ref={canvasRef} width={800} height={800} class="monster-canvas" />
    </div>
  );
}

export function FactorBadges(props: { mask32: number }) {
  const list = decodeFactors(props.mask32);
  if (list.length === 0) {
    return <span class="badge">因子なし</span>;
  }
  return (
    <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '4px' }}>
      {list.map((label) => (
        <span key={label} class="badge badge-factor">
          ★{label}
        </span>
      ))}
    </span>
  );
}

/** 合成テスト画像（Blob）を生成する（手元に写真がなくても色→属性・SHA-256パイプラインを実検証可能） */
export async function createSyntheticTestPhotoBlob(
  preset: 'crimson_fire' | 'ocean_water' | 'forest_grass' | 'thunder_gold' | 'night_dark' | 'mono_gray',
  variantNonce = 0
): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  const palettes: Record<typeof preset, [string, string, string]> = {
    crimson_fire: ['#e11d48', '#fb7185', '#fef08a'],
    ocean_water: ['#0284c7', '#38bdf8', '#e0f2fe'],
    forest_grass: ['#16a34a', '#86efac', '#dcfce7'],
    thunder_gold: ['#eab308', '#fde047', '#ca8a04'],
    night_dark: ['#1e1b4b', '#4c1d95', '#09090b'],
    mono_gray: ['#6b7280', '#9ca3af', '#4b5563']
  };

  const [c1, c2, c3] = palettes[preset];
  const grad = ctx.createLinearGradient(0, 0, 128, 128);
  grad.addColorStop(0, c1);
  grad.addColorStop(0.65, c2);
  grad.addColorStop(1, c3);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  // 模様・エッジ付与（variantNonceで1ピクセル以上変わる＝別SHA-256テストにも使える）
  ctx.fillStyle = c3;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.arc(20 + i * 18, 32 + ((i * 23 + variantNonce * 7) % 64), 10 + (i % 3) * 4, 0, Math.PI * 2);
    ctx.fill();
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Failed to create test PNG'))), 'image/png');
  });
  return new File([blob], `sample_${preset}_${variantNonce}.png`, { type: 'image/png' });
}

const PART_CATEGORY_LABELS: Record<AppearancePartCategory, string> = {
  eyes: '目',
  noses: '鼻',
  mouths: '口',
  ears: '耳',
  horns: '角',
  crests: '頭頂装飾'
};

function fmtSigned(v: number, digits = 2, suffix = ''): string {
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}${suffix}`;
}

/** 標準値（中央0ライン）からの上下差を左右の棒グラフで描画する */
export function DivergingDeltaBar(props: {
  delta: number;
  maxAbs: number;
  compact?: boolean;
  referenceDelta?: number;
  ariaLabel?: string;
}) {
  const { delta, maxAbs, compact = false, referenceDelta, ariaLabel } = props;
  const safeMax = Math.max(1e-6, maxAbs);
  const clamped = Math.max(-safeMax, Math.min(safeMax, delta));
  const widthPct = (Math.abs(clamped) / safeMax) * 50;
  const isNeg = clamped < 0;

  let markerLeftPct: number | null = null;
  if (typeof referenceDelta === 'number' && Number.isFinite(referenceDelta)) {
    const refClamped = Math.max(-safeMax, Math.min(safeMax, referenceDelta));
    markerLeftPct = 50 + (refClamped / safeMax) * 50;
  }

  return (
    <div
      class={`delta-bar-track${compact ? ' is-compact' : ''}`}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
    >
      <div class="delta-bar-zero" title="標準値 (±0)" />
      {widthPct > 0.2 && (
        <div
          class={`delta-bar-fill ${isNeg ? 'is-neg' : 'is-pos'}`}
          style={{ width: `${widthPct.toFixed(2)}%` }}
        />
      )}
      {markerLeftPct !== null && (
        <div
          class="delta-bar-marker"
          style={{ left: `${markerLeftPct.toFixed(2)}%` }}
          title="遺伝元の基準比"
        />
      )}
    </div>
  );
}

/** 8能力の種族標準値（100%ライン）からの増減棒グラフ */
export function StatComparisonChart(props: {
  title: string;
  potentialStats: readonly number[];
  speciesDef: SpeciesDef;
  statTraces?: readonly StatInheritanceTrace[];
}) {
  const { title, potentialStats, speciesDef, statTraces } = props;
  const totalPot = sumStats(potentialStats);
  const totalDiff = totalPot - 4800;
  const totalPctDiff = ((totalPot / 4800) - 1) * 100;

  return (
    <div class="stat-chart-card">
      <div class="stat-chart-header">
        <h4>
          {title}（合計 {totalPot} / 4800：
          <span class={totalDiff < 0 ? 'val-neg' : totalDiff > 0 ? 'val-pos' : 'val-zero'}>
            標準比 {fmtSigned(totalPctDiff, 1, '%')} / {fmtSigned(totalDiff, 0)}
          </span>
          ）
        </h4>
        <div class="stat-chart-legend">
          <span>
            <span class="legend-dot" style={{ background: '#dc2626' }} />
            標準より低い（−）
          </span>
          <span>
            <span class="legend-dot" style={{ background: '#162033', width: '3px' }} />
            中央＝種族標準 100%
          </span>
          <span>
            <span class="legend-dot" style={{ background: '#0b57d0' }} />
            標準より高い（＋）
          </span>
          {statTraces && (
            <span>
              <span class="legend-dot" style={{ background: '#d97706', width: '4px' }} />
              遺伝元 A/B
            </span>
          )}
        </div>
      </div>

      <div class="stat-chart-rows">
        {STAT_NAMES.map((name, idx) => {
          const baseB = speciesDef.tendency[idx]! * 200;
          const pot = potentialStats[idx]!;
          const diffVal = pot - baseB;
          const diffPct = ((pot / baseB) - 1) * 100;
          const tr = statTraces?.[idx];
          const refDiffPct = tr ? tr.sourceRatioPct - 100 : undefined;

          return (
            <div key={name} class="stat-chart-row">
              <div class="stat-chart-label">
                <span>{name}</span>
                <small>★{speciesDef.tendency[idx]}</small>
              </div>
              <DivergingDeltaBar
                delta={diffPct}
                maxAbs={30}
                referenceDelta={refDiffPct}
                ariaLabel={`${name}: 標準${baseB}に対して${pot.toFixed(1)}（${fmtSigned(diffPct, 1, '%')}）`}
              />
              <div class="stat-chart-nums">
                <strong>{pot.toFixed(0)}</strong>
                <small style={{ color: '#4b5870' }}> / {baseB} </small>
                <span class={diffPct < -0.05 ? 'val-neg' : diffPct > 0.05 ? 'val-pos' : 'val-zero'}>
                  ({fmtSigned(diffVal, 0)} / {fmtSigned(diffPct, 1, '%')})
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 共通パーツの「種族標準からのずれ量」（大きさ比・横/縦位置・角度・間隔）一覧。配合時は父母の同値と継承元も併記する */
export function AppearanceDeviationTable(props: {
  snapshot: MonsterAppearanceSnapshot;
  traces?: AppearancePartInheritanceTrace[];
  captionId: string;
}) {
  const { snapshot, traces, captionId } = props;
  const cats: AppearancePartCategory[] = ['eyes', 'noses', 'mouths', 'ears', 'horns', 'crests'];
  const fmtGene = (g: PartRelativeGene | undefined): string =>
    g && g.present
      ? `大${(g.wRatio * 100).toFixed(0)}% 横${fmtSigned(g.xDelta, 1)} 縦${fmtSigned(g.yDelta, 1)} 角${fmtSigned(g.aDelta, 1, '°')}`
      : '非表示';

  return (
    <div tabIndex={0} role="region" aria-labelledby={captionId} class="table-wrapper">
      <table
        class="resp-table"
        style={
          {
            '--label-2': '"パーツID"',
            '--label-3': '"大きさ(標準比)"',
            '--label-4': '"横位置ずれ"',
            '--label-5': '"縦位置ずれ"',
            '--label-6': '"角度ずれ"',
            '--label-7': '"間隔"'
          } as Record<string, string>
        }
      >
        <caption id={captionId}>
          外見の「標準からのずれ量」（faceWidth基準の相対値・遺伝情報 genes）
        </caption>
        <thead>
          <tr>
            <th scope="col">部位</th>
            <th scope="col">パーツID</th>
            <th scope="col">大きさ(標準比)</th>
            <th scope="col">横位置ずれ</th>
            <th scope="col">縦位置ずれ</th>
            <th scope="col">角度ずれ</th>
            <th scope="col">間隔</th>
          </tr>
        </thead>
        <tbody>
          {cats.map((cat) => {
            const g = snapshot.genes[cat];
            const act = snapshot.profile[cat];
            const tr = traces?.find((t) => t.category === cat);
            return (
              <tr key={cat}>
                <th scope="row">
                  {PART_CATEGORY_LABELS[cat]}
                  {tr ? `（継承:${tr.pickedFrom}）` : ''}
                </th>
                <td>{g.present ? g.id : 'なし'}</td>
                <td>
                  {g.present ? (
                    <div>
                      <div>
                        {(g.wRatio * 100).toFixed(1)}%{' '}
                        <span class={g.wRatio < 0.995 ? 'val-neg' : g.wRatio > 1.005 ? 'val-pos' : 'val-zero'}>
                          ({fmtSigned((g.wRatio - 1) * 100, 1, '%')})
                        </span>
                      </div>
                      <DivergingDeltaBar delta={(g.wRatio - 1) * 100} maxAbs={30} compact />
                    </div>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  {g.present ? (
                    <div>
                      <div>{fmtSigned(g.xDelta)}</div>
                      <DivergingDeltaBar delta={g.xDelta} maxAbs={2} compact />
                    </div>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  {g.present ? (
                    <div>
                      <div>{fmtSigned(g.yDelta)}</div>
                      <DivergingDeltaBar delta={g.yDelta} maxAbs={6} compact />
                    </div>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  {g.present ? (
                    <div>
                      <div>{fmtSigned(g.aDelta, 2, '°')}</div>
                      <DivergingDeltaBar delta={g.aDelta} maxAbs={25} compact />
                    </div>
                  ) : (
                    '—'
                  )}
                </td>
                <td>
                  {g.present && act.gap > 0
                    ? g.gapRatio !== null
                      ? `${(g.gapRatio * 100).toFixed(1)}%`
                      : fmtSigned(g.gapDelta)
                    : '—'}
                  {tr && (
                    <div style={{ fontSize: '0.72rem', color: '#4b5870' }}>
                      父:{fmtGene(tr.fatherGene)}
                      <br />
                      母:{fmtGene(tr.motherGene)}
                      {tr.clippedFields.length > 0 && (
                        <>
                          <br />
                          <span style={{ color: '#a15c00' }}>範囲補正: {tr.clippedFields.join('・')}</span>
                        </>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 5代血統表（32行×5列の王道血統テーブル：共通クロス祖先をハイライト表示） */
export function Pedigree5GenTable(props: {
  target: MonsterEntity;
  slots62: AncestorSlot[];
  inbreeding: InbreedingAnalysis;
  speciesList: SpeciesDef[];
  attributesList: AttributeDef[];
}) {
  const { target, slots62, inbreeding, speciesList, attributesList } = props;
  const spMap = new Map(speciesList.map((s) => [s.id, s.name]));
  const attrMap = new Map(attributesList.map((a) => [a.numId, a.name]));

  // 各世代の32行に対するスロット対応: gen g (1..5) は start=(2^g - 2), count=2^g, rowSpan=32 / 2^g
  const rows = Array.from({ length: 32 }, (_, rowIdx) => rowIdx);

  return (
    <div>
      <p style={{ margin: '0 0 0.5rem', fontSize: '0.86rem' }}>
        <strong>{target.name}</strong>（第{target.generation}世代 /{' '}
        {spMap.get(target.speciesId) ?? target.speciesId} /{' '}
        {attrMap.get(target.attrId) ?? target.attrId} /{' '}
        {speciesList.find((s) => s.numId === target.lineageId)?.name ?? ''}系）の5代血統表（62枠）
        {!inbreeding.isOutbreed && (
          <span class="badge badge-warn" style={{ marginInlineStart: '0.5rem' }}>
            インブリード: {inbreeding.crosses.map((c) => `${c.ancestorName}(${c.crossLabel})`).join(', ')}
          </span>
        )}
      </p>
      <div style={{ overflowX: 'auto' }}>
        <table class="pedigree-table" aria-label={`${target.name}の5代血統表`}>
          <thead>
            <tr>
              <th scope="col">1代（父母）</th>
              <th scope="col">2代（祖父母）</th>
              <th scope="col">3代（曽祖父母）</th>
              <th scope="col">4代（高祖父母）</th>
              <th scope="col">5代（5代祖）</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r}>
                {([1, 2, 3, 4, 5] as const).map((gen) => {
                  const rowSpan = 32 / (1 << gen);
                  if (r % rowSpan !== 0) return null;
                  const idxInGen = Math.floor(r / rowSpan);
                  const slotIdx = (1 << gen) - 2 + idxInGen;
                  const slot = slots62[slotIdx]!;
                  const entry = slot.entry;
                  const isShared = inbreeding.sharedSlotIndices.has(slotIdx);
                  const sideClass = slot.side === 'paternal' ? 'pedigree-cell-pat' : 'pedigree-cell-mat';
                  const cellClass = `${sideClass}${isShared ? ' pedigree-cell-shared' : ''}`;
                  const factors = entry ? decodeFactors(entry.factorMask32) : [];

                  return (
                    <td key={gen} rowSpan={rowSpan} class={cellClass}>
                      {entry ? (
                        <div>
                          <div style={{ fontWeight: 700 }}>
                            {entry.name}{' '}
                            <span style={{ fontWeight: 400, color: '#4b5870' }}>
                              ({spMap.get(entry.speciesId) ?? entry.speciesId}/
                              {speciesList.find((s) => s.numId === entry.lineageId)?.name ?? ''}系)
                            </span>
                          </div>
                          {factors.length > 0 && (
                            <div style={{ fontSize: '0.72rem', color: '#3730a3' }}>
                              ★{factors.join('・')}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span style={{ color: '#94a3b8' }}>—（初代以前）</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
