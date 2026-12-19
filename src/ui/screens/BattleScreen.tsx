import { loadStadium, stadiumKeys } from '../stadium.ts';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { WeekAdvanceOutcome as DayAdvanceOutcome } from '../../app/gameSession.ts';
import { BATTLE_TIME_LIMIT, BattleEngine, COMMAND_LABEL, simulateBattle, type BattleCommand, type BattleEvent } from '../../core/game/battleEngine.ts';
import { SKILL_KIND_LABEL, STATUS_LABEL, skillById, type SkillFx } from '../../core/game/skills.ts';
import type { ScriptedAttack, StageSfx, StageSkillFx } from '../../proto2d/battleStage.ts';
import { ELEMENT_SE, playSe, preloadSe, setLoopSe } from '../sound.ts';
import { fighterRecords } from '../../core/game/records.ts';
import { districtName } from '../../core/game/tournamentDay.ts';
import type { AppearanceElementId } from '../../core/types/appearance.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { applyMatchResult, isBracketDone, nextPendingMatch, type Bracket, type MatchRec } from '../../core/game/tournament.ts';
import { BattleStage, STAGE_H, STAGE_W } from '../../proto2d/battleStage.ts';
import { MonsterSprite, NEUTRAL_FACE } from '../../proto2d/monsterSprite.ts';
import { GameFrame, GoodsTag, cpuAppearance, fmtMil } from '../components/GameUi.tsx';
import { TournamentBracket } from '../components/TournamentBracket.tsx';
import { rivalMarks } from '../components/RivalUi.tsx';
import { rivalForStep } from '../../core/game/rival.ts';
import { MonsterSkills } from '../components/MonsterSkills.tsx';
import { ATTR_COLOR, RadarChart } from '../components/RadarChart.tsx';
import type { AppMasters } from '../masterLoader.ts';
import { SpecialVideo } from '../components/SpecialVideo.tsx';
import { captionFor, finalVideoKey, openingVideoKey, prefetchSpecialVideo, stageTier, victoryVideoKey, type SpecialVideoKey } from '../specialVideo.ts';

/**
 * S08 バトル（セルルック2D、src/proto2d の演出を使う）と S08B 組み合わせ・結果。
 * 勝敗・ダメージはバトルエンジン（core/game/battleEngine.ts）が決め、画面はその結果どおりに動きを見せる。
 * プレイヤーの試合だけを観戦・指示する。ほかの試合は一瞬で決着する。
 */
const COMMANDS: BattleCommand[] = ['attack', 'defend', 'keepAway', 'approach', 'ultimate'];
const ELEMENTS: AppearanceElementId[] = ['fire', 'water', 'grass', 'lightning', 'earth', 'light', 'dark'];
const ATTR_NAME = ['炎', '水', '草', '雷', '地', '光', '闇'];
/** 技の見た目を画面の演出へ（咆哮・カウンターは手持ちの動きで見せる） */
const stageFx = (fx: SkillFx): StageSkillFx => (fx === 'roar' ? 'slam' : fx === 'counter' ? 'punch' : fx);
/** 試合全体の再生テンポ（×1 表示のときの実速度）。スピード感を出すため 1.4 倍【仮決め v2.3】 */
const BASE_TEMPO = 1.4;

/** ダメージの大きさ（相手の最大HPに対する割合）で演出の段階を決める。会心なら1段上げる【仮決め v2.3：3.5%／7%／13%】 */
function damageTier(damage: number, maxHp: number, crit: boolean): 0 | 1 | 2 | 3 {
  const r = damage / Math.max(1, maxHp);
  const t = r < 0.035 ? 0 : r < 0.07 ? 1 : r < 0.13 ? 2 : 3;
  return Math.min(3, t + (crit ? 1 : 0)) as 0 | 1 | 2 | 3;
}

/** 遠くから撃つ技（属性の音を大きめに鳴らす） */
const RANGED_FX: readonly StageSkillFx[] = ['ball', 'psywave', 'shot', 'ultShot'];

/**
 * バトルの演出のきっかけに効果音を当てる（2026-12-17）。crowd は観客の多さ（0〜1、0 なら歓声なし）。
 * 当たり：軽い＝punch1、重い（大ダメージ以上・カウンター）＝punch2、属性技は属性の音を重ねる。外れ＝空振り
 */
function stageSfx(cue: StageSfx, crowd: number): void {
  switch (cue.kind) {
    case 'hit': {
      const heavy = cue.counter || (cue.tier >= 2 && !cue.guarded);
      playSe(heavy ? 'punchHeavy' : 'punchLight', { vol: cue.guarded ? 0.6 : cue.last ? 1 : 0.75 });
      const el = cue.element ? ELEMENT_SE[cue.element] : undefined;
      if (el && cue.last) playSe(el, { vol: RANGED_FX.includes(cue.fx) || cue.fx === 'ultRush' ? 1 : 0.6 });
      // 会心の一撃は強い一撃の音を重ねる（2026-12-18「会心の一撃2」）
      if (cue.crit && cue.last) playSe('crit');
      if (crowd > 0 && cue.last && (cue.counter || cue.tier === 3)) playSe(cue.tier === 3 ? 'cheerBig' : 'cheer', { vol: 0.5 + 0.5 * crowd });
      break;
    }
    case 'miss':
      playSe('whiff');
      break;
    case 'counterSlow':
      playSe('slowmo', { rate: cue.double ? 0.85 : 1 });
      break;
    case 'roar':
      playSe('roar');
      break;
    case 'ult':
      if (crowd > 0) playSe('cheer', { vol: 0.4 + 0.4 * crowd });
      break;
  }
}

/** モンスターの絵を画像（data URL）にする（スプラッシュ画面用） */
export function spritePortrait(sp: MonsterSprite): string {
  sp.render(NEUTRAL_FACE);
  return sp.canvas.toDataURL();
}

type Phase = 'bracket' | 'fight' | 'saving' | 'result';

function BracketView(props: { bracket: Bracket; current: MatchRec | null; marks?: Record<string, 'delegate' | 'rival'> }) {
  const b = props.bracket;
  const tag = (i: number | null) => {
    const mk = i === null ? undefined : props.marks?.[b.entrants[i]!.id];
    return mk ? <span class={`g-rival-tag is-${mk}`}>{mk === 'delegate' ? '代表' : 'ライバル'}</span> : null;
  };
  const name = (i: number | null) => (i === null ? '—' : b.entrants[i]!.name);
  const isMe = (i: number | null) => i !== null && b.entrants[i]!.isPlayer;
  if (b.format === 'league' || b.format === 'single') {
    return (
      <div class="g-card-grid">
        {b.matches.map((m, i) => (
          <div key={i} class="g-match">
            <div class={`${m.winner === m.a && m.resolved ? 'is-win' : ''} ${isMe(m.a) ? 'is-me' : ''}`}>
              <span>
                {name(m.a)}
                <GoodsTag goodsId={m.a === null ? null : b.entrants[m.a]!.fighter.goods?.id} size={18} />
                {tag(m.a)}
              </span>
              {m.result && <b>{Math.round(m.result.hpRatio[0] * 100)}</b>}
            </div>
            <div class={`${m.winner === m.b && m.resolved ? 'is-win' : ''} ${isMe(m.b) ? 'is-me' : ''}`}>
              <span>
                {name(m.b)}
                <GoodsTag goodsId={m.b === null ? null : b.entrants[m.b]!.fighter.goods?.id} size={18} />
                {tag(m.b)}
              </span>
              {m.result && <b>{Math.round(m.result.hpRatio[1] * 100)}</b>}
            </div>
          </div>
        ))}
      </div>
    );
  }
  return <TournamentBracket bracket={b} current={props.current} {...(props.marks ? { marks: props.marks } : {})} />;
}

export function BattleScreen(props: {
  snapshot: Snap;
  masters: AppMasters;
  bracket: Bracket;
  onFinish: (bracket: Bracket) => Promise<DayAdvanceOutcome>;
  /** 大会のあとに起きたできごとを渡してホームへ */
  onExit: (eventsAfter: string[]) => void;
}) {
  const { snapshot: s, masters } = props;
  const bracketRef = useRef<Bracket>(props.bracket);
  const [, force] = useState(0);
  const rerender = () => force((x) => x + 1);
  const [phase, setPhase] = useState<Phase>('bracket');
  const [outcome, setOutcome] = useState<DayAdvanceOutcome | null>(null);
  /** 全国・世界大会に出場したときの開会式の動画（docs/design/24）。見終える（飛ばす）と null */
  const [openingVideo, setOpeningVideo] = useState<SpecialVideoKey | null>(() => openingVideoKey(props.bracket));
  /** 大会開始の「始まるぞ！」演出（開会式の動画があれば、そのあと） */
  const [opening, setOpening] = useState(true);
  useEffect(() => {
    if (openingVideo) return;
    // 「始まるぞ！」に歓声（2026-12-17 効果音）
    playSe('cheerBig', { vol: 0.8 });
    const id = window.setTimeout(() => setOpening(false), 3600);
    return () => clearTimeout(id);
  }, [openingVideo]);
  /** 大会後の「優勝！」「敗退…」スプラッシュ */
  const [ending, setEnding] = useState(false);
  /** 優勝したときに「優勝！」の前に流す動画。見終える（飛ばす）と null */
  const [victoryVideo, setVictoryVideo] = useState<SpecialVideoKey | null>(null);
  // 「優勝！」「敗退…」の画面に効果音（優勝は大きな歓声と拍手、敗退は拍手を小さく）
  useEffect(() => {
    if (!ending || victoryVideo) return;
    const t = outcome?.tournament;
    if (!t) return;
    const won = bracketRef.current.format === 'league' ? t.placement.place === 1 : t.placement.band === 1;
    playSe(won ? 'applauseBig' : 'applause', { vol: won ? 1 : 0.5 });
  }, [ending, victoryVideo]);
  /** 自牧場モンスターの絵（スプラッシュ用） */
  const [myPortrait, setMyPortrait] = useState<string | null>(null);
  useEffect(() => {
    const ent = props.bracket.entrants.find((e) => e.isPlayer);
    if (!ent) return;
    const mon = s.monsters.find((x) => x.monsterId === ent.id);
    let cancelled = false;
    MonsterSprite.load({ snapshot: mon?.appearance ?? cpuAppearance(masters, ent.speciesId, ent.attrId), bodies: masters.bodies, commonParts: masters.commonParts })
      .then((sp) => !cancelled && setMyPortrait(spritePortrait(sp)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const b = bracketRef.current;

  /** プレイヤーの試合が来るまで、ほかの試合を決着させる */
  const advanceOthers = (): MatchRec | null => {
    for (;;) {
      const m = nextPendingMatch(b);
      if (!m) return null;
      const ea = b.entrants[m.a!]!;
      const eb = b.entrants[m.b!]!;
      if (ea.isPlayer || eb.isPlayer) return m;
      applyMatchResult(b, m, simulateBattle(ea.fighter, eb.fighter, m.seed, masters.attributes));
    }
  };
  const [current, setCurrent] = useState<MatchRec | null>(() => advanceOthers());

  const finish = async () => {
    setPhase('saving');
    const out = await props.onFinish(b);
    setOutcome(out);
    setPhase('result');
    if (out.tournament) {
      const won = b.format === 'league' ? out.tournament.placement.place === 1 : out.tournament.placement.band === 1;
      setVictoryVideo(victoryVideoKey(b, won));
      setEnding(true);
    }
  };

  const onMatchDone = () => {
    const next = advanceOthers();
    setCurrent(next);
    setPhase('bracket');
    rerender();
  };

  // 自分の決勝が次なら、決勝前と優勝の動画を先に読み込んでおく（スマホで待たせないため）
  useEffect(() => {
    if (!current) return;
    const fk = finalVideoKey(b, current);
    if (!fk) return;
    prefetchSpecialVideo(fk);
    prefetchSpecialVideo(`victory_${stageTier(b.kind)}`);
  }, [current]);

  if (phase === 'fight' && current) {
    return <FightView snapshot={s} masters={masters} bracket={b} match={current} onDone={onMatchDone} />;
  }

  const exit = () => props.onExit([]);
  const me = b.entrants.find((e) => e.isPlayer);
  const done = isBracketDone(b) || current === null;
  const t = outcome?.tournament;
  const champion = !!t && (b.format === 'league' ? t.placement.place === 1 : t.placement.band === 1);

  return (
    <GameFrame title={b.title} subtitle={`${b.entrants.length}体参加`} snapshot={s} onBack={() => (phase === 'result' ? exit() : undefined)} backLabel={phase === 'result' ? 'ホーム' : '大会中'}>
      <div class="g-body">
        <div class={`g-panel ${b.format === 'tournament' ? '' : 'is-scroll'}`} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          <BracketView bracket={b} current={current} marks={rivalMarks(s.progress)} />
        </div>
        <div class="g-col" style={{ width: '330px' }}>
          {/* 結果の一覧が長くても「ホームへ」が画面の外に出ないよう、一覧だけをスクロールさせる（2026-12-18） */}
          <div class="g-panel" style={{ display: 'flex', flexDirection: 'column', gap: '10px', minHeight: 0, maxHeight: '100%' }}>
            {phase === 'result' && t ? (
              <>
                <h3>結果</h3>
                <div style={{ fontSize: '28px', color: '#ffe066', textAlign: 'center' }}>{t.label}</div>
                <div>
                  {t.placement.wins}勝{t.placement.matches - t.placement.wins}敗
                </div>
                <div>賞金：{t.reward.prize > 0 ? fmtMil(t.reward.prize) : 'なし'}</div>
                <div>ポイント：{(t.reward.points10 / 10).toFixed(1)}</div>
                <ul class="g-list" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', margin: 0 }}>
                  {(outcome?.events ?? []).map((e, i) => (
                    <li key={i} class="g-muted">
                      {e}
                    </li>
                  ))}
                </ul>
                <button type="button" class="g-btn is-primary is-big" style={{ flex: 'none' }} onClick={exit}>
                  ホームへ
                </button>
              </>
            ) : phase === 'result' ? (
              <>
                <div>{outcome?.reason ?? '大会の結果を保存しました'}</div>
                <button type="button" class="g-btn is-primary" onClick={exit}>
                  ホームへ
                </button>
              </>
            ) : phase === 'saving' ? (
              <div>結果を記録しています…</div>
            ) : done ? (
              <>
                <h3>全試合が終わりました</h3>
                <button type="button" class="g-btn is-primary is-big" onClick={() => void finish()}>
                  結果を見る
                </button>
              </>
            ) : (
              <>
                <h3>次の試合</h3>
                <div style={{ fontSize: '20px' }}>
                  {b.entrants[current!.a!]!.name} vs {b.entrants[current!.b!]!.name}
                </div>
                <div class="g-muted">{me?.name} の試合です。監督として指示を出しましょう。</div>
                <button type="button" class="g-btn is-primary is-big" onClick={() => setPhase('fight')}>
                  試合開始！
                </button>
              </>
            )}
          </div>
          {phase !== 'result' && <div class="g-muted">スコアは試合終了時の残りHP（％）です。赤い線が勝ち上がり。</div>}
        </div>
      </div>
      {openingVideo && <SpecialVideo videoKey={openingVideo} caption={captionFor(openingVideo, { title: b.title })} onDone={() => setOpeningVideo(null)} />}
      {opening && !openingVideo && (
        <div class="g-opening" onClick={() => setOpening(false)}>
          <div class="g-splash-rays" />
          <div class="g-opening-band">
            <div class="g-opening-title">{b.title}</div>
            <div class="g-opening-main">始まるぞ！</div>
            <div class="g-opening-sub">{b.entrants.length}体がエントリー　頂点を目指せ！</div>
          </div>
          {me && (
            <div class="g-opening-me">
              {myPortrait && <img src={myPortrait} alt="" />}
              <div>
                <small>自牧場から出場</small>
                <b>
                  {me.name}
                  <GoodsTag goodsId={me.fighter.goods?.id} size={26} />
                </b>
              </div>
            </div>
          )}
        </div>
      )}
      {victoryVideo && <SpecialVideo videoKey={victoryVideo} caption={captionFor(victoryVideo, { title: b.title, name: me?.name })} onDone={() => setVictoryVideo(null)} />}
      {ending && t && !victoryVideo && (
        <div class={`g-ending ${champion ? 'is-win' : 'is-lose'}`} onClick={() => setEnding(false)}>
          {champion && <div class="g-splash-rays" />}
          {champion && (
            <div class="g-confetti">
              {Array.from({ length: 40 }, (_, i) => (
                <i key={i} style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 10) * 0.18}s`, background: ['#ffd426', '#ff5a3c', '#3fb4ff', '#7ed957', '#ffffff'][i % 5] }} />
              ))}
            </div>
          )}
          <div class="g-ending-title">{b.title}</div>
          {champion ? (
            <svg class="g-ending-trophy" viewBox="-60 -70 120 110" width="200" height="184">
              <ellipse cx="0" cy="-30" rx="34" ry="34" fill="#ffd426" stroke="#0f1b33" stroke-width="5" />
              <path d="M-34,-44 q-24,4 -16,26 q6,12 20,8" fill="none" stroke="#0f1b33" stroke-width="6" />
              <path d="M34,-44 q24,4 16,26 q-6,12 -20,8" fill="none" stroke="#0f1b33" stroke-width="6" />
              <rect x="-8" y="2" width="16" height="16" fill="#e0a800" stroke="#0f1b33" stroke-width="4" />
              <rect x="-28" y="18" width="56" height="16" rx="3" fill="#8a5a1f" stroke="#0f1b33" stroke-width="4" />
              <path d="M-14,-44 l8,-4 l6,10 l6,-10 l8,4" fill="none" stroke="#fff27a" stroke-width="5" />
            </svg>
          ) : (
            myPortrait && <img class="g-ending-mon" src={myPortrait} alt="" />
          )}
          <div class="g-ending-main">{champion ? '優勝！' : '敗退…'}</div>
          <div class="g-ending-sub">
            {champion ? `${me?.name ?? ''} が頂点に立った！` : `${me?.name ?? ''} は ${t.label}。次こそ優勝を目指そう！`}
          </div>
          {champion && myPortrait && <img class="g-ending-champ" src={myPortrait} alt="" />}
          <div class="g-ending-hint">クリックで結果へ</div>
        </div>
      )}
    </GameFrame>
  );
}

export function FightView(props: { snapshot: Snap; masters: AppMasters; bracket: Bracket; match: MatchRec; onDone: () => void; /** VS 画面の帯（決着戦の「1本目 ●○」など）。無ければ因縁の対決のときだけ出す */ banner?: string }) {
  const { snapshot: s, masters, bracket: b, match: m } = props;
  const ea = b.entrants[m.a!]!;
  const eb = b.entrants[m.b!]!;
  const playerSide: 0 | 1 = ea.isPlayer ? 0 : 1;
  const disp = (side: 0 | 1): 0 | 1 => (side === playerSide ? 0 : 1);
  const engineRef = useRef<BattleEngine | null>(null);
  if (!engineRef.current) engineRef.current = new BattleEngine(ea.fighter, eb.fighter, m.seed, masters.attributes);
  const engine = engineRef.current;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<BattleStage | null>(null);
  const [ready, setReady] = useState(false);
  // 体力表示（画面の左右＝自分・相手の順、0〜100）。ダメージの数字が出てから少し遅れて減らす（2026-12-14 ユーザー依頼）
  const [shownHp, setShownHp] = useState<[number, number] | null>(null);
  const hpTimers = useRef<number[]>([]);
  /** 試合が終わったあとに鳴らす音のタイマー（画面を離れたら止める） */
  const endTimers = useRef<number[]>([]);
  useEffect(
    () => () => {
      hpTimers.current.forEach((t) => clearTimeout(t));
      endTimers.current.forEach((t) => clearTimeout(t));
    },
    []
  );
  const [speed, setSpeed] = useState(1);
  const speedRef = useRef(1);
  const [, force] = useState(0);
  const [ended, setEnded] = useState(false);
  /** 試合前の「Ready… Fight!」：'ready' → 'go' → null */
  const [intro, setIntro] = useState<'ready' | 'go' | null>('ready');
  /** 試合前の「〇〇 対 〇〇！」スプラッシュ */
  const [vs, setVs] = useState(true);
  /** 自分の決勝の前に流す動画（docs/design/24）。見終える（飛ばす）と null。その間にバトル画面を裏で準備する */
  const [finalVideo, setFinalVideo] = useState<SpecialVideoKey | null>(() => finalVideoKey(b, m));
  const [portraits, setPortraits] = useState<[string, string] | null>(null);
  const me = playerSide === 0 ? ea : eb;
  const foe = playerSide === 0 ? eb : ea;
  // 因縁の対決（ライバル対決の代表とエースが直接当たったとき、docs/design/27 §4-3）
  const rivalBanner = useMemo(() => {
    if (props.banner) return { main: props.banner, sub: '' };
    const c = s.progress.rival?.current;
    if (!c || c.outcome || me.id !== c.delegateId || foe.id !== c.aceId) return null;
    const t = s.progress.rival?.h2hTotal[c.rivalId];
    return { main: '因縁の対決', sub: `${rivalForStep(c.step).name}のエース　直接対決 ${t ? `${t.w}勝${t.l}敗` : '初対決'}` };
  }, [m]);
  const records = useMemo(() => {
    try {
      return fighterRecords(s, b, playerSide === 0 ? [m.a!, m.b!] : [m.b!, m.a!]);
    } catch {
      return null;
    }
  }, [m]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const stage = new BattleStage(canvas, (h) => {
      const hp: [number, number] = [h.hp[0], h.hp[1]];
      hpTimers.current.push(window.setTimeout(() => setShownHp(hp), HP_BAR_DELAY_MS));
    });
    stage.speed = BASE_TEMPO;
    stageRef.current = stage;
    // 効果音（2026-12-17）：観客のいる大会は、ざわめきを流し、大きな当たりで歓声
    const crowd = crowdLevel(b, m);
    stage.onSfx = (cue) => stageSfx(cue, crowd);
    preloadSe(['vsCard', 'gong', 'ko', 'punchLight', 'punchHeavy', 'whiff', 'slowmo', 'roar', 'fire', 'water', 'wind', 'thunder', 'quake', 'holy', 'cheer', 'cheerBig', 'applause', 'crit', 'alarm', 'win', 'lose']);
    if (crowd > 0) setLoopSe('crowd', 0.4 + 0.6 * crowd);
    const myMonster = s.monsters.find((x) => x.monsterId === me.id);
    const myApp = myMonster?.appearance ?? cpuAppearance(masters, me.speciesId, me.attrId);
    let cancelled = false;
    // 大会の格に合わせたスタジアム画像（public/stadium/、無ければ絵で描いた夜のスタジアム）
    void loadStadium(stadiumKeys(b)).then((st) => {
      if (st && !cancelled) stage.setStadium(st.img, !st.full, st.floor, st.crowd);
      // 観客エフェクト（月例地区大会＝ランクを決める大会以上）：大会の格とラウンドで人数を増やす
      if (!cancelled) stage.setCrowd(crowdLevel(b, m));
    });
    Promise.all([
      MonsterSprite.load({ snapshot: myApp, bodies: masters.bodies, commonParts: masters.commonParts }),
      MonsterSprite.load({ snapshot: cpuAppearance(masters, foe.speciesId, foe.attrId), bodies: masters.bodies, commonParts: masters.commonParts })
    ])
      .then(([a, c]) => {
        if (cancelled) return;
        try {
          setPortraits([spritePortrait(a), spritePortrait(c)]);
        } catch {
          /* 画像にできなくても試合は進める */
        }
        stage.setActors(a, c);
        stage.start();
        // コマ割りアニメの素材を読み終えてから試合を始める（読み込み中に切り絵から切り替わるのを見せない。最長3秒）
        void Promise.race([stage.framesReady, new Promise((r) => setTimeout(r, 3000))]).then(() => !cancelled && setReady(true));
      })
      .catch(() => !cancelled && setReady(true));
    return () => {
      cancelled = true;
      stage.onSfx = null;
      stage.stop();
      setLoopSe(null);
    };
  }, []);

  /** まだ見せていないイベント（攻撃は1つずつ見せる） */
  const queueRef = useRef<BattleEvent[]>([]);
  const handleEvents = (evs: BattleEvent[]) => {
    const stage = stageRef.current;
    const hpPctOf = (e: BattleEvent, side: 0 | 1) => (e.hp[side] / Math.max(1, e.maxHp[side])) * 100;
    /** 技名・説明・技の見た目 */
    const lookOf = (e: BattleEvent) => {
      const sk = e.skillId !== undefined ? skillById(e.skillId) : undefined;
      return {
        skillName: e.skillName ?? '攻撃',
        skillSub: e.counter === 'double' ? `カウンターをかわして返した！` : e.counter === 'stance' ? `${e.parried ?? ''}を受け流して反撃！` : e.counter === 'read' ? `${e.parried ?? ''}を見切って反撃！` : e.counter === 'punish' ? 'スキを突いた！' : sk ? `${sk.attrId !== null ? `${ATTR_NAME[sk.attrId]}・` : ''}${SKILL_KIND_LABEL[sk.kind]}　射程 ${sk.maxRange}m／間合い ${(e.gap ?? 0).toFixed(1)}m` : '',
        ...(sk ? { fx: stageFx(sk.fx), element: sk.attrId !== null ? (ELEMENTS[sk.attrId] ?? null) : null, maxRangeM: sk.maxRange } : {})
      };
    };
    /** 当たった攻撃（attack・ultimate）の見せ方 */
    const hitScript = (e: BattleEvent): ScriptedAttack => {
      const defenderReal = (1 - e.side) as 0 | 1;
      const dmg = Math.round(e.damage ?? 0);
      return {
        damage: dmg,
        hpAfterPct: hpPctOf(e, defenderReal),
        miss: false,
        crit: !!e.crit,
        tier: e.type === 'ultimate' ? (Math.max(2, damageTier(dmg, e.maxHp[defenderReal], !!e.crit)) as 2 | 3) : damageTier(dmg, e.maxHp[defenderReal], !!e.crit),
        effectiveness: e.effectiveness ?? null,
        guarded: !!e.guarded,
        knockbackM: e.knockback ?? 0,
        // カウンター（構えから・見切り）は、スローモーションで寄って「COUNTER!!」を出す（2026-12-15 ユーザー依頼）
        counter: e.counter === 'stance' || e.counter === 'read' || e.counter === 'double',
        ...lookOf(e)
      };
    };
    const missScript = (e: BattleEvent): ScriptedAttack => ({ damage: 0, hpAfterPct: hpPctOf(e, (1 - e.side) as 0 | 1), miss: true, crit: false, tier: 0, ...lookOf(e) });
    /** 攻撃のあとの「スキあり！」「ひるんだ！」など */
    const hitTexts = (e: BattleEvent) => {
      const d = disp(e.side);
      const target = (1 - d) as 0 | 1;
      if (e.counter === 'punish') stage?.popText(d, 'スキあり！');
      if (e.interrupted) stage?.popText(target, '技が止まった！');
      else if (e.flinched) stage?.popText(target, 'ひるんだ！');
    };
    /**
     * カウンターは相手の技にかぶせて見せる（2026-12-15 ユーザー依頼「カウンターは相手の攻撃にこっちの攻撃をかぶせるもの」）。
     * 相手の技（attack：外れた・ガードされた・受け流された）を出させ、それが当たる直前にカウンターが当たるよう重ねて出す
     */
    const clash = (attackEv: BattleEvent, attack: ScriptedAttack, counterEv: BattleEvent) => {
      const kind = attackEv.type === 'ultimate' || skillById(attackEv.skillId ?? -1)?.ultimate ? 'special' : 'attack';
      stage?.playCounterClash(kind, disp(attackEv.side), attack, 'attack', hitScript(counterEv));
      hitTexts(counterEv);
    };
    /**
     * カウンターのカウンター（2026-12-15）：attackEv の技に相手がカウンターを合わせ、それをかわして double を返す。
     * 相手のカウンターは空振り（かわした！）として見せる
     */
    const doubleClash = (attackEv: BattleEvent, attack: ScriptedAttack, dbl: BattleEvent) => {
      const kind = attackEv.type === 'ultimate' || skillById(attackEv.skillId ?? -1)?.ultimate ? 'special' : 'attack';
      const foeCounter: ScriptedAttack = {
        damage: 0,
        hpAfterPct: hpPctOf(dbl, dbl.side),
        miss: true,
        crit: false,
        tier: 0,
        counter: true,
        missText: 'かわした！',
        skillName: 'カウンター',
        skillSub: `${dbl.parried ?? ''}を${dbl.counterBy === 'stance' ? '受け流して' : '見切って'}反撃！`,
        fx: 'punch',
        element: null
      };
      stage?.playCounterClash(kind, disp(attackEv.side), attack, 'attack', foeCounter, hitScript(dbl));
      hitTexts(dbl);
    };
    /** 直後のカウンターのカウンター（double：見切りに合わせ返した）を取り出す */
    const takeDouble = (e: BattleEvent): BattleEvent | undefined => (evs[0]?.counter === 'double' && evs[0].side === e.side ? evs.shift() : undefined);
    /** 直後の見切りカウンター（read）を取り出す */
    const takeRead = (e: BattleEvent): BattleEvent | undefined => (evs[0]?.counter === 'read' && evs[0].side !== e.side && (evs[0].type === 'attack' || evs[0].type === 'ultimate') ? evs.shift() : undefined);
    while (evs.length > 0) {
      const e = evs.shift()!;
      const d = disp(e.side);
      const target = (1 - d) as 0 | 1;
      const hpPct = (side: 0 | 1) => hpPctOf(e, side);
      const sk = e.skillId !== undefined ? skillById(e.skillId) : undefined;
      if (e.type === 'attack' || e.type === 'ultimate') {
        if (e.counter === 'double') {
          // カウンターの構えに合わせ返した：最初の技（受け流されるはずだった技）から見せる
          const psk = e.parriedId !== undefined ? skillById(e.parriedId) : undefined;
          const attackEv: BattleEvent = { ...e, type: psk?.ultimate ? 'ultimate' : 'attack', skillId: e.parriedId, skillName: e.parried ?? psk?.name, counter: undefined, damage: 0 };
          doubleClash(attackEv, { ...missScript(attackEv), missText: '受け流し！' }, e);
          break;
        }
        if (e.counter === 'stance') {
          // カウンターの構えで受け流した：受け流された相手の技を出させ、それにかぶせて反撃する
          const psk = e.parriedId !== undefined ? skillById(e.parriedId) : undefined;
          const attackEv: BattleEvent = { ...e, side: (1 - e.side) as 0 | 1, type: psk?.ultimate ? 'ultimate' : 'attack', skillId: e.parriedId, skillName: e.parried ?? psk?.name, counter: undefined, damage: 0 };
          clash(attackEv, { ...missScript(attackEv), missText: '受け流し！' }, e);
          break;
        }
        const dbl = e.guarded ? takeDouble(e) : undefined;
        if (dbl) {
          doubleClash(e, hitScript(e), dbl);
          break;
        }
        const read = e.guarded ? takeRead(e) : undefined;
        if (read) {
          clash(e, hitScript(e), read);
          break;
        }
        stage?.playScripted(e.type === 'ultimate' ? 'special' : 'attack', d, hitScript(e));
        hitTexts(e);
        break;
      } else if (e.type === 'miss') {
        if (e.text) stage?.popText(d, e.text);
        const dbl = takeDouble(e);
        const read = dbl ? undefined : takeRead(e);
        if (dbl) doubleClash(e, { ...missScript(e), missText: 'かわした！' }, dbl);
        else if (read) clash(e, { ...missScript(e), missText: 'かわした！' }, read);
        else stage?.playScripted('attack', d, missScript(e));
        break;
      } else if (e.type === 'dodge') {
        // 相手が射程の外へ逃げて届かなかった：よける動きは見せない
        stage?.playScripted('attack', d, { ...missScript(e), evade: false });
        break;
      } else if (e.type === 'roar') {
        stage?.roar(d, sk?.maxRange ?? 6, e.skillName ?? 'ほうこう', !e.resisted, e.text ?? '', e.stunSec ?? 1);
      } else if (e.type === 'counterStance') {
        stage?.popText(d, 'カウンターの構え');
      } else if (e.type === 'status' && e.status) {
        stage?.statusHit(d, e.status);
        syncField();
      } else if (e.type === 'statusEnd') {
        stage?.popText(d, e.text ?? '治った');
        syncField();
      } else if (e.type === 'statusAct') {
        // 麻痺のしびれは、かかったときと同じ大きな演出で見せる
        if (e.status === 'para') stage?.statusHit(d, 'para');
        stage?.popText(d, e.text ?? '');
        if (e.damage) {
          // 混乱で自分を攻撃した
          stage?.setHp(d, hpPct(e.side));
          stage?.popText(d, `${e.damage}`);
        }
      } else if (e.type === 'prep') {
        stage?.popText(d, `${e.skillName ?? ''} 溜め…`);
      } else if (e.type === 'guardStance') {
        stage?.popText(d, 'ガード');
        stage?.setGuarding(d, true);
      } else if (e.type === 'heal') {
        stage?.setHp(d, hpPct(e.side));
        stage?.popText(d, '回復');
      } else if (e.type === 'rest') {
        stage?.popText(d, 'スタミナ回復中');
      } else if (e.type === 'move' || e.type === 'energy') {
        if (e.text) stage?.popText(d, e.text);
      }
      void target;
    }
  };

  /** 位置・移動・スタミナを画面へ渡す（表示側は自牧場を左に置く） */
  const syncField = () => {
    const v = engine.view();
    const L = playerSide;
    const R = (1 - playerSide) as 0 | 1;
    // 自牧場は左側から始まるように見せる（エンジンで右側＝side 1 のときは左右を反転して渡す）
    const flip = (p: [number, number]): [number, number] => (L === 0 ? p : [-p[0], p[1]]);
    stageRef.current?.setField([flip(v.pos[L]), flip(v.pos[R])], [v.moving[L], v.moving[R]], [v.sta[L] / Math.max(1, v.maxSta[L]), v.sta[R] / Math.max(1, v.maxSta[R])], v.gap, [v.speed[L], v.speed[R]]);
    stageRef.current?.setStatus(0, v.status[L]);
    stageRef.current?.setStatus(1, v.status[R]);
    stageRef.current?.setGuarding(0, v.guarding[L]);
    stageRef.current?.setGuarding(1, v.guarding[R]);
  };

  // 試合前の「〇〇 対 〇〇！」
  useEffect(() => {
    if (!ready) return;
    // クリックするまで出しっぱなし（2026-12-12 ユーザーの依頼）
    syncField();
  }, [ready]);
  // 対戦前画面が出た瞬間に「対戦カード表示2」を鳴らす（2026-12-18 ユーザー依頼）。演出（g-vs-fx）は音の頭に合わせてある
  const vsShown = ready && vs && !finalVideo;
  useEffect(() => {
    if (vsShown) playSe('vsCard');
  }, [vsShown]);

  // 試合前の演出
  useEffect(() => {
    if (!ready || vs) return;
    syncField();
    stageRef.current?.announce('READY…', '#ffffff', 1.1);
    const t1 = window.setTimeout(() => {
      setIntro('go');
      stageRef.current?.announce('FIGHT!', '#ffd426', 1.0);
      playSe('gong');
    }, 1100 / speedRef.current);
    const t2 = window.setTimeout(() => setIntro(null), 1900 / speedRef.current);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [ready, vs]);

  useEffect(() => {
    if (!ready || intro !== null) return;
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000) * speedRef.current * BASE_TEMPO;
      last = now;
      // 攻撃の動きを見せている間はエンジンを止める（当たる前に HP が減ったり、動きが飛ばされたりしないように）
      if (!stageRef.current?.isBusy()) {
        if (queueRef.current.length > 0) handleEvents(queueRef.current);
        else if (!engine.isOver) {
          queueRef.current = engine.step(dt);
          handleEvents(queueRef.current);
          syncField();
        }
        force((x) => x + 1);
      }
      if (engine.isOver && queueRef.current.length === 0 && !stageRef.current?.isBusy()) {
        const r = engine.result!;
        syncField();
        stageRef.current?.setHp(disp(0), (r.hp[0] / Math.max(1, r.maxHp[0])) * 100);
        stageRef.current?.setHp(disp(1), (r.hp[1] / Math.max(1, r.maxHp[1])) * 100);
        stageRef.current?.victory(disp(r.winner));
        // 決着の音：KO なら KO の音、時間切れなどはゴング。観客がいれば歓声と拍手
        playSe(r.ko ? 'ko' : 'gong');
        const crowd = crowdLevel(b, m);
        if (crowd > 0) window.setTimeout(() => playSe('applause', { vol: 0.5 + 0.5 * crowd }), 500);
        // 自牧場の勝ち・負けのファンファーレ（2026-12-18「勝利」「敗北」）。決着の音のあとに鳴らす
        const won = r.winner === playerSide;
        endTimers.current.push(window.setTimeout(() => playSe(won ? 'win' : 'lose'), 900));
        setEnded(true);
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [ready, intro]);

  const skip = () => {
    engine.runToEnd();
    queueRef.current = [];
  };

  const close = () => {
    applyMatchResult(b, m, engine.result!);
    props.onDone();
  };

  // 体力は、画面の演出（ダメージの数字が出た瞬間）に合わせて減らす。演出がまだなら試合の値
  const hp = (side: 0 | 1) => (shownHp ? shownHp[disp(side)] / 100 : engine.sides[side].hp / engine.sides[side].maxHp);
  const sta = (side: 0 | 1) => {
    const [v, mx] = engine.stamina(side);
    return v / Math.max(1, mx);
  };
  // 自牧場の子の体力が半分以下（黄）・5分の1以下（赤）になったら警報（2026-12-18、ユーザー依頼で小さめ・短め）
  const myTone = hpTone(hp(playerSide));
  const toneRef = useRef<'' | 'is-mid' | 'is-low'>('');
  useEffect(() => {
    const rank = { '': 0, 'is-mid': 1, 'is-low': 2 } as const;
    // 倒れた（0）ときは KO の音だけにする
    if (rank[myTone] > rank[toneRef.current] && !ended && hp(playerSide) > 0) playSe('alarm', { dur: myTone === 'is-low' ? 1.6 : 1.0 });
    toneRef.current = myTone;
  }, [myTone]);

  const real = [playerSide, (1 - playerSide) as 0 | 1] as const;
  const readyIn = engine.commandReadyIn(playerSide);
  const result = engine.result;

  return (
    <div class="g-battle g-screen">
      <canvas ref={canvasRef} width={STAGE_W} height={STAGE_H} />
      <div class="g-battle-hud">
        {real.map((side, i) => (
          <div key={i} class={`g-fighter ${i === 1 ? 'is-right' : ''}`}>
            <div class="g-fighter-name">
              {side === playerSide ? `${me.name}（自牧場）` : `${foe.name}（${foe.district.startsWith('海外') ? foe.district : '他牧場'}）`}
              <GoodsTag goodsId={(side === playerSide ? me : foe).fighter.goods?.id} size={22} />
              {engine.view().status[side].map((k) => (
                <span key={k} class={`g-status-chip is-${k}`}>
                  {STATUS_LABEL[k]}
                </span>
              ))}
            </div>
            <div class={`g-hpbar ${hpTone(hp(side))}`}>
              <i style={{ width: `${Math.max(0, hp(side)) * 100}%` }} />
            </div>
            <div class="g-muted">
              HP {Math.ceil(Math.max(0, hp(side)) * engine.sides[side].maxHp)} / {engine.sides[side].maxHp}
            </div>
            <div class="g-bar-row">
              <span>スタミナ</span>
              <div class={`g-subbar ${sta(side) < 0.25 ? 'is-low' : ''}`}>
                <i style={{ width: `${sta(side) * 100}%` }} />
              </div>
            </div>
            <div class="g-bar-row">
              <span>必殺</span>
              <div class={`g-subbar is-gauge ${engine.gauge(side) >= 100 ? 'is-full' : ''}`}>
                <i style={{ width: `${engine.gauge(side)}%` }} />
              </div>
            </div>
          </div>
        ))}
      </div>
      <div style={{ position: 'absolute', left: '50%', top: '14px', transform: 'translateX(-50%)' }}>
        <div class="g-timer">{Math.max(0, Math.ceil(BATTLE_TIME_LIMIT - engine.t))}</div>
      </div>
      {vsShown && (
        <div class="g-vs" onClick={() => setVs(false)}>
          {/* 後ろの演出：集中線と、真ん中の境目を走る光 */}
          <div class="g-vs-rays" aria-hidden="true" />
          <div class="g-vs-sweep" aria-hidden="true" />
          <div class="g-vs-title">
            {b.title}
            {m.round > 0 && b.format === 'tournament' ? `　${m.round === b.rounds ? '決勝' : m.round === b.rounds - 1 ? '準決勝' : `${m.round}回戦`}` : ''}
          </div>
          {/* 「A 対 B！」は大会名のすぐ下に出す。下に置くと、技が多い子（3つ以上）の技の札と重なっていた（2026-12-14 DEC-20261214-03） */}
          <div class="g-vs-main">
            <span>{me.name}</span>
            <b>対</b>
            <span>{foe.name}！</span>
          </div>
          {[me, foe].map((f, i) => (
            <div key={i} class={`g-vs-side has-info ${i === 0 ? 'is-left' : 'is-right'}`}>
              {/* 対戦前に能力（レーダーチャート）と技を見せる（2026-12-13 DEC-20261213-12） */}
              <div class="vs-top">
                {portraits ? <img src={portraits[i]} alt="" /> : <span class="vs-img-space" />}
                <RadarChart values={f.fighter.stats} size={370} color={ATTR_COLOR[f.attrId]} />
              </div>
              <div class="g-vs-plate">
                <div class="g-vs-name">
                  {f.name}
                  <GoodsTag goodsId={f.fighter.goods?.id} size={30} withName />
                </div>
                <div class="g-vs-meta">
                  {ATTR_NAME[f.attrId] ?? ''}属性　{i === 0 ? '自牧場' : '他牧場'}
                </div>
                <div class="g-vs-district">出身：{f.district.startsWith('海外') ? f.district : districtName(masters.regions, f.district)}</div>
                {records?.[i] && (
                  <div class="g-vs-rec">
                    <div class="g-vs-rank">
                      <b>{records[i]!.rank ?? '—'}</b>
                      <span>ランク</span>
                      <em>{records[i]!.position !== null ? `地区 ${records[i]!.position}位／${records[i]!.ranked}体` : 'ランキング外'}</em>
                    </div>
                    <div class="g-vs-wl">
                      <span>今季</span>
                      <b>
                        {records[i]!.season.w}勝{records[i]!.season.l}敗
                      </b>
                      <span>通算</span>
                      <b>
                        {records[i]!.total.w}勝{records[i]!.total.l}敗
                      </b>
                    </div>
                  </div>
                )}
              </div>
              <div class="vs-skill-row">
                <MonsterSkills skillIds={f.fighter.skillIds} showPower={false} />
              </div>
            </div>
          ))}
          {rivalBanner && (
            <div class="g-vs-rival-band">
              {rivalBanner.main}
              {rivalBanner.sub && <small>{rivalBanner.sub}</small>}
            </div>
          )}
          <div class="g-vs-mark">VS</div>
          <div class="g-vs-hint">タップで試合開始</div>
          {/* 音（対戦カード表示2）の頭の「ドン」に合わせた演出：白い閃光・衝撃の輪・火花（2026-12-18） */}
          <div class="g-vs-fx" aria-hidden="true">
            <div class="g-vs-flash" />
            <div class="g-vs-ring" />
            <div class="g-vs-ring is-2" />
            {VS_SPARKS.map((s, i) => (
              <i key={i} class="g-vs-spark" style={{ ['--a' as string]: `${s.a}deg`, ['--d' as string]: `${s.d}px`, animationDelay: `${s.t}s` }} />
            ))}
          </div>
        </div>
      )}
      {/* バトルログの小窓はスマホで読めないため廃止（2026-12-13 DEC-20261213-10）。出来事はモンスターの頭の上に大きく出す */}
      {/* 読み込みが終わるまでは画面全体を「NOW LOADING」で隠す。以前は小さな札だけで、対戦前画面の前にバトル画面が一瞬見えていた（2026-12-18 ユーザー依頼） */}
      {!ready && (
        <div class="g-battle-loading">
          <div class="g-loading-spinner" />
          <div class="g-loading-text">
            {'NOW LOADING'.split('').map((ch, i) => (
              <span key={i} style={{ animationDelay: `${i * 0.07}s` }}>
                {ch === ' ' ? '\u00a0' : ch}
              </span>
            ))}
          </div>
          <div class="g-loading-sub">対戦の準備をしています…</div>
        </div>
      )}
      <div class="g-battle-cmds">
        {!ended ? (
          <>
            {COMMANDS.map((c) => (
              <button
                key={c}
                type="button"
                class="g-btn"
                disabled={readyIn > 0 || !ready || intro !== null || vs}
                onClick={() => {
                  if (engine.command(playerSide, c)) stageRef.current?.popText(disp(playerSide), `指示：${COMMAND_LABEL[c]}`);
                }}
              >
                {COMMAND_LABEL[c]}
              </button>
            ))}
            <span class="g-chip">{intro !== null ? 'まもなく試合開始' : readyIn > 0 ? `次の指示まで ${Math.ceil(readyIn)}秒` : '指示できます'}</span>
            <button
              type="button"
              class={`g-btn ${speed === 2 ? 'is-on' : ''}`}
              onClick={() => {
                const v = speed === 1 ? 2 : 1;
                setSpeed(v);
                speedRef.current = v;
                if (stageRef.current) stageRef.current.speed = v * BASE_TEMPO;
              }}
            >
              ×2
            </button>
            <button type="button" class="g-btn" onClick={skip}>
              スキップ
            </button>
          </>
        ) : (
          <>
            <span class="g-chip" style={{ fontSize: '22px', height: '50px' }}>
              {result && result.winner === playerSide ? '勝利！' : '敗北…'}（{result?.reason}）
            </span>
            <button type="button" class="g-btn is-primary is-big" onClick={close}>
              次へ
            </button>
          </>
        )}
      </div>
      {finalVideo && <SpecialVideo videoKey={finalVideo} caption={captionFor(finalVideo, { title: b.title })} onDone={() => setFinalVideo(null)} />}
    </div>
  );
}

/** 観客の多さ（0〜1）。大会の格ごとの基本値 ×（初戦0.55 → 決勝1.0）。通常の地区大会は0（DEC-20261212-48） */
const CROWD_BASE: Partial<Record<Bracket['kind'], number>> = { monthly: 0.35, qualifier: 0.5, winterRegionalQ: 0.5, regional: 0.65, national: 0.82, world: 1 };
function crowdLevel(b: Bracket, m: MatchRec): number {
  const base = CROWD_BASE[b.kind] ?? 0;
  const prog = b.format === 'tournament' && b.rounds > 1 ? (m.round - 1) / (b.rounds - 1) : 1;
  return base * (0.55 + 0.45 * prog);
}

/** 対戦前画面の VS から飛び散る火花（向き・距離・出だしの遅れ） */
const VS_SPARKS = Array.from({ length: 18 }, (_, i) => ({ a: i * 20 + ((i * 37) % 13), d: 220 + ((i * 53) % 180), t: (i % 3) * 0.03 }));

/** ダメージの数字が出てから体力バーが減るまでの間（ミリ秒） */
const HP_BAR_DELAY_MS = 350;

/** 体力バーの色：半分以下で黄色、5分の1以下で赤（2026-12-14 ユーザー依頼） */
export function hpTone(ratio: number): '' | 'is-mid' | 'is-low' {
  return ratio <= 0.2 ? 'is-low' : ratio <= 0.5 ? 'is-mid' : '';
}
