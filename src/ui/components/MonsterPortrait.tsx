import { useEffect, useRef } from 'preact/hooks';
import { renderMonsterAppearance } from '../../appearance/canvasRenderer.ts';
import type {
  BodyAssetDef,
  CommonPartDef,
  MonsterAppearanceSnapshot
} from '../../core/types/appearance.ts';

export function MonsterPortrait(props: {
  snapshot: MonsterAppearanceSnapshot;
  bodies: BodyAssetDef[];
  commonParts: Record<string, CommonPartDef>;
  variant?: 'stage' | 'thumb';
}) {
  const { snapshot, bodies, commonParts, variant = 'stage' } = props;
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
    }).catch((e) => console.error('Render error:', e));
  }, [snapshot, bodies, commonParts]);

  return (
    <canvas
      ref={canvasRef}
      width={800}
      height={800}
      class={variant === 'thumb' ? 'monster-thumb-canvas' : 'monster-stage-canvas'}
    />
  );
}
