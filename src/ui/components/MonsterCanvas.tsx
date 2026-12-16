import { useEffect, useRef, useState } from 'preact/hooks';
import { renderMonsterAppearance } from '../../appearance/canvasRenderer.ts';
import type { BodyAssetDef, CommonPartDef, MonsterAppearanceSnapshot } from '../../core/types/appearance.ts';

/**
 * モンスターの外見（固定ボディ＋共通顔パーツ）を 800×800 の Canvas に合成して表示する。
 * 表示サイズは size（CSS px）で縮小する。素材は /assets/appearance/（vite.config.ts で IMAMON_Antigravity_V19 を配信）。
 */
export function MonsterCanvas(props: {
  appearance: MonsterAppearanceSnapshot;
  bodies: BodyAssetDef[];
  commonParts: Record<string, CommonPartDef>;
  size: number;
  label: string;
  class?: string;
}) {
  const { appearance, bodies, commonParts, size, label } = props;
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const body = bodies.find(
      (b) => b.speciesId === appearance.speciesId && b.element === appearance.element
    );
    if (!body) {
      setFailed(true);
      return;
    }
    setFailed(false);
    let cancelled = false;
    renderMonsterAppearance({ canvas, snapshot: appearance, body, commonParts }).catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [appearance, bodies, commonParts]);

  return (
    <div class={props.class} style={{ position: 'relative', width: `${size}px`, height: `${size}px` }}>
      <canvas
        ref={ref}
        width={800}
        height={800}
        role="img"
        aria-label={label}
        style={{ width: `${size}px`, height: `${size}px`, display: 'block' }}
      />
      {failed && (
        <div class="monster-canvas-missing">
          外見の画像を読み込めませんでした
        </div>
      )}
    </div>
  );
}
