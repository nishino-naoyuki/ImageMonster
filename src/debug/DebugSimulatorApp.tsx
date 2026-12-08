import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  breedMonsters,
  previewBreedingPair,
  simulateRetirementFactorGain,
  type BreedingExecutionResult,
  type BreedingMasters,
  type BreedingOptions
} from '../core/genetics/breedingService.ts';
import {
  build5GenAncestorSlots,
  detectInbreedingCrosses,
  monsterToPedigreeEntry,
  type PedigreeEntry
} from '../core/genetics/pedigreeService.ts';
import {
  generateSyntheticPedigree,
  type SyntheticInbreedingMode
} from '../core/genetics/syntheticPedigree.ts';
import { parseNicksCsv } from '../core/master/masterValidator.ts';
import { digestToSeed32, hexToBytes, sha256Hex } from '../core/photo/hashUtils.ts';
import { analyzeRgbaPixels, type PhotoAnalysisResult } from '../core/photo/photoAnalyzerCore.ts';
import {
  generateMonsterFromPhoto,
  type PhotoBirthDebugTrace,
  type PhotoGenerationOptions,
  type PhotoPartSelectionMode,
  type SpeciesPartCompatibilityMap
} from '../core/photo/photoMonsterGenerator.ts';
import { Mulberry32Rng } from '../core/rng/seededRng.ts';
import type {
  BodyAssetDef,
  CommonPartDef,
  SpeciesFaceLayout,
  SpeciesFaceProfile
} from '../core/types/appearance.ts';
import type { AttributeDef, SpeciesDef } from '../core/types/master.ts';
import type { MonsterEntity } from '../core/types/monster.ts';
import { analyzePhotoBlobAndDiscard } from '../infra/photo/browserPhotoAnalyzer.ts';
import {
  AppearanceDeviationTable,
  CONSTITUTION_LABELS,
  createSyntheticTestPhotoBlob,
  FactorBadges,
  GROWTH_TYPE_LABELS,
  MonsterCanvasView,
  Pedigree5GenTable,
  STAT_NAMES,
  StatComparisonChart,
  sumStats
} from './debugWidgets.tsx';

type TabId = 'photo' | 'breed' | 'stock';

interface LoadedDebugMasters extends BreedingMasters {
  bodies: BodyAssetDef[];
}

function makeSyntheticAnalysis(seedLabel: string, r: number, g: number, b: number): PhotoAnalysisResult {
  const bytes = new TextEncoder().encode(seedLabel);
  const rgba = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < 16 * 16; i++) {
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = 255;
  }
  const { color, impression } = analyzeRgbaPixels(rgba, 16, 16);
  return {
    photoHashHex: sha256Hex(bytes),
    byteLength: bytes.byteLength,
    color,
    impression
  };
}

export function DebugSimulatorApp() {
  const [masters, setMasters] = useState<LoadedDebugMasters | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('photo');

  // 個体ストック（初代写真・配合産駒を蓄積して何世代も連続配合可能）
  const [stock, setStock] = useState<MonsterEntity[]>([]);
  // 擬似血統の祖先マップ（founder.monsterId -> 最大62体の祖先エントリ）
  const [syntheticAncestors, setSyntheticAncestors] = useState<Record<string, PedigreeEntry[]>>({});
  const [syntheticPedigreeMode, setSyntheticPedigreeMode] = useState<'off' | SyntheticInbreedingMode>('none');
  const seqRef = useRef<number>(1);

  // Tab 1: 写真生成ステート
  const [photoAnalysis, setPhotoAnalysis] = useState<PhotoAnalysisResult | null>(null);
  const [lastFileName, setLastFileName] = useState<string>('');
  const [photoNameInput, setPhotoNameInput] = useState<string>('フォトモン');
  const [photoOptions, setPhotoOptions] = useState<PhotoGenerationOptions>({
    allowNeutralAttribute: false,
    overrideAttrId: null,
    enableProto1In256: true,
    forceProto: false,
    partSelectionMode: 'compatible',
    enableAppearanceJitter: true
  });
  const [photoResult, setPhotoResult] = useState<{
    monster: MonsterEntity;
    trace: PhotoBirthDebugTrace;
  } | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isAnalyzingPhoto, setIsAnalyzingPhoto] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Tab 2: 配合ステート
  const [fatherId, setFatherId] = useState<string>('');
  const [motherId, setMotherId] = useState<string>('');
  const [childNameInput, setChildNameInput] = useState<string>('ジュニア');
  const [breedSeedInput, setBreedSeedInput] = useState<string>('20261208');
  const [autoIncrementSeed, setAutoIncrementSeed] = useState<boolean>(true);
  const [breedOptions, setBreedOptions] = useState<BreedingOptions>({
    ignoreRestrictions: false,
    enableRareRecipes: true,
    forceRareRecipe: false,
    mutationMode: 'standard',
    enableAppearanceJitter: false,
    enforcePartCompatibility: true
  });
  const [lastBreedResult, setLastBreedResult] = useState<BreedingExecutionResult | null>(null);
  const [batchBreedResults, setBatchBreedResults] = useState<BreedingExecutionResult[]>([]);

  // Tab 3: 血統表対象
  const [selectedPedigreeId, setSelectedPedigreeId] = useState<string>('');

  const tabBtnRefs = useRef<Record<TabId, HTMLButtonElement | null>>({
    photo: null,
    breed: null,
    stock: null
  });

  // マスター読み込み＆初期サンプル個体2体自動シード
  useEffect(() => {
    (async () => {
      try {
        const [spJson, attrJson, nicksCsv, defJson, layJson, cpJson, compatJson, astJson] =
          await Promise.all([
            fetch('/master/species.json').then((r) => r.json()),
            fetch('/master/attributes.json').then((r) => r.json()),
            fetch('/master/imamon_nicks_balanced.csv').then((r) => r.text()),
            fetch('/master/appearance/species_defaults.json').then((r) => r.json()),
            fetch('/master/appearance/face_layouts.json').then((r) => r.json()),
            fetch('/master/appearance/common_parts.json').then((r) => r.json()),
            fetch('/master/appearance/part_compatibility.json').then((r) => r.json()),
            fetch('/master/appearance/assets.json').then((r) => r.json())
          ]);

        const loaded: LoadedDebugMasters = {
          species: spJson.species as SpeciesDef[],
          attributes: attrJson.attributes as AttributeDef[],
          nicksMatrix: parseNicksCsv(nicksCsv),
          speciesDefaults: defJson.speciesDefaults as Record<string, SpeciesFaceProfile>,
          speciesLayouts: layJson.speciesLayouts as Record<string, SpeciesFaceLayout>,
          commonParts: cpJson.parts as Record<string, CommonPartDef>,
          partCompatibility: compatJson as SpeciesPartCompatibilityMap,
          bodies: astJson.bodies as BodyAssetDef[]
        };
        setMasters(loaded);

        // 初期状態からすぐ配合も試せるよう初代サンプルペア（♂・♀）を用意
        const a1 = makeSyntheticAnalysis('STARTER_ALPHA_FIRE_PHOTO', 230, 45, 55);
        const a2 = makeSyntheticAnalysis('STARTER_BETA_WATER_PHOTO', 30, 140, 235);
        const m1 = generateMonsterFromPhoto({
          analysis: a1,
          context: {
            worldId: 'debug-world',
            centerId: 'debug-center',
            monsterId: 'dbg-starter-1',
            name: 'サンプル初代♂',
            birthDay: 0,
            birthUtcMs: 1733600001000
          },
          masters: loaded
        });
        const m2 = generateMonsterFromPhoto({
          analysis: a2,
          context: {
            worldId: 'debug-world',
            centerId: 'debug-center',
            monsterId: 'dbg-starter-2',
            name: 'サンプル初代♀',
            birthDay: 0,
            birthUtcMs: 1733600002000
          },
          masters: loaded
        });
        const starterSireRaw: MonsterEntity = { ...m1.monster, sex: 0, lifeStage: 2 };
        const starterDamRaw: MonsterEntity = { ...m2.monster, sex: 1, lifeStage: 2 };
        const syn1 = generateSyntheticPedigree({
          founder: starterSireRaw,
          speciesList: loaded.species,
          seed: 1001,
          inbreeding: 'none'
        });
        const syn2 = generateSyntheticPedigree({
          founder: starterDamRaw,
          speciesList: loaded.species,
          seed: 2002,
          inbreeding: 'none'
        });
        const starterSire = syn1.founder;
        const starterDam = syn2.founder;

        setPhotoAnalysis(a1);
        setLastFileName('初期サンプル（合成赤系テストデータ）');
        setPhotoResult({ monster: starterSire, trace: m1.trace });
        setSyntheticAncestors({
          [starterSire.monsterId]: syn1.ancestors,
          [starterDam.monsterId]: syn2.ancestors
        });
        setStock([starterSire, starterDam]);
        setFatherId(starterSire.monsterId);
        setMotherId(starterDam.monsterId);
        setSelectedPedigreeId(starterSire.monsterId);
        seqRef.current = 3;
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);

  const pedigreeMap = useMemo(() => {
    const m = new Map<string, PedigreeEntry>();
    for (const list of Object.values(syntheticAncestors)) {
      for (const anc of list) {
        m.set(anc.monsterId, anc);
      }
    }
    for (const mon of stock) {
      m.set(mon.monsterId, monsterToPedigreeEntry(mon));
    }
    return m;
  }, [stock, syntheticAncestors]);

  const applySyntheticIfEnabled = (
    monster: MonsterEntity,
    photoHashHex: string,
    mode: 'off' | SyntheticInbreedingMode,
    loadedMasters: LoadedDebugMasters,
    extraNonce = 0
  ): { monster: MonsterEntity; ancestors: PedigreeEntry[] | null } => {
    if (mode === 'off') {
      return { monster, ancestors: null };
    }
    const baseSeed = digestToSeed32(hexToBytes(photoHashHex), 0);
    const seed = (baseSeed ^ (Math.trunc(monster.birthUtcMs) >>> 0) ^ (extraNonce * 2654435761)) >>> 0;
    const syn = generateSyntheticPedigree({
      founder: monster,
      speciesList: loadedMasters.species,
      seed,
      inbreeding: mode
    });
    return { monster: syn.founder, ancestors: syn.ancestors };
  };

  const lookup = (id: string) => pedigreeMap.get(id);

  const speciesName = (id: string) => masters?.species.find((s) => s.id === id)?.name ?? id;
  const lineageName = (numId: number) =>
    `${masters?.species.find((s) => s.numId === numId)?.name ?? numId}系`;
  const attrName = (numId: number) =>
    masters?.attributes.find((a) => a.numId === numId)?.name ?? String(numId);

  const runPhotoBirthFromAnalysis = (
    analysis: PhotoAnalysisResult,
    opts: PhotoGenerationOptions,
    customName?: string,
    autoStock = false,
    pedMode: 'off' | SyntheticInbreedingMode = syntheticPedigreeMode
  ) => {
    if (!masters) return;
    const seq = seqRef.current++;
    const birthUtcMs = Date.now() + seq;
    const monsterId = `dbg-photo-${seq}`;
    const name = (customName ?? photoNameInput).trim() || `フォト個体#${seq}`;
    const rawRes = generateMonsterFromPhoto({
      analysis,
      context: {
        worldId: 'debug-world',
        centerId: 'debug-center',
        monsterId,
        name,
        birthDay: 0,
        birthUtcMs
      },
      masters,
      options: opts
    });
    const synRes = applySyntheticIfEnabled(
      rawRes.monster,
      analysis.photoHashHex,
      pedMode,
      masters,
      seq
    );
    const finalRes = { monster: synRes.monster, trace: rawRes.trace };
    setPhotoResult(finalRes);
    if (synRes.ancestors) {
      setSyntheticAncestors((prev) => ({
        ...prev,
        [finalRes.monster.monsterId]: synRes.ancestors!
      }));
    }
    if (autoStock) {
      setStock((prev) => [finalRes.monster, ...prev]);
      setSelectedPedigreeId(finalRes.monster.monsterId);
      if (finalRes.monster.sex === 0) setFatherId(finalRes.monster.monsterId);
      else setMotherId(finalRes.monster.monsterId);
    }
    return finalRes;
  };

  const handlePhotoFiles = async (files: FileList | File[]) => {
    if (!masters) return;
    const rawList = Array.from(files);
    const arr = rawList.filter(
      (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name)
    );
    if (arr.length === 0) {
      setStatusMessage('画像ファイル（PNG / JPEG / WebP 等）を選択してください。');
      return;
    }

    setIsAnalyzingPhoto(true);
    setStatusMessage(`写真を解析中…（${arr.length}枚）`);
    try {
      const added: MonsterEntity[] = [];
      const newAncestors: Record<string, PedigreeEntry[]> = {};
      for (let i = 0; i < arr.length; i++) {
        const file = arr[i]!;
        const analysis = await analyzePhotoBlobAndDiscard(file);
        const baseName = file.name.replace(/\.[^.]+$/, '').slice(0, 14) || 'フォトモン';
        const seq = seqRef.current++;
        const rawRes = generateMonsterFromPhoto({
          analysis,
          context: {
            worldId: 'debug-world',
            centerId: 'debug-center',
            monsterId: `dbg-photo-${seq}`,
            name: arr.length > 1 ? `${baseName}#${seq}` : baseName,
            birthDay: 0,
            birthUtcMs: Date.now() + seq
          },
          masters,
          options: photoOptions
        });
        const synRes = applySyntheticIfEnabled(
          rawRes.monster,
          analysis.photoHashHex,
          syntheticPedigreeMode,
          masters,
          seq
        );
        const finalRes = { monster: synRes.monster, trace: rawRes.trace };
        if (synRes.ancestors) {
          newAncestors[finalRes.monster.monsterId] = synRes.ancestors;
        }
        added.push(finalRes.monster);
        if (i === arr.length - 1) {
          setPhotoAnalysis(analysis);
          setLastFileName(
            `${file.name} (${analysis.byteLength.toLocaleString()} bytes → 解析後バイナリ即破棄済)`
          );
          setPhotoNameInput(baseName);
          setPhotoResult(finalRes);
        }
      }

      if (Object.keys(newAncestors).length > 0) {
        setSyntheticAncestors((prev) => ({ ...prev, ...newAncestors }));
      }
      setStock((prev) => [...added.reverse(), ...prev]);
      const latest = added[0];
      if (latest) {
        setSelectedPedigreeId(latest.monsterId);
        if (latest.sex === 0) setFatherId(latest.monsterId);
        else setMotherId(latest.monsterId);
      }
      setStatusMessage(
        `${added.length}枚の写真を解析し、元画像を破棄してモンスターをストックへ追加しました。`
      );
    } catch (err) {
      setStatusMessage(
        `写真解析エラー: ${err instanceof Error ? err.message : String(err)}（対応形式: PNG / JPEG / WebP / GIF / BMP）`
      );
    } finally {
      setIsAnalyzingPhoto(false);
    }
  };

  // Ctrl+V（クリップボード画像貼り付け）対応：内蔵ブラウザ等でもOSファイルダイアログなしで画像投入可能
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        setActiveTab('photo');
        void handlePhotoFiles(imageFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  // オプション変更時に現在の解析済みハッシュで即プレビュー更新
  const updatePhotoOption = (patch: Partial<PhotoGenerationOptions>) => {
    const next = { ...photoOptions, ...patch };
    setPhotoOptions(next);
    if (photoAnalysis && masters) {
      runPhotoBirthFromAnalysis(photoAnalysis, next, photoNameInput, false);
    }
  };

  // 希少種レシピ（機獣 2代 30%：機械×犬）をワンクリックで構築するデバッグ補助
  const addRareRecipeTestPreset = () => {
    if (!masters) return;
    const makeFixedSpeciesFounder = (
      spId: string,
      sex: 0 | 1,
      attrId: number,
      label: string
    ): MonsterEntity => {
      const seq = seqRef.current++;
      const analysis = makeSyntheticAnalysis(`RARE_PRESET_${spId}_${seq}`, 180, 190, 210);
      const base = generateMonsterFromPhoto({
        analysis,
        context: {
          worldId: 'debug-world',
          centerId: 'debug-center',
          monsterId: `dbg-preset-${seq}`,
          name: label,
          birthDay: 0,
          birthUtcMs: 1733700000000 + seq
        },
        masters
      }).monster;
      const def = masters.speciesDefaults[spId]!;
      const lay = masters.speciesLayouts[spId]!;
      const spDef = masters.species.find((s) => s.id === spId)!;
      const pots = spDef.tendency.map((t) => t * 210) as MonsterEntity['potentialStats'];
      const elem = ['fire', 'water', 'grass', 'lightning', 'earth', 'light', 'dark'][attrId % 7] as MonsterEntity['appearance']['element'];
      return {
        ...base,
        sex,
        lifeStage: 2,
        speciesId: spId,
        lineageId: spDef.numId,
        attrId,
        potentialStats: pots,
        currentStats: pots.map((p) => Math.round(p * 0.9)) as MonsterEntity['currentStats'],
        factorMask32: 0b000000011011,
        appearance: {
          appearanceVersion: 19,
          speciesId: spId,
          element: elem,
          profile: structuredClone(def),
          baseline: structuredClone(def),
          layout: structuredClone(lay),
          genes: base.appearance.genes
        }
      };
    };

    // 機獣レシピ（2代目に機械12・犬04が必要、父方・母方に別々に機械と犬を持つ）
    const patGfMech = makeFixedSpeciesFounder('12', 0, 3, '祖父・機械♂');
    const patGmFairy = makeFixedSpeciesFounder('02', 1, 5, '祖母・妖精♀');
    const matGfDog = makeFixedSpeciesFounder('04', 0, 0, '外祖父・犬♂');
    const matGmCat = makeFixedSpeciesFounder('05', 1, 2, '外祖母・猫♀');

    const tempMap = new Map(pedigreeMap);
    for (const f of [patGfMech, patGmFairy, matGfDog, matGmCat]) {
      tempMap.set(f.monsterId, monsterToPedigreeEntry(f));
    }
    const tempLookup = (id: string) => tempMap.get(id);

    const rng = new Mulberry32Rng(777);
    const sireRes = breedMonsters({
      father: patGfMech,
      mother: patGmFairy,
      childContext: {
        worldId: 'debug-world',
        centerId: 'debug-center',
        monsterId: `dbg-preset-${seqRef.current++}`,
        name: '機獣候補の父♂',
        birthDay: 0,
        birthUtcMs: Date.now()
      },
      lookup: tempLookup,
      masters,
      rng
    });
    const damRes = breedMonsters({
      father: matGfDog,
      mother: matGmCat,
      childContext: {
        worldId: 'debug-world',
        centerId: 'debug-center',
        monsterId: `dbg-preset-${seqRef.current++}`,
        name: '機獣候補の母♀',
        birthDay: 0,
        birthUtcMs: Date.now() + 1
      },
      lookup: tempLookup,
      masters,
      rng
    });

    const readySire: MonsterEntity = { ...sireRes.child, sex: 0, lifeStage: 2 };
    const readyDam: MonsterEntity = { ...damRes.child, sex: 1, lifeStage: 2 };

    setStock((prev) => [readySire, readyDam, patGfMech, patGmFairy, matGfDog, matGmCat, ...prev]);
    setFatherId(readySire.monsterId);
    setMotherId(readyDam.monsterId);
    setSelectedPedigreeId(readySire.monsterId);
    setActiveTab('breed');
    setStatusMessage('希少種「機獣（2代：機械×犬、誕生率30%）」条件を満たす2世代家系をストックに追加し、父母にセットしました！');
  };

  const father = stock.find((m) => m.monsterId === fatherId) ?? null;
  const mother = stock.find((m) => m.monsterId === motherId) ?? null;

  const pairPreview = useMemo(() => {
    if (!masters || !father || !mother) return null;
    return previewBreedingPair({
      father,
      mother,
      lookup,
      masters
    });
  }, [masters, father, mother, pedigreeMap]);

  const handleBreedSingle = (e: Event) => {
    e.preventDefault();
    if (!masters || !father || !mother) return;
    const parsedSeed = parseInt(breedSeedInput, 10);
    const seedNum = Number.isFinite(parsedSeed) ? parsedSeed >>> 0 : (Date.now() >>> 0);
    const rng = new Mulberry32Rng(seedNum);
    const seq = seqRef.current++;

    try {
      const res = breedMonsters({
        father,
        mother,
        childContext: {
          worldId: 'debug-world',
          centerId: 'debug-center',
          monsterId: `dbg-child-${seq}`,
          name: `${childNameInput.trim() || '産駒'}#${seq}`,
          birthDay: 0,
          birthUtcMs: Date.now() + seq
        },
        lookup,
        masters,
        rng,
        options: breedOptions
      });
      setLastBreedResult(res);
      setStock((prev) => [res.child, ...prev]);
      setSelectedPedigreeId(res.child.monsterId);
      if (autoIncrementSeed) {
        setBreedSeedInput(String((seedNum + 1) >>> 0));
      }
      setStatusMessage(
        `配合成功：「${res.child.name}」（第${res.child.generation}世代 / ${speciesName(res.child.speciesId)} / ${attrName(res.child.attrId)}）が誕生しストックに追加されました。`
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBreedBatch10 = () => {
    if (!masters || !father || !mother) return;
    const parsedSeed = parseInt(breedSeedInput, 10);
    const baseSeed = Number.isFinite(parsedSeed) ? parsedSeed >>> 0 : (Date.now() >>> 0);
    const results: BreedingExecutionResult[] = [];

    try {
      for (let i = 0; i < 10; i++) {
        const rng = new Mulberry32Rng((baseSeed + i * 7919) >>> 0);
        const res = breedMonsters({
          father,
          mother,
          childContext: {
            worldId: 'debug-world',
            centerId: 'debug-center',
            monsterId: `dbg-batch-${baseSeed}-${i}`,
            name: `${childNameInput.trim() || '兄弟'}#${i + 1}`,
            birthDay: 0,
            birthUtcMs: Date.now() + i
          },
          lookup,
          masters,
          rng,
          options: breedOptions
        });
        results.push(res);
      }
      setBatchBreedResults(results);
      if (results[0]) setLastBreedResult(results[0]);
      setStatusMessage(`基準シード ${baseSeed} から同条件10連配合シミュレーションを実行しました（気に入った個体をストックへ登録できます）。`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  // Tablist keyboard navigation (selection follows focus - modern-web-guidance: tabs)
  const tabOrder: TabId[] = ['photo', 'breed', 'stock'];
  const handleTabKeyDown = (e: KeyboardEvent, current: TabId) => {
    const idx = tabOrder.indexOf(current);
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabOrder.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabOrder.length) % tabOrder.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabOrder.length - 1;

    if (nextIdx >= 0) {
      e.preventDefault();
      const nextTab = tabOrder[nextIdx]!;
      setActiveTab(nextTab);
      const btn = tabBtnRefs.current[nextTab];
      btn?.focus();
      btn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };

  const selectedPedigreeMonster =
    stock.find((m) => m.monsterId === selectedPedigreeId) ?? stock[0] ?? null;
  const selectedPedigreeSlots = useMemo(() => {
    if (!selectedPedigreeMonster) return [];
    return build5GenAncestorSlots(
      selectedPedigreeMonster.sireId,
      selectedPedigreeMonster.damId,
      lookup
    );
  }, [selectedPedigreeMonster, pedigreeMap]);
  const selectedPedigreeInbreeding = useMemo(
    () => detectInbreedingCrosses(selectedPedigreeSlots),
    [selectedPedigreeSlots]
  );

  if (loadError) {
    return (
      <main class="dbg-shell">
        <p style={{ color: 'var(--danger)', fontWeight: 700 }}>マスター読込エラー: {loadError}</p>
      </main>
    );
  }

  if (!masters) {
    return (
      <main class="dbg-shell">
        <p>マスターデータ・V19外見定義を読み込み中…</p>
      </main>
    );
  }

  return (
    <main class="dbg-shell">
      <header class="dbg-header">
        <div class="dbg-title-block">
          <h1>IMAMON デバッグシミュレーター（写真誕生 ＆ 配合・5代血統検証）</h1>
          <p class="dbg-subtitle">
            本編とは独立した検証ページ（<code>/debug.html</code>）｜正本 v0.172 ＆ V19（25種族×175ボディ×158顔パーツ）準拠｜現在ストック:{' '}
            <strong>{stock.length}体</strong>
          </p>
        </div>
        <div class="dbg-header-actions">
          <button type="button" class="btn btn-sm" onClick={addRareRecipeTestPreset}>
            ＋ 希少種（機獣30%）検証家系を投入
          </button>
          <a href="/" class="btn btn-sm" style={{ textDecoration: 'none' }}>
            本編トップ（/）へ戻る
          </a>
        </div>
      </header>

      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          style={{
            background: 'var(--accent-soft)',
            border: '1px solid var(--accent)',
            borderRadius: '8px',
            padding: '0.55rem 0.85rem',
            marginBlockEnd: '0.85rem',
            fontSize: '0.88rem',
            fontWeight: 600
          }}
        >
          {statusMessage}
        </div>
      )}

      {/* Accessible Tablist (modern-web-guidance: tabs) */}
      <div role="tablist" aria-label="シミュレーター機能切替" class="dbg-tablist">
        <button
          type="button"
          role="tab"
          id="tab-photo"
          ref={(el) => {
            tabBtnRefs.current.photo = el;
          }}
          aria-selected={activeTab === 'photo'}
          tabIndex={activeTab === 'photo' ? 0 : -1}
          onClick={() => setActiveTab('photo')}
          onKeyDown={(e) => handleTabKeyDown(e, 'photo')}
        >
          1. 写真からモンスター生成
        </button>
        <button
          type="button"
          role="tab"
          id="tab-breed"
          ref={(el) => {
            tabBtnRefs.current.breed = el;
          }}
          aria-selected={activeTab === 'breed'}
          tabIndex={activeTab === 'breed' ? 0 : -1}
          onClick={() => setActiveTab('breed')}
          onKeyDown={(e) => handleTabKeyDown(e, 'breed')}
        >
          2. 配合シミュレーター（ニックス・希少種・遺伝）
        </button>
        <button
          type="button"
          role="tab"
          id="tab-stock"
          ref={(el) => {
            tabBtnRefs.current.stock = el;
          }}
          aria-selected={activeTab === 'stock'}
          tabIndex={activeTab === 'stock' ? 0 : -1}
          onClick={() => setActiveTab('stock')}
          onKeyDown={(e) => handleTabKeyDown(e, 'stock')}
        >
          3. 個体ストック ＆ 5代血統表（{stock.length}）
        </button>
      </div>

      <div class="dbg-panels">
        {/* ==================== TAB 1: 写真生成 ==================== */}
        <div
          role="tabpanel"
          aria-labelledby="tab-photo"
          hidden={activeTab !== 'photo'}
        >
          <div class="tabpanel-inner">
            <div class="dbg-two-col">
              {/* Left Column: Upload & Provisional Controls */}
              <div class="dbg-card">
                <h2>写真入力 ＆ 暫定パラメータ切替</h2>

                <div
                  class={`photo-dropzone${isDragOver ? ' is-dragover' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    if (e.dataTransfer?.files?.length) {
                      void handlePhotoFiles(e.dataTransfer.files);
                    }
                  }}
                >
                  <div class="field-group" style={{ alignItems: 'center', marginBlockEnd: '0.5rem' }}>
                    <label for="photo-file-input">
                      写真ファイルを選択（複数枚同時選択・ドラッグ＆ドロップ・Ctrl+V画像貼付対応）
                    </label>
                    <div class="btn-row" style={{ justifyContent: 'center', marginBlock: '0.25rem' }}>
                      <button
                        type="button"
                        class="btn btn-primary"
                        disabled={isAnalyzingPhoto}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        {isAnalyzingPhoto ? '解析中…' : '📁 写真ファイルを選択する'}
                      </button>
                    </div>
                    <input
                      ref={fileInputRef}
                      id="photo-file-input"
                      name="photo_files"
                      type="file"
                      accept="image/*"
                      multiple
                      class="field-control"
                      onChange={(e) => {
                        const input = e.currentTarget as HTMLInputElement;
                        if (input.files && input.files.length > 0) {
                          const snapshotFiles = Array.from(input.files);
                          // 同じ写真を連続で再選択しても onChange が発火するようクリア
                          input.value = '';
                          void handlePhotoFiles(snapshotFiles);
                        }
                      }}
                    />
                  </div>
                  <p style={{ margin: '0 0 0.3rem', fontSize: '0.8rem', color: 'var(--warn)', fontWeight: 600 }}>
                    ※Antigravity内蔵ブラウザ画面ではOSのファイル選択ダイアログが表示されません。ローカル写真を選ぶ場合は通常の Chrome / Edge で{' '}
                    <code>http://127.0.0.1:5173/debug.html</code> を開くか、画像をコピーして画面上で <code>Ctrl+V</code> してください。
                  </p>
                  <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                    ※WebCrypto SHA-256と64×64色解析後に元画像バイナリは即ゼロクリア破棄されます
                  </p>
                </div>

                <fieldset class="dbg-fieldset">
                  <legend>手元に画像がない場合：合成テスト写真でワンクリック誕生</legend>
                  <div class="btn-row">
                    {(
                      [
                        ['crimson_fire', '赤系(炎)'],
                        ['ocean_water', '青系(水)'],
                        ['forest_grass', '緑系(草)'],
                        ['thunder_gold', '黄系(雷)'],
                        ['night_dark', '暗紫(闇)'],
                        ['mono_gray', '無彩色(無)']
                      ] as const
                    ).map(([preset, label]) => (
                      <button
                        key={preset}
                        type="button"
                        class="btn btn-sm"
                        onClick={async () => {
                          const f = await createSyntheticTestPhotoBlob(preset, seqRef.current);
                          await handlePhotoFiles([f]);
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </fieldset>

                <fieldset class="dbg-fieldset">
                  <legend>未決・暫定仕様の検証オプション（OPEN-S01〜S03）</legend>

                  <div class="field-group">
                    <label for="photo-name-input">誕生モンスター名</label>
                    <input
                      id="photo-name-input"
                      name="photo_monster_name"
                      type="text"
                      class="field-control"
                      value={photoNameInput}
                      onInput={(e) => setPhotoNameInput((e.currentTarget as HTMLInputElement).value)}
                    />
                  </div>

                  <div class="field-group">
                    <label for="part-mode-select">顔パーツ選出範囲</label>
                    <select
                      id="part-mode-select"
                      name="part_selection_mode"
                      class="field-control"
                      value={photoOptions.partSelectionMode}
                      onChange={(e) =>
                        updatePhotoOption({
                          partSelectionMode: (e.currentTarget as HTMLSelectElement)
                            .value as PhotoPartSelectionMode
                        })
                      }
                    >
                      <option value="compatible">
                        種族適合パーツ抽選（part_compatibility.json 準拠・推奨）
                      </option>
                      <option value="species_default">種族標準顔のみ（species_defaults.json 固定）</option>
                      <option value="all_parts">全158パーツ開放（固定器官部位のみ除外）</option>
                    </select>
                  </div>

                  <div class="field-group">
                    <label for="attr-override-select">属性決定方式</label>
                    <select
                      id="attr-override-select"
                      name="attr_override"
                      class="field-control"
                      value={
                        photoOptions.overrideAttrId === null || photoOptions.overrideAttrId === undefined
                          ? 'auto'
                          : String(photoOptions.overrideAttrId)
                      }
                      onChange={(e) => {
                        const v = (e.currentTarget as HTMLSelectElement).value;
                        updatePhotoOption({
                          overrideAttrId: v === 'auto' ? null : parseInt(v, 10)
                        });
                      }}
                    >
                      <option value="auto">写真の色ヒストグラムから自動判定</option>
                      {masters.attributes.map((a) => (
                        <option key={a.id} value={String(a.numId)}>
                          手動テスト固定：{a.numId} {a.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div class="check-row">
                    <input
                      id="chk-allow-neutral"
                      name="allow_neutral"
                      type="checkbox"
                      checked={Boolean(photoOptions.allowNeutralAttribute)}
                      onChange={(e) =>
                        updatePhotoOption({
                          allowNeutralAttribute: (e.currentTarget as HTMLInputElement).checked
                        })
                      }
                    />
                    <label for="chk-allow-neutral">
                      無彩色写真で「無属性（neutral）」の選出を許可する（ボディは7属性へ決定論マッピング）
                    </label>
                  </div>

                  <div class="field-group">
                    <label for="deviation-preset-select">
                      顔パーツの「標準からのずれ量」生成幅（大きさ・横縦位置・角度・間隔）
                    </label>
                    <select
                      id="deviation-preset-select"
                      name="deviation_preset"
                      class="field-control"
                      value={
                        photoOptions.enableAppearanceJitter === false
                          ? 'none'
                          : (photoOptions.deviationPreset ?? 'standard')
                      }
                      onChange={(e) => {
                        const v = (e.currentTarget as HTMLSelectElement)
                          .value as PhotoGenerationOptions['deviationPreset'];
                        updatePhotoOption({
                          deviationPreset: v,
                          enableAppearanceJitter: v !== 'none'
                        });
                      }}
                    >
                      <option value="none">ずれなし（種族標準そのまま）</option>
                      <option value="mild">小（横±0.4 / 縦±1.5 / 拡大±8% / 目角±6°・他±3°）</option>
                      <option value="standard">標準（横±0.8 / 縦±2.5 / 拡大±15% / 目角±16°・他±6°）</option>
                      <option value="wide">大（横±1.5 / 縦±4.0 / 拡大±25% / 目角±24°・他±10°）</option>
                    </select>
                  </div>

                  <div class="field-group">
                    <label for="synthetic-pedigree-select">
                      初代（写真誕生）への5代擬似血統の自動付与
                    </label>
                    <select
                      id="synthetic-pedigree-select"
                      name="synthetic_pedigree_mode"
                      class="field-control"
                      value={syntheticPedigreeMode}
                      onChange={(e) => {
                        const mode = (e.currentTarget as HTMLSelectElement).value as
                          | 'off'
                          | SyntheticInbreedingMode;
                        setSyntheticPedigreeMode(mode);
                        if (photoAnalysis && masters) {
                          runPhotoBirthFromAnalysis(photoAnalysis, photoOptions, photoNameInput, false, mode);
                        }
                      }}
                    >
                      <option value="none">あり（アウトブリード5代血統・推奨）</option>
                      <option value="light">あり（軽いインブリード含：4×5〜3×5）</option>
                      <option value="moderate">あり（中程度インブリード含：3×4〜3×5）</option>
                      <option value="off">なし（完全初代・親なし）</option>
                    </select>
                  </div>

                  <div class="check-row">
                    <input
                      id="chk-proto-256"
                      name="proto_256"
                      type="checkbox"
                      checked={Boolean(photoOptions.enableProto1In256)}
                      onChange={(e) =>
                        updatePhotoOption({
                          enableProto1In256: (e.currentTarget as HTMLInputElement).checked
                        })
                      }
                    />
                    <label for="chk-proto-256">希少種「プロト（ID 24）」1/256 出現を有効化</label>
                  </div>

                  <div class="check-row">
                    <input
                      id="chk-force-proto"
                      name="force_proto"
                      type="checkbox"
                      checked={Boolean(photoOptions.forceProto)}
                      onChange={(e) =>
                        updatePhotoOption({
                          forceProto: (e.currentTarget as HTMLInputElement).checked
                        })
                      }
                    />
                    <label for="chk-force-proto">【デバッグ】強制的に「プロト」として誕生させる</label>
                  </div>
                </fieldset>

                {photoAnalysis && (
                  <div class="btn-row">
                    <button
                      type="button"
                      class="btn btn-primary"
                      onClick={() => {
                        const res = runPhotoBirthFromAnalysis(
                          photoAnalysis,
                          photoOptions,
                          photoNameInput,
                          true
                        );
                        if (res) {
                          setStatusMessage(
                            `同一写真ハッシュで別時刻個体「${res.monster.name}」を生成しストックに追加しました（外見100%一致・内部素質のみ変化）。`
                          );
                        }
                      }}
                    >
                      同一写真ハッシュで別時刻個体を生成＆ストック追加
                    </button>
                  </div>
                )}
              </div>

              {/* Right Column: Generated Monster & Internal Debug Inspector */}
              <div class="dbg-card-white">
                {photoResult && photoAnalysis ? (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.5rem',
                        marginBlockEnd: '0.75rem'
                      }}
                    >
                      <h2 style={{ margin: 0 }}>
                        誕生結果：{photoResult.monster.name}（
                        {photoResult.monster.sex === 0 ? '♂ オス' : '♀ メス'}）
                      </h2>
                      <div class="btn-row">
                        {!stock.some((s) => s.monsterId === photoResult.monster.monsterId) && (
                          <button
                            type="button"
                            class="btn btn-sm btn-primary"
                            onClick={() => {
                              setStock((prev) => [photoResult.monster, ...prev]);
                              setStatusMessage(`「${photoResult.monster.name}」をストックへ登録しました。`);
                            }}
                          >
                            この個体をストックに登録
                          </button>
                        )}
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={() => {
                            if (!stock.some((s) => s.monsterId === photoResult.monster.monsterId)) {
                              setStock((prev) => [photoResult.monster, ...prev]);
                            }
                            setSelectedPedigreeId(photoResult.monster.monsterId);
                            setActiveTab('stock');
                          }}
                        >
                          5代血統表を確認
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm"
                          onClick={() => {
                            if (!stock.some((s) => s.monsterId === photoResult.monster.monsterId)) {
                              setStock((prev) => [photoResult.monster, ...prev]);
                            }
                            if (photoResult.monster.sex === 0) setFatherId(photoResult.monster.monsterId);
                            else setMotherId(photoResult.monster.monsterId);
                            setActiveTab('breed');
                          }}
                        >
                          {photoResult.monster.sex === 0 ? '父（♂）にセットして配合タブへ' : '母（♀）にセットして配合タブへ'}
                        </button>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(220px, 300px) minmax(0, 1fr)',
                        gap: '1rem',
                        alignItems: 'start'
                      }}
                    >
                      <div>
                        <MonsterCanvasView
                          snapshot={photoResult.monster.appearance}
                          bodies={masters.bodies}
                          commonParts={masters.commonParts}
                        />
                        <div style={{ marginBlockStart: '0.6rem', fontSize: '0.8rem' }}>
                          <div>
                            <strong>入力元:</strong> {lastFileName}
                          </div>
                          <div style={{ marginBlockStart: '0.35rem' }}>
                            <strong>抽出上位5色:</strong>
                          </div>
                          <div class="swatch-row" style={{ marginBlockStart: '0.25rem' }}>
                            {photoAnalysis.color.dominantColorsHex.map((hex) => (
                              <span key={hex} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                <span class="color-swatch" style={{ background: hex }} />
                                <code>{hex}</code>
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div>
                        <dl class="kv-grid" style={{ marginBlockStart: 0 }}>
                          <div class="kv-item">
                            <dt>種族 / 系統</dt>
                            <dd>
                              {photoResult.monster.speciesId} {speciesName(photoResult.monster.speciesId)} /{' '}
                              {lineageName(photoResult.monster.lineageId)}
                            </dd>
                          </div>
                          <div class="kv-item">
                            <dt>属性（ボディ描画色）</dt>
                            <dd>
                              {attrName(photoResult.monster.attrId)}（body: {photoResult.monster.appearance.element}）
                            </dd>
                          </div>
                          <div class="kv-item">
                            <dt>成長タイプ（LIFE bit 16-17）</dt>
                            <dd>
                              {GROWTH_TYPE_LABELS[photoResult.monster.growthType]}（bit={photoResult.trace.growthTypeBits}）
                            </dd>
                          </div>
                          <div class="kv-item">
                            <dt>【隠し】安定度 / 体質</dt>
                            <dd>
                              安定度 {photoResult.monster.stability} / {CONSTITUTION_LABELS[photoResult.monster.constitution]}
                            </dd>
                          </div>
                          <div class="kv-item">
                            <dt>【隠し】生命寿命（基本×体質）</dt>
                            <dd>
                              {photoResult.monster.lifespanDays}日（約
                              {(photoResult.monster.lifespanDays / 350).toFixed(1)}年 = 基本
                              {photoResult.trace.baseLifespanYears}年×{photoResult.trace.constitutionLifespanMult}）
                            </dd>
                          </div>
                          <div class="kv-item">
                            <dt>【隠し】成長5項目 [P,L,E,D,衰]</dt>
                            <dd>{photoResult.monster.growthParams.join(' / ')}</dd>
                          </div>
                          <div class="kv-item">
                            <dt>印象評価（可 / か / 不）</dt>
                            <dd>
                              可{photoAnalysis.impression.cute} / か{photoAnalysis.impression.cool} / 不
                              {photoAnalysis.impression.creepy}（主:{photoAnalysis.impression.dominant}）
                            </dd>
                          </div>
                          <div class="kv-item">
                            <dt>プロト抽選バイト（0で発動）</dt>
                            <dd>
                              {photoResult.trace.protoRollByte} / 255{' '}
                              {photoResult.trace.isProtoTriggered ? '★発動' : ''}
                            </dd>
                          </div>
                        </dl>

                        <div style={{ marginBlockEnd: '0.65rem' }}>
                          <strong style={{ fontSize: '0.85rem' }}>
                            獲得因子（32bit: 0x{photoResult.monster.factorMask32.toString(16).padStart(8, '0')}）:{' '}
                          </strong>
                          <FactorBadges mask32={photoResult.monster.factorMask32} />
                        </div>

                        <div style={{ fontSize: '0.78rem', color: 'var(--ink-muted)', marginBlockEnd: '0.65rem' }}>
                          <div>
                            <strong>写真 SHA-256:</strong> <code>{photoResult.trace.photoHashHex}</code>
                          </div>
                          <div>
                            <strong>V19顔パーツ:</strong>{' '}
                            {(['eyes', 'noses', 'mouths', 'ears', 'horns', 'crests'] as const)
                              .map((c) => `${c}=${photoResult.monster.appearance.profile[c].id}`)
                              .join(' / ')}
                          </div>
                        </div>

                        <StatComparisonChart
                          title="8能力・種族標準値との差（70%〜130% レンジ）"
                          potentialStats={photoResult.monster.potentialStats}
                          speciesDef={
                            masters.species.find((s) => s.id === photoResult.monster.speciesId)!
                          }
                        />

                        <div style={{ marginBlockEnd: '0.75rem' }}>
                          <AppearanceDeviationTable
                            snapshot={photoResult.monster.appearance}
                            captionId="photo-deviation-caption"
                          />
                        </div>

                        {/* Responsive 8-stat table */}
                        <div
                          tabIndex={0}
                          role="region"
                          aria-labelledby="photo-stat-caption"
                          class="table-wrapper"
                        >
                          <table
                            class="resp-table"
                            style={
                              {
                                '--label-2': '"傾向"',
                                '--label-3': '"基準B"',
                                '--label-4': '"【隠し】潜在P"',
                                '--label-5': '"基準比"',
                                '--label-6': '"初期実能力(0.2P)"'
                              } as Record<string, string>
                            }
                          >
                            <caption id="photo-stat-caption">
                              8能力詳細（潜在合計: {sumStats(photoResult.monster.potentialStats)} / 基準4800 / 初期合計:{' '}
                              {sumStats(photoResult.monster.currentStats)}）
                            </caption>
                            <thead>
                              <tr>
                                <th scope="col">能力</th>
                                <th scope="col">傾向</th>
                                <th scope="col">基準B</th>
                                <th scope="col">【隠し】潜在P</th>
                                <th scope="col">基準比</th>
                                <th scope="col">初期実能力(0.2P)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {STAT_NAMES.map((stName, idx) => {
                                const baseB = photoResult.trace.speciesBaseStats[idx]!;
                                const pot = photoResult.monster.potentialStats[idx]!;
                                const cur = photoResult.monster.currentStats[idx]!;
                                const spDef = masters.species.find(
                                  (s) => s.id === photoResult.monster.speciesId
                                )!;
                                return (
                                  <tr key={stName}>
                                    <th scope="row">{stName}</th>
                                    <td>★{spDef.tendency[idx]}</td>
                                    <td>{baseB}</td>
                                    <td>{pot.toFixed(1)}</td>
                                    <td>{((pot / baseB) * 100).toFixed(1)}%</td>
                                    <td>{cur.toFixed(1)}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <p>写真を選択するとここに誕生個体と全内部パラメータが表示されます。</p>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ==================== TAB 2: 配合シミュレーター ==================== */}
        <div
          role="tabpanel"
          aria-labelledby="tab-breed"
          hidden={activeTab !== 'breed'}
        >
          <div class="tabpanel-inner">
            <form onSubmit={handleBreedSingle}>
              <div class="dbg-three-col" style={{ marginBlockEnd: '1rem' }}>
                {/* Father Card */}
                <div class="dbg-card">
                  <h2>父（Sire / ♂）選択</h2>
                  <div class="field-group">
                    <label for="select-father">ストックから父個体を選択</label>
                    <select
                      id="select-father"
                      name="father_id"
                      class="field-control"
                      value={fatherId}
                      onChange={(e) => setFatherId((e.currentTarget as HTMLSelectElement).value)}
                    >
                      {stock.map((m) => (
                        <option key={m.monsterId} value={m.monsterId}>
                          [{m.sex === 0 ? '♂' : '♀'} G{m.generation}] {m.name}（
                          {speciesName(m.speciesId)} / {lineageName(m.lineageId)} / 潜計
                          {sumStats(m.potentialStats)}）
                        </option>
                      ))}
                    </select>
                  </div>
                  {father && (
                    <>
                      <MonsterCanvasView
                        snapshot={father.appearance}
                        bodies={masters.bodies}
                        commonParts={masters.commonParts}
                        compact
                      />
                      <div style={{ marginBlockStart: '0.5rem', fontSize: '0.82rem' }}>
                        <div>
                          <strong>種族/属性/系統:</strong> {speciesName(father.speciesId)} /{' '}
                          {attrName(father.attrId)} / <strong>{lineageName(father.lineageId)}</strong>
                        </div>
                        <div>
                          <strong>潜在計/安定/体質:</strong> {sumStats(father.potentialStats)} / 安定
                          {father.stability} / {CONSTITUTION_LABELS[father.constitution]}
                        </div>
                        <div style={{ marginBlockStart: '0.25rem' }}>
                          <FactorBadges mask32={father.factorMask32} />
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Mother Card */}
                <div class="dbg-card">
                  <h2>母（Dam / ♀）選択</h2>
                  <div class="field-group">
                    <label for="select-mother">ストックから母個体を選択</label>
                    <select
                      id="select-mother"
                      name="mother_id"
                      class="field-control"
                      value={motherId}
                      onChange={(e) => setMotherId((e.currentTarget as HTMLSelectElement).value)}
                    >
                      {stock.map((m) => (
                        <option key={m.monsterId} value={m.monsterId}>
                          [{m.sex === 0 ? '♂' : '♀'} G{m.generation}] {m.name}（
                          {speciesName(m.speciesId)} / {lineageName(m.lineageId)} / 潜計
                          {sumStats(m.potentialStats)}）
                        </option>
                      ))}
                    </select>
                  </div>
                  {mother && (
                    <>
                      <MonsterCanvasView
                        snapshot={mother.appearance}
                        bodies={masters.bodies}
                        commonParts={masters.commonParts}
                        compact
                      />
                      <div style={{ marginBlockStart: '0.5rem', fontSize: '0.82rem' }}>
                        <div>
                          <strong>種族/属性/系統:</strong> {speciesName(mother.speciesId)} /{' '}
                          {attrName(mother.attrId)} / <strong>{lineageName(mother.lineageId)}</strong>
                        </div>
                        <div>
                          <strong>潜在計/安定/体質:</strong> {sumStats(mother.potentialStats)} / 安定
                          {mother.stability} / {CONSTITUTION_LABELS[mother.constitution]}
                        </div>
                        <div style={{ marginBlockStart: '0.25rem' }}>
                          <FactorBadges mask32={mother.factorMask32} />
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Breeding Diagnosis & Controls */}
                <div class="dbg-card-white">
                  <h2>配合事前診断 ＆ 実行オプション</h2>
                  {pairPreview && (
                    <div style={{ fontSize: '0.85rem', marginBlockEnd: '0.75rem' }}>
                      {!pairPreview.canBreed && (
                        <div
                          style={{
                            background: 'var(--danger-bg)',
                            color: 'var(--danger)',
                            padding: '0.45rem 0.65rem',
                            borderRadius: '6px',
                            marginBlockEnd: '0.5rem',
                            fontWeight: 700
                          }}
                        >
                          制限警告: {pairPreview.restrictionErrors.join(' / ')}
                        </div>
                      )}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginBlockEnd: '0.45rem' }}>
                        <span
                          class={`badge ${
                            pairPreview.nicks.category === 'double' ||
                            pairPreview.nicks.category === 'single'
                              ? 'badge-ok'
                              : pairPreview.nicks.category === 'reverse'
                                ? 'badge-danger'
                                : ''
                          }`}
                        >
                          血統相性: {pairPreview.nicks.label}（{pairPreview.nicks.fatherLineageName}×
                          {pairPreview.nicks.motherLineageName}）
                        </span>
                        <span
                          class={`badge ${pairPreview.inbreeding.isOutbreed ? 'badge-ok' : 'badge-warn'}`}
                        >
                          血縁: {pairPreview.inbreeding.rankLabel}（近交係数{' '}
                          {(pairPreview.inbreeding.totalCoi * 100).toFixed(2)}% / 幅×
                          {pairPreview.inbreeding.widthMultiplier}）
                        </span>
                        <span class="badge">子の確定系統: {pairPreview.expectedChildLineageName}</span>
                      </div>

                      {!pairPreview.inbreeding.isOutbreed && (
                        <div style={{ marginBlockEnd: '0.35rem', color: 'var(--warn)' }}>
                          <strong>共通祖先クロス:</strong>{' '}
                          {pairPreview.inbreeding.crosses
                            .map((c) => `${c.ancestorName}[${c.crossLabel}]`)
                            .join(', ')}
                        </div>
                      )}

                      <div style={{ marginBlockEnd: '0.35rem' }}>
                        <strong>予想体質分布:</strong>{' '}
                        {pairPreview.constitutionProbsPct
                          .map((p, i) => `${CONSTITUTION_LABELS[i as 0 | 1 | 2 | 3 | 4]} ${p.toFixed(0)}%`)
                          .join(' / ')}
                      </div>

                      <div style={{ marginBlockEnd: '0.35rem' }}>
                        <strong>希少種6レシピ判定:</strong>{' '}
                        {pairPreview.rareRecipes.some((r) => r.satisfied) ? (
                          pairPreview.rareRecipes
                            .filter((r) => r.satisfied)
                            .map((r) => (
                              <span key={r.speciesId} class="badge badge-ok" style={{ marginInlineEnd: '4px' }}>
                                ★{r.speciesName} 成立（{Math.round(r.birthRate * 100)}%）
                              </span>
                            ))
                        ) : (
                          <span style={{ color: 'var(--ink-muted)' }}>現在成立している特殊レシピなし</span>
                        )}
                      </div>
                    </div>
                  )}

                  <fieldset class="dbg-fieldset">
                    <legend>配合シード・デバッグ切替</legend>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                      <div class="field-group">
                        <label for="child-name-input">産駒ベース名</label>
                        <input
                          id="child-name-input"
                          name="child_name"
                          type="text"
                          class="field-control"
                          value={childNameInput}
                          onInput={(e) =>
                            setChildNameInput((e.currentTarget as HTMLInputElement).value)
                          }
                        />
                      </div>
                      <div class="field-group">
                        <label for="breed-seed-input">乱数シード（数値）</label>
                        <input
                          id="breed-seed-input"
                          name="breed_seed"
                          type="text"
                          inputMode="numeric"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellcheck={false}
                          class="field-control"
                          value={breedSeedInput}
                          onInput={(e) =>
                            setBreedSeedInput((e.currentTarget as HTMLInputElement).value)
                          }
                        />
                      </div>
                    </div>

                    <div class="field-group">
                      <label for="mutation-mode-select">突然変異（§5.7）</label>
                      <select
                        id="mutation-mode-select"
                        name="mutation_mode"
                        class="field-control"
                        value={breedOptions.mutationMode}
                        onChange={(e) =>
                          setBreedOptions({
                            ...breedOptions,
                            mutationMode: (e.currentTarget as HTMLSelectElement)
                              .value as BreedingOptions['mutationMode']
                          })
                        }
                      >
                        <option value="standard">標準（1%で発生）</option>
                        <option value="force">【デバッグ】強制100%発生テスト</option>
                        <option value="off">OFF（0%：純粋遺伝比較用）</option>
                      </select>
                    </div>

                    <div class="check-row">
                      <input
                        id="chk-auto-seed"
                        name="auto_increment_seed"
                        type="checkbox"
                        checked={autoIncrementSeed}
                        onChange={(e) =>
                          setAutoIncrementSeed((e.currentTarget as HTMLInputElement).checked)
                        }
                      />
                      <label for="chk-auto-seed">配合ごとにシードを+1進める（OFFで同一シード100%再現確認）</label>
                    </div>

                    <div class="check-row">
                      <input
                        id="chk-force-rare"
                        name="force_rare"
                        type="checkbox"
                        checked={Boolean(breedOptions.forceRareRecipe)}
                        onChange={(e) =>
                          setBreedOptions({
                            ...breedOptions,
                            forceRareRecipe: (e.currentTarget as HTMLInputElement).checked
                          })
                        }
                      />
                      <label for="chk-force-rare">【デバッグ】希少種レシピ成立時は100%希少種を誕生させる</label>
                    </div>

                    <div class="check-row">
                      <input
                        id="chk-breed-jitter"
                        name="breed_app_jitter"
                        type="checkbox"
                        checked={Boolean(breedOptions.enableAppearanceJitter)}
                        onChange={(e) =>
                          setBreedOptions({
                            ...breedOptions,
                            enableAppearanceJitter: (e.currentTarget as HTMLInputElement).checked
                          })
                        }
                      />
                      <label for="chk-breed-jitter">外見相対値遺伝後に微小個体差（横±0.4・縦±1.2・拡大±5%・目角±5°）を加える</label>
                    </div>

                    <div class="check-row">
                      <input
                        id="chk-ignore-restrict"
                        name="ignore_restrictions"
                        type="checkbox"
                        checked={Boolean(breedOptions.ignoreRestrictions)}
                        onChange={(e) =>
                          setBreedOptions({
                            ...breedOptions,
                            ignoreRestrictions: (e.currentTarget as HTMLInputElement).checked
                          })
                        }
                      />
                      <label for="chk-ignore-restrict">【デバッグ】性別・直系（1×2, 1×3）禁止を無視して強制配合</label>
                    </div>
                  </fieldset>

                  <div class="btn-row">
                    <button type="submit" class="btn btn-primary">
                      配合して1体誕生（ストック追加）
                    </button>
                    <button type="button" class="btn" onClick={handleBreedBatch10}>
                      同条件で10連兄弟シミュレート
                    </button>
                  </div>
                </div>
              </div>
            </form>

            {/* Latest Bred Child Detailed Inspector */}
            {lastBreedResult && (
              <div class="dbg-card-white" style={{ marginBlockEnd: '1rem' }}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.5rem',
                    marginBlockEnd: '0.75rem'
                  }}
                >
                  <h3 style={{ margin: 0 }}>
                    産駒詳細：{lastBreedResult.child.name}（
                    {lastBreedResult.child.sex === 0 ? '♂ オス' : '♀ メス'} / 第
                    {lastBreedResult.child.generation}世代）
                  </h3>
                  <div class="btn-row">
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => {
                        if (!stock.some((s) => s.monsterId === lastBreedResult.child.monsterId)) {
                          setStock((prev) => [lastBreedResult.child, ...prev]);
                        }
                        if (lastBreedResult.child.sex === 0) {
                          setFatherId(lastBreedResult.child.monsterId);
                        } else {
                          setMotherId(lastBreedResult.child.monsterId);
                        }
                        setStatusMessage(
                          `「${lastBreedResult.child.name}」を次世代の${
                            lastBreedResult.child.sex === 0 ? '父（♂）' : '母（♀）'
                          }にセットしました！そのまま次世代配合が可能です。`
                        );
                      }}
                    >
                      この子を次の{lastBreedResult.child.sex === 0 ? '父（♂）' : '母（♀）'}にセットして世代を進める
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm"
                      onClick={() => {
                        if (!stock.some((s) => s.monsterId === lastBreedResult.child.monsterId)) {
                          setStock((prev) => [lastBreedResult.child, ...prev]);
                        }
                        setSelectedPedigreeId(lastBreedResult.child.monsterId);
                        setActiveTab('stock');
                      }}
                    >
                      5代血統表を確認
                    </button>
                  </div>
                </div>

                <div class="dbg-two-col">
                  <div>
                    <MonsterCanvasView
                      snapshot={lastBreedResult.child.appearance}
                      bodies={masters.bodies}
                      commonParts={masters.commonParts}
                    />
                    <dl class="kv-grid">
                      <div class="kv-item">
                        <dt>種族（遺伝元）</dt>
                        <dd>
                          {speciesName(lastBreedResult.child.speciesId)}（{lastBreedResult.speciesSourceLabel}）
                        </dd>
                      </div>
                      <div class="kv-item">
                        <dt>属性（遺伝元）</dt>
                        <dd>
                          {attrName(lastBreedResult.child.attrId)}（{lastBreedResult.attrSourceLabel}）
                        </dd>
                      </div>
                      <div class="kv-item">
                        <dt>確定系統 / 成長タイプ</dt>
                        <dd>
                          {lineageName(lastBreedResult.child.lineageId)} /{' '}
                          {GROWTH_TYPE_LABELS[lastBreedResult.child.growthType]}
                        </dd>
                      </div>
                      <div class="kv-item">
                        <dt>【隠し】安定度 / 体質 / 寿命</dt>
                        <dd>
                          安定{lastBreedResult.child.stability} /{' '}
                          {CONSTITUTION_LABELS[lastBreedResult.child.constitution]} /{' '}
                          {(lastBreedResult.child.lifespanDays / 350).toFixed(1)}年
                        </dd>
                      </div>
                      <div class="kv-item">
                        <dt>突然変異</dt>
                        <dd>{lastBreedResult.mutation.description}</dd>
                      </div>
                      <div class="kv-item">
                        <dt>獲得因子</dt>
                        <dd>
                          <FactorBadges mask32={lastBreedResult.child.factorMask32} />
                        </dd>
                      </div>
                    </dl>
                    <AppearanceDeviationTable
                      snapshot={lastBreedResult.child.appearance}
                      traces={lastBreedResult.appearanceTraces}
                      captionId="breed-deviation-caption"
                    />
                  </div>
                  <div>
                    <StatComparisonChart
                      title="産駒の潜在8能力（種族標準100%との差）"
                      potentialStats={lastBreedResult.child.potentialStats}
                      speciesDef={
                        masters.species.find((s) => s.id === lastBreedResult.child.speciesId)!
                      }
                      statTraces={lastBreedResult.statTraces}
                    />
                    <div
                      tabIndex={0}
                      role="region"
                      aria-labelledby="breed-trace-caption"
                      class="table-wrapper"
                    >
                    <table
                      class="resp-table"
                      style={
                        {
                          '--label-2': '"抽選遺伝元"',
                          '--label-3': '"元指数(A/B)"',
                          '--label-4': '"継承率h"',
                          '--label-5': '"変動幅(負〜正)"',
                          '--label-6': '"抽選r"',
                          '--label-7': '"子潜在P(基準比)"'
                        } as Record<string, string>
                      }
                    >
                      <caption id="breed-trace-caption">
                        6.3.17 B 潜在8能力遺伝トレース（合計: {sumStats(lastBreedResult.child.potentialStats)} / 基準4800）
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">能力</th>
                          <th scope="col">抽選遺伝元</th>
                          <th scope="col">元指数(A/B)</th>
                          <th scope="col">継承率h</th>
                          <th scope="col">変動幅(負〜正)</th>
                          <th scope="col">抽選r</th>
                          <th scope="col">子潜在P(基準比)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lastBreedResult.statTraces.map((tr) => (
                          <tr key={tr.statIndex}>
                            <th scope="row">
                              {STAT_NAMES[tr.statIndex]}
                              {tr.synergyCount > 0 ? ` ★相乗${tr.synergyCount}` : ''}
                            </th>
                            <td>
                              {tr.sourcePathLabel}（{tr.sourceAncestorName} / 安定{tr.sourceStability}）
                            </td>
                            <td>{tr.sourceRatioPct.toFixed(1)}%</td>
                            <td>{Math.round(tr.inheritRateH * 100)}%</td>
                            <td>
                              -{(tr.negWidth * 100).toFixed(1)}%〜+{(tr.posWidth * 100).toFixed(1)}%
                            </td>
                            <td>
                              {tr.drawnR >= 0 ? '+' : ''}
                              {(tr.drawnR * 100).toFixed(2)}%
                            </td>
                            <td>
                              <strong>{tr.finalPotential.toFixed(1)}</strong>（
                              {((tr.finalPotential / tr.childBaseB) * 100).toFixed(1)}%）
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 10-Sibling Batch Comparison */}
            {batchBreedResults.length > 0 && (
              <div class="dbg-card">
                <h3>同条件10連兄弟シミュレーション比較（クリックで詳細切替・ストック追加）</h3>
                <div class="batch-grid">
                  {batchBreedResults.map((item) => {
                    const c = item.child;
                    const inStock = stock.some((s) => s.monsterId === c.monsterId);
                    return (
                      <div key={c.monsterId} class="dbg-card-white" style={{ fontSize: '0.8rem' }}>
                        <MonsterCanvasView
                          snapshot={c.appearance}
                          bodies={masters.bodies}
                          commonParts={masters.commonParts}
                          compact
                        />
                        <div style={{ marginBlockStart: '0.4rem', fontWeight: 700 }}>
                          {c.name} ({c.sex === 0 ? '♂' : '♀'})
                        </div>
                        <div>
                          {speciesName(c.speciesId)} / {attrName(c.attrId)}
                        </div>
                        <div>
                          潜在計: <strong>{sumStats(c.potentialStats)}</strong> /{' '}
                          {CONSTITUTION_LABELS[c.constitution]}
                        </div>
                        <div style={{ marginBlock: '0.3rem' }}>
                          <FactorBadges mask32={c.factorMask32} />
                        </div>
                        <div class="btn-row">
                          <button
                            type="button"
                            class="btn btn-sm"
                            onClick={() => setLastBreedResult(item)}
                          >
                            トレース確認
                          </button>
                          {!inStock && (
                            <button
                              type="button"
                              class="btn btn-sm btn-primary"
                              onClick={() => {
                                setStock((prev) => [c, ...prev]);
                                setStatusMessage(`「${c.name}」をストックに追加しました。`);
                              }}
                            >
                              ストック追加
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ==================== TAB 3: ストック ＆ 5代血統表 ==================== */}
        <div
          role="tabpanel"
          aria-labelledby="tab-stock"
          hidden={activeTab !== 'stock'}
        >
          <div class="tabpanel-inner">
            <div class="dbg-card-white" style={{ marginBlockEnd: '1rem' }}>
              <h2>個体ストック一覧（引退因子獲得テスト・父母セット・血統表切替）</h2>
              <div tabIndex={0} role="region" aria-labelledby="stock-table-caption" class="table-wrapper">
                <table
                  class="resp-table"
                  style={
                    {
                      '--label-2': '"世代/性別"',
                      '--label-3': '"種族/属性/系統"',
                      '--label-4': '"潜在計/成長/体質"',
                      '--label-5': '"獲得因子"',
                      '--label-6': '"操作"'
                    } as Record<string, string>
                  }
                >
                  <caption id="stock-table-caption">
                    保持中の検証個体（計 {stock.length} 体 — メモリ上デバッグ保持）
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">個体名</th>
                      <th scope="col">世代/性別</th>
                      <th scope="col">種族/属性/系統</th>
                      <th scope="col">潜在計/成長/体質</th>
                      <th scope="col">獲得因子</th>
                      <th scope="col">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stock.map((m) => (
                      <tr key={m.monsterId}>
                        <th scope="row">{m.name}</th>
                        <td>
                          第{m.generation}世代 / {m.sex === 0 ? '♂ オス' : '♀ メス'}
                        </td>
                        <td>
                          {speciesName(m.speciesId)} / {attrName(m.attrId)} / {lineageName(m.lineageId)}
                        </td>
                        <td>
                          潜{sumStats(m.potentialStats)} / {GROWTH_TYPE_LABELS[m.growthType]} /{' '}
                          {CONSTITUTION_LABELS[m.constitution]}
                        </td>
                        <td>
                          <FactorBadges mask32={m.factorMask32} />
                        </td>
                        <td>
                          <div class="btn-row">
                            <button
                              type="button"
                              class="btn btn-sm"
                              onClick={() => setSelectedPedigreeId(m.monsterId)}
                            >
                              5代血統表
                            </button>
                            <button
                              type="button"
                              class="btn btn-sm"
                              onClick={() => {
                                if (m.sex === 0) setFatherId(m.monsterId);
                                else setMotherId(m.monsterId);
                                setActiveTab('breed');
                              }}
                            >
                              {m.sex === 0 ? '父にセット' : '母にセット'}
                            </button>
                            <button
                              type="button"
                              class="btn btn-sm"
                              onClick={() => {
                                const spDef = masters.species.find((s) => s.id === m.speciesId)!;
                                const retired = simulateRetirementFactorGain({
                                  monster: m,
                                  speciesDef: spDef,
                                  rng: new Mulberry32Rng((Date.now() ^ seqRef.current++) >>> 0)
                                });
                                setStock((prev) =>
                                  prev.map((x) => (x.monsterId === m.monsterId ? retired : x))
                                );
                                setStatusMessage(`「${m.name}」に擬似引退時の達成能力因子ロールを実行しました。`);
                              }}
                            >
                              擬似引退(因子抽選)
                            </button>
                            <button
                              type="button"
                              class="btn btn-sm"
                              onClick={() => {
                                const mode = syntheticPedigreeMode === 'off' ? 'none' : syntheticPedigreeMode;
                                const syn = generateSyntheticPedigree({
                                  founder: m,
                                  speciesList: masters.species,
                                  seed: (Date.now() ^ seqRef.current++) >>> 0,
                                  inbreeding: mode
                                });
                                setSyntheticAncestors((prev) => ({
                                  ...prev,
                                  [m.monsterId]: syn.ancestors
                                }));
                                setStock((prev) =>
                                  prev.map((x) => (x.monsterId === m.monsterId ? syn.founder : x))
                                );
                                setSelectedPedigreeId(m.monsterId);
                                setStatusMessage(
                                  `「${m.name}」に5代前までの擬似血統（${syn.ancestors.length}祖先）を生成・付与しました。`
                                );
                              }}
                            >
                              5代血統を再生成
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {selectedPedigreeMonster && (
              <div class="dbg-card-white">
                <Pedigree5GenTable
                  target={selectedPedigreeMonster}
                  slots62={selectedPedigreeSlots}
                  inbreeding={selectedPedigreeInbreeding}
                  speciesList={masters.species}
                  attributesList={masters.attributes}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
