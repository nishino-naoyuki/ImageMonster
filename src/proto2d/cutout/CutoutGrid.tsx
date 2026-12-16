/**
 * 切り絵の確認用ページ（cutout.html?grid=...）。全種族を並べて切り分けと動きを確かめる。
 *   grid=sheet&sp=09        1種族を 800×800 の座標目盛り付きで表示（切り分けの下書き用）
 *   grid=parts              全種族のパーツを色分けして表示（関節は赤丸）
 *   grid=pose&action=punch&t=0.3  全種族をその動作・時刻の姿勢で表示
 *   el=fire など            属性
 *   sp=00,01                種族をしぼる
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { createAppearanceSnapshot } from '../../core/appearance/appearanceGenetics.ts';
import type { AppearanceElementId } from '../../core/types/appearance.ts';
import { loadAppMasters } from '../../ui/masterLoader.ts';
import { MonsterSprite } from '../monsterSprite.ts';
import { CUTOUT_RIGS, CutoutRig, drawRig, type PartId } from './cutoutRig.ts';
import { cutoutFrame, type CutoutAction } from './cutoutMotion.ts';

const params = new URLSearchParams(location.search);
const MODE = params.get('grid') ?? 'parts';
const EL = (params.get('el') ?? 'fire') as AppearanceElementId;
const SP = params.get('sp');
const ACTION = (params.get('action') ?? 'idle') as CutoutAction;
const T = Number(params.get('t') ?? 0);

const ALL = Array.from({ length: 25 }, (_, i) => String(i).padStart(2, '0'));
const COLORS: Partial<Record<PartId, string>> = {
  head: 'rgba(255,60,60,0.45)',
  torso: 'rgba(60,160,255,0.35)',
  armL: 'rgba(60,220,60,0.5)',
  armR: 'rgba(20,140,20,0.5)',
  legL: 'rgba(255,200,0,0.5)',
  legR: 'rgba(200,120,0,0.5)',
  tail: 'rgba(200,60,255,0.5)',
  wingL: 'rgba(0,230,230,0.5)',
  wingR: 'rgba(0,140,160,0.5)',
  collar: 'rgba(255,255,255,0.0)'
};

export function CutoutGrid() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [msg, setMsg] = useState('読み込み中…');
  useEffect(() => {
    (async () => {
      const masters = await loadAppMasters();
      const list = SP ? SP.split(',') : ALL;
      const canvas = ref.current!;
      const ctx = canvas.getContext('2d')!;
      if (MODE === 'sheet') {
        const sp = list[0]!;
        const snap = createAppearanceSnapshot(sp, EL, masters.speciesDefaults[sp]!, masters.speciesDefaults[sp]!, masters.speciesLayouts[sp]!);
        const s = await MonsterSprite.load({ snapshot: snap, bodies: masters.bodies, commonParts: masters.commonParts });
        canvas.width = 800;
        canvas.height = 800;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, 800, 800);
        ctx.drawImage(s.canvas, 0, 0);
        for (let v = 0; v <= 800; v += 25) {
          ctx.strokeStyle = v % 100 === 0 ? 'rgba(0,0,255,0.7)' : v % 50 === 0 ? 'rgba(0,0,255,0.35)' : 'rgba(0,0,255,0.12)';
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(v, 0); ctx.lineTo(v, 800); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(0, v); ctx.lineTo(800, v); ctx.stroke();
        }
        ctx.fillStyle = '#d00';
        ctx.font = '11px sans-serif';
        for (let v = 0; v < 800; v += 50) {
          ctx.fillText(String(v), v + 2, 10);
          ctx.fillText(String(v), 2, v + 10);
        }
        ctx.fillStyle = '#000';
        ctx.font = 'bold 14px sans-serif';
        ctx.fillText(`${sp} ${EL} bbox ${JSON.stringify(s.bbox)}`, 40, 790);
        setMsg('done');
        return;
      }
      const cols = Math.min(5, list.length);
      const rows = Math.ceil(list.length / cols);
      const C = params.has('big') ? 800 : 320;
      canvas.width = cols * C;
      canvas.height = rows * C;
      ctx.fillStyle = '#e8f3ff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < list.length; i++) {
        const sp = list[i]!;
        const x0 = (i % cols) * C;
        const y0 = Math.floor(i / cols) * C;
        ctx.strokeStyle = '#99b';
        ctx.strokeRect(x0, y0, C, C);
        ctx.fillStyle = '#000';
        ctx.font = 'bold 16px sans-serif';
        const def = CUTOUT_RIGS[sp];
        ctx.fillText(`${sp}${def ? '' : '（定義なし）'}`, x0 + 6, y0 + 18);
        try {
          const snap = createAppearanceSnapshot(sp, EL, masters.speciesDefaults[sp]!, masters.speciesDefaults[sp]!, masters.speciesLayouts[sp]!);
          const s = await MonsterSprite.load({ snapshot: snap, bodies: masters.bodies, commonParts: masters.commonParts });
          ctx.save();
          ctx.beginPath();
          ctx.rect(x0, y0, C, C);
          ctx.clip();
          ctx.translate(x0 + C / 2, y0 + C - 20);
          const S = C / 900;
          ctx.scale(S, S);
          if (!def) {
            ctx.drawImage(s.canvas, -400, -(s.bbox.y1));
            ctx.restore();
            continue;
          }
          const rig = new CutoutRig(s, def);
          ctx.translate(-def.centerX, -def.footY);
          if (MODE === 'parts') {
            for (const id of def.drawOrder) {
              const p = rig.parts.get(id);
              if (!p) continue;
              const tmp = document.createElement('canvas');
              tmp.width = p.canvas.width;
              tmp.height = p.canvas.height;
              const tc = tmp.getContext('2d')!;
              tc.drawImage(p.canvas, 0, 0);
              tc.globalCompositeOperation = 'source-atop';
              tc.fillStyle = COLORS[id] ?? 'rgba(0,0,0,0.3)';
              tc.fillRect(0, 0, tmp.width, tmp.height);
              ctx.drawImage(tmp, p.ox, p.oy);
            }
            for (const pd of def.parts) {
              if (pd.id === 'collar') continue;
              ctx.fillStyle = '#ff2d6f';
              ctx.strokeStyle = '#fff';
              ctx.lineWidth = 4;
              ctx.beginPath();
              ctx.arc(pd.pivot[0], pd.pivot[1], 12, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
            for (const h of [def.handL, def.handR]) {
              if (!h) continue;
              ctx.strokeStyle = '#000';
              ctx.lineWidth = 5;
              ctx.beginPath();
              ctx.arc(h[0], h[1], 16, 0, Math.PI * 2);
              ctx.stroke();
            }
          } else {
            const f = cutoutFrame(ACTION, T, def);
            rig.setFace(f.face);
            drawRig(ctx, rig, f.rig);
          }
          ctx.restore();
        } catch (e) {
          ctx.fillStyle = '#c00';
          ctx.fillText(String(e).slice(0, 40), x0 + 6, y0 + 40);
        }
      }
      setMsg('done');
    })().catch((e: unknown) => setMsg(String(e)));
  }, []);
  return (
    <div>
      <canvas ref={ref} />
      <div id="grid-status">{msg}</div>
    </div>
  );
}
