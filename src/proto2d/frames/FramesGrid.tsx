/**
 * コマ割りアニメの全種族確認ページ（frames.html?grid）。バトルと同じ部品（frameAnim.ts）で、
 * 全種族に種族標準の顔を重ねた主なコマを並べる。
 *   el=fire など  属性
 *   sp=00,01     種族をしぼる
 *   all          全コマ（歩き8・パンチ6・必殺技8）を並べる
 *   new          回避・ガード・のけぞり・待機の24コマ
 *   down         ダウン（負けて倒れる）の6コマに×目を重ねる（2026-12-18 追加）
 *   marker       顔の基準点に目印を描く
 * 2026-12-19：炎以外の6属性は描き直した素材で、顔の位置は属性ごと（{ID}_{属性}.json）。
 * 上の帯から属性・表示を切りかえられる。各行の左に「属性別」「共通」のどちらの顔位置かを出す
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { createAppearanceSnapshot } from '../../core/appearance/appearanceGenetics.ts';
import type { AppearanceElementId } from '../../core/types/appearance.ts';
import { loadAppMasters } from '../../ui/masterLoader.ts';
import { MonsterSprite } from '../monsterSprite.ts';
import { drawFrameAnim, facePos, loadFrameAnim, type FramePick } from './frameAnim.ts';

const params = new URLSearchParams(location.search);
const EL = (params.get('el') ?? 'fire') as AppearanceElementId;
const SP = params.get('sp');
const ALL = Array.from({ length: 25 }, (_, i) => String(i).padStart(2, '0'));
const MAIN_PICKS: FramePick[] = [
  { action: 'walk', frame: 0 },
  { action: 'walk', frame: 2 },
  { action: 'punch', frame: 1 },
  { action: 'punch', frame: 3 },
  { action: 'special', frame: 3 },
  { action: 'special', frame: 5 }
];
const ALL_PICKS: FramePick[] = [
  ...Array.from({ length: 8 }, (_, i): FramePick => ({ action: 'walk', frame: i })),
  ...Array.from({ length: 6 }, (_, i): FramePick => ({ action: 'punch', frame: i })),
  ...Array.from({ length: 8 }, (_, i): FramePick => ({ action: 'special', frame: i }))
];
/** 回避・ガード・のけぞり・待機（各6コマ、2026-12-17 追加）。?grid&new で一覧 */
const NEW_PICKS: FramePick[] = (['dodge', 'guard', 'hurt', 'idle'] as const).flatMap((action) =>
  Array.from({ length: 6 }, (_, i): FramePick => ({ action, frame: i }))
);
/** ダウン（6コマ、2026-12-18 追加）。?grid&down で一覧 */
const DOWN_PICKS: FramePick[] = Array.from({ length: 6 }, (_, i): FramePick => ({ action: 'down', frame: i }));
const PICKS = params.has('down')
  ? DOWN_PICKS
  : params.has('new')
    ? NEW_PICKS
    : params.has('all')
      ? [...ALL_PICKS, ...NEW_PICKS, ...DOWN_PICKS]
      : MAIN_PICKS;

export function FramesGrid() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [msg, setMsg] = useState('読み込み中…');
  useEffect(() => {
    (async () => {
      const masters = await loadAppMasters();
      const list = SP ? SP.split(',') : ALL;
      const C = Number(params.get('c') ?? 170);
      const canvas = ref.current!;
      canvas.width = (PICKS.length + 1) * C;
      canvas.height = list.length * C;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#44627b';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (let r = 0; r < list.length; r++) {
        const sp = list[r]!;
        const y0 = r * C;
        try {
          const snap = createAppearanceSnapshot(sp, EL, masters.speciesDefaults[sp]!, masters.speciesDefaults[sp]!, masters.speciesLayouts[sp]!);
          const s = await MonsterSprite.load({ snapshot: snap, bodies: masters.bodies, commonParts: masters.commonParts });
          // 左端：今までの1枚絵（比較用）
          const cells: (FramePick | null)[] = [null, ...PICKS];
          const anim = await loadFrameAnim(s, s.faceCenter);
          // ダウンの一覧は、バトルと同じく×目で見せる
          if (params.has('down')) s.render({ eyes: 'ko', eyeScaleY: 1, mouthScaleY: 0.7, mouthTilt: 0 });
          for (let c = 0; c < cells.length; c++) {
            const x0 = c * C;
            ctx.fillStyle = (r + c) % 2 ? '#3b5670' : '#44627b';
            ctx.fillRect(x0, y0, C, C);
            ctx.save();
            ctx.beginPath();
            ctx.rect(x0, y0, C, C);
            ctx.clip();
            ctx.translate(x0, y0);
            ctx.scale(C / 800, C / 800);
            const pick = cells[c];
            if (!pick || !anim) {
              ctx.drawImage(s.canvas, 0, 0);
            } else {
              // 足元を枠の下へそろえる
              ctx.translate(0, 770 - s.bbox.y1);
              drawFrameAnim(ctx, anim, pick, { canvas: s.faceCanvas, anchor: s.faceCenter });
              if (params.has('marker')) {
                const p = facePos(anim, pick);
                ctx.strokeStyle = '#00e5ff';
                ctx.lineWidth = 6;
                ctx.beginPath();
                ctx.moveTo(p.x - 30, p.y);
                ctx.lineTo(p.x + 30, p.y);
                ctx.moveTo(p.x, p.y - 30);
                ctx.lineTo(p.x, p.y + 30);
                ctx.stroke();
              }
            }
            ctx.restore();
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 13px sans-serif';
            ctx.fillText(
              c === 0
                ? `${sp} 1枚絵${anim ? (anim.set.ownArt ? '（顔:属性別）' : '（顔:共通）') : ''}`
                : `${pick!.action} ${pick!.frame + 1}${c === 1 && anim ? ` k=${anim.k.toFixed(3)}` : ''}`,
              x0 + 4,
              y0 + 15
            );
          }
        } catch (e) {
          ctx.fillStyle = '#ffb0b0';
          ctx.fillText(`${sp}: ${String(e).slice(0, 60)}`, 6, y0 + 30);
        }
      }
      setMsg('done');
    })().catch((e: unknown) => setMsg(String(e)));
  }, []);
  const link = (q: Record<string, string | null>) => {
    const u = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(q)) {
      if (v === null) u.delete(k);
      else u.set(k, v);
    }
    return `?${u.toString().replace(/=(?=&|$)/g, '')}`;
  };
  const ELS: [string, string][] = [
    ['fire', '炎'],
    ['water', '水'],
    ['grass', '草'],
    ['lightning', '雷'],
    ['earth', '土'],
    ['light', '光'],
    ['dark', '闇']
  ];
  return (
    <div>
      <div style={{ padding: '6px', color: '#fff', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        属性：
        {ELS.map(([id, name]) => (
          <a href={link({ el: id })} style={{ color: id === EL ? '#ffe08a' : '#9fd3ff' }}>
            {name}
          </a>
        ))}
        ｜表示：
        <a href={link({ all: null, new: null, down: null })} style={{ color: '#9fd3ff' }}>主なコマ</a>
        <a href={link({ all: '', new: null, down: null })} style={{ color: '#9fd3ff' }}>全コマ</a>
        <a href={link({ new: '', all: null, down: null })} style={{ color: '#9fd3ff' }}>回避・ガード・のけぞり・待機</a>
        <a href={link({ down: '', all: null, new: null })} style={{ color: '#9fd3ff' }}>ダウン</a>
        <a href={link({ marker: params.has('marker') ? null : '' })} style={{ color: '#9fd3ff' }}>目印{params.has('marker') ? 'を消す' : 'を出す'}</a>
        <a href="/frames.html" style={{ color: '#9fd3ff' }}>1体ずつ見る</a>
      </div>
      <canvas ref={ref} />
      <div id="grid-status">{msg}</div>
    </div>
  );
}
