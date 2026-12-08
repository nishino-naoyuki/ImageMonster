import { useEffect, useRef, useState } from 'preact/hooks';
import {
  generateSyntheticPedigree,
  type SyntheticPedigreeResult
} from '../../core/genetics/syntheticPedigree.ts';
import { digestToSeed32, hexToBytes } from '../../core/photo/hashUtils.ts';
import type { PhotoAnalysisResult } from '../../core/photo/photoAnalyzerCore.ts';
import { generateMonsterFromPhoto } from '../../core/photo/photoMonsterGenerator.ts';
import { toMonsterPublicView, type MonsterEntity } from '../../core/types/monster.ts';
import type { WorldSnapshot } from '../../core/types/world.ts';
import { analyzePhotoBlobAndDiscard } from '../../infra/photo/browserPhotoAnalyzer.ts';
import { CONSTITUTION_LABELS, createSyntheticTestPhotoBlob } from '../../debug/debugWidgets.tsx';
import { MonsterPortrait } from '../components/MonsterPortrait.tsx';
import type { AppMasters } from '../masterLoader.ts';

export function PhotoBirthScreen(props: {
  world: WorldSnapshot;
  masters: AppMasters;
  onCancel: () => void;
  onRegisterBirth: (result: SyntheticPedigreeResult) => Promise<void>;
}) {
  const { world, masters, onCancel, onRegisterBirth } = props;
  const [analysis, setAnalysis] = useState<PhotoAnalysisResult | null>(null);
  const [generated, setGenerated] = useState<SyntheticPedigreeResult | null>(null);
  const [nameInput, setNameInput] = useState('イマモン');
  const [isDragOver, setIsDragOver] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const processFile = async (file: File) => {
    setIsBusy(true);
    setErrorMsg(null);
    try {
      const resAnalysis = await analyzePhotoBlobAndDiscard(file);
      const baseName = file.name.replace(/\.[^.]+$/, '').slice(0, 12) || 'フォトモン';
      const birthUtcMs = Date.now();
      const monsterId = `m-${world.meta.worldId}-${birthUtcMs.toString(36)}`;

      // 本編確定仕様：7属性のみ（無属性なし）、1/256プロト有効、顔ずれ standard、擬似5代血統付与
      const birth = generateMonsterFromPhoto({
        analysis: resAnalysis,
        context: {
          worldId: world.meta.worldId,
          centerId: world.playerCenter.centerId,
          monsterId,
          name: baseName,
          birthDay: world.meta.currentDay,
          birthUtcMs
        },
        masters,
        options: {
          allowNeutralAttribute: false,
          enableProto1In256: true,
          partSelectionMode: 'compatible',
          deviationPreset: 'standard'
        }
      });

      const pedSeed =
        (digestToSeed32(hexToBytes(resAnalysis.photoHashHex), 0) ^ (birthUtcMs >>> 0)) >>> 0;
      const withPedigree = generateSyntheticPedigree({
        founder: birth.monster,
        speciesList: masters.species,
        seed: pedSeed,
        inbreeding: 'none'
      });

      setAnalysis(resAnalysis);
      setGenerated(withPedigree);
      setNameInput(baseName);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setIsBusy(false);
    }
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) {
            e.preventDefault();
            void processFile(f);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  const spName = (id: string) => masters.species.find((s) => s.id === id)?.name ?? id;
  const attrName = (id: number) =>
    masters.attributes.find((a) => a.numId === id)?.name ?? String(id);
  const lineageName = (id: number) =>
    `${masters.species.find((s) => s.numId === id)?.name ?? id}系`;

  const previewDto = generated ? toMonsterPublicView(generated.founder) : null;

  const handleConfirmRegister = async () => {
    if (!generated) return;
    setIsBusy(true);
    try {
      const renamedFounder: MonsterEntity = {
        ...generated.founder,
        name: nameInput.trim() || generated.founder.name
      };
      await onRegisterBirth({
        ...generated,
        founder: renamedFounder
      });
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div class="landscape-grid is-equal">
      {/* 左：写真読み込み＆名前・登録操作 */}
      <section class="pop-panel">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '0.5rem',
            flex: 'none'
          }}
        >
          <h2 style={{ fontSize: '1.05rem', whiteSpace: 'nowrap' }}>写真からモンスターを誕生</h2>
          <button type="button" class="pop-btn is-sm" onClick={onCancel}>
            ← ホームへ
          </button>
        </div>

        <div class="panel-scroll">
          <div
          class={`dropzone-pop${isDragOver ? ' is-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            const f = e.dataTransfer?.files?.[0];
            if (f) void processFile(f);
          }}
          onClick={() => fileRef.current?.click()}
        >
          <div style={{ fontSize: '2rem', marginBlockEnd: '0.25rem' }}>🖼️</div>
          <div style={{ fontWeight: 900, fontSize: '0.96rem' }}>
            写真をドロップ / クリックして選択 / Ctrl+V で貼り付け
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)', marginBlockStart: '0.2rem' }}>
            画像データは解析後に自動破棄され、色と特徴だけがモンスターに宿ります。
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={(e) => {
              const input = e.currentTarget as HTMLInputElement;
              const f = input.files?.[0];
              if (f) void processFile(f);
              input.value = '';
            }}
          />
        </div>

        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginBlockStart: '0.65rem' }}>
          <button
            type="button"
            class="pop-btn is-sm is-sun"
            disabled={isBusy}
            onClick={async () => {
              const blob = await createSyntheticTestPhotoBlob('crimson_fire');
              await processFile(new File([blob], 'サンプル炎.png', { type: 'image/png' }));
            }}
          >
            🔥 サンプル画像(暖色)
          </button>
          <button
            type="button"
            class="pop-btn is-sm is-teal"
            disabled={isBusy}
            onClick={async () => {
              const blob = await createSyntheticTestPhotoBlob('ocean_water');
              await processFile(new File([blob], 'サンプル水.png', { type: 'image/png' }));
            }}
          >
            💧 サンプル画像(寒色)
          </button>
        </div>

        {errorMsg && (
          <p style={{ color: '#b91c1c', fontWeight: 800, marginBlock: '0.6rem 0' }}>⚠ {errorMsg}</p>
        )}

        {analysis && (
          <div class="pop-subbox" style={{ marginBlockStart: '0.75rem' }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 800, marginBlockEnd: '0.35rem' }}>
              抽出されたカラーパレット（5色）
            </div>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {analysis.color.dominantColorsHex.map((hex, idx) => (
                <span
                  key={idx}
                  class="swatch-chip"
                  style={{ background: hex, color: '#ffffff', textShadow: '0 1px 2px #000' }}
                >
                  {hex}
                </span>
              ))}
            </div>
          </div>
        )}

        {previewDto && generated && (
          <div class="pop-subbox" style={{ marginBlockStart: '0.55rem' }}>
            <div class="pop-field" style={{ marginBlockEnd: '0.5rem' }}>
              <label for="birth-monster-name">モンスターの名前</label>
              <input
                id="birth-monster-name"
                type="text"
                class="pop-input"
                value={nameInput}
                maxLength={16}
                onInput={(e) => setNameInput((e.currentTarget as HTMLInputElement).value)}
              />
            </div>

            <button
              type="button"
              class="pop-btn is-pink is-lg is-full"
              disabled={isBusy}
              onClick={() => void handleConfirmRegister()}
            >
              {isBusy ? '登録中...' : '✨ このモンスターをセンターに迎える'}
            </button>
          </div>
        )}
        </div>
      </section>

      {/* 右：誕生プレビュー主役ステージ */}
      <section class="hero-stage">
        {previewDto && generated ? (
          <>
            <div class="stage-top-badges">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                <span class="hud-pill is-sun">誕生プレビュー</span>
                <strong style={{ fontSize: '1.22rem' }}>
                  {nameInput.trim() || previewDto.name} {previewDto.sex === 0 ? '♂' : '♀'}
                </strong>
              </div>
              <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                <span class="hud-pill is-sky">{spName(previewDto.speciesId)}</span>
                <span class="hud-pill">{attrName(previewDto.attrId)}</span>
                <span class="hud-pill">{lineageName(previewDto.lineageId)}</span>
              </div>
            </div>

            <div class="stage-center-art">
              <MonsterPortrait
                snapshot={previewDto.appearance}
                bodies={masters.bodies}
                commonParts={masters.commonParts}
                variant="stage"
              />
              <div class="stage-ground-shadow" aria-hidden="true" />
            </div>

            <div class="stage-bottom-bar">
              <span class="hud-pill">体質: {CONSTITUTION_LABELS[previewDto.constitution]}</span>
              <span class="hud-pill is-ok">
                5代血統自動生成（父母・祖父母・曽祖父母 計{generated.ancestors.length}体）
              </span>
            </div>
          </>
        ) : (
          <div style={{ marginBlock: 'auto', textAlign: 'center', padding: '2rem 1rem' }}>
            <div style={{ fontSize: '3rem', marginBlockEnd: '0.5rem' }}>🥚✨</div>
            <h3 style={{ margin: '0 0 0.4rem', fontSize: '1.25rem' }}>どんなモンスターが生まれるかな？</h3>
            <p style={{ margin: 0, fontWeight: 800, color: 'var(--ink)' }}>
              左から写真やサンプル画像を選ぶと、ここにモンスターが誕生します！
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
