/**
 * ライバル牧場のイベント（docs/design/27 §7、docs/design/18 の EV-T）。
 *   EV-T12 ライバルの予告（1年目の12月、年間表彰式のあと・1回だけ）
 *   EV-T01 ライバル宣言（2年目以降の1月。代表を選ぶ。打倒ならずの翌年は「今年も受けて立つ」）
 *   EV-T13 大会前のひとこと（年4回の全員参加の大会の週の初め）
 *   EV-T14 大会後の結果報告（全員参加の大会のあと。ここまでの成績をさりげなく）
 *   EV-T15 決着戦の申し込み（12月、勝率が同じだったとき → 3本勝負）
 *   EV-T09 年末の結果発表（12月、年間表彰式の前。打倒ならお守りを受け取る）
 * 時期の判定・文・選んだあとの反映をここにまとめ、gameEvents.ts の固定イベントから呼ぶ。せりふは【仮】。
 */
import type { Snap } from '../core/game/dayProcessor.ts';
import {
  AMULET_NAME,
  RIVAL_FIRST_YEAR,
  RIVALS,
  STAGE_LABEL,
  STYLE_LABEL,
  compareRates,
  delegateCandidates,
  finishRivalYear,
  healRivalPair,
  isRevengeStep,
  judgeRivalYear,
  rivalForStep,
  rivalState,
  rivalTrainer,
  startDecider,
  startRivalYear,
  winRatePct,
  type RivalDef,
  type RivalTally,
  type RivalYear
} from '../core/game/rival.ts';
import { SEASON_LABEL, tournamentTitle, weekInfo, type Season } from '../core/game/tournament.ts';
import { dayToCalendarDate } from '../core/types/world.ts';
import type { EventMasters, GameEvent, GameEventOutcome } from './gameEvents.ts';

export const RIVAL_IMAGES = {
  T12: 'ev_t12_yokoku.jpg',
  T01: 'ev_t01_rival.jpg',
  T13: 'ev_t13_taikaimae.jpg',
  T14: 'ev_t14_houkoku.jpg',
  T15: 'ev_t15_kecchaku.jpg',
  T09: 'ev_t09_happyo.jpg'
} as const;

export type RivalEventId = keyof typeof RIVAL_IMAGES;

const isDone = (s: Snap, key: string) => (s.progress.eventLog ?? []).some((e) => e.k === key);
const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter'];

/** 「6勝2敗」 */
export function wl(t: RivalTally): string {
  return `${t.v}勝${t.n - t.v}敗`;
}

/** 「今年の勝率　あなた 83%（6勝2敗）／ ライバル 75%（9勝3敗）」 */
export function standingLine(c: RivalYear): string {
  return `今年の勝率　あなた ${winRatePct(c.player)}%（${wl(c.player)}）／ ライバル ${winRatePct(c.rival)}%（${wl(c.rival)}）`;
}

function fill(line: string, d: RivalDef, extra: Record<string, string | number> = {}): string {
  const vars: Record<string, string | number> = { me: d.me, you: d.you, name: d.name, ranch: d.ranchName, ...extra };
  return line.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}

/** 段ごとの会場の言い方（地区＝身近、世界＝大舞台、§7-3） */
const STAGE_PLACE: Record<RivalDef['stage'], string> = {
  district: '会場の前',
  region: '地域の会場の前',
  national: '全国の注目が集まる会場で',
  world: 'テレビカメラの並ぶ会場で'
};

// ───────────────────────── せりふ集（§7-3）【仮】 ─────────────────────────

const LINES = {
  intro: {
    friend: '「はじめまして、{name}です！ 今年は{you}と勝負したいな。お互いがんばろうね！」',
    taunt: '「{you}が噂の牧場か。{name}だ。せいぜい{me}についてこいよ」',
    timid: '「あ、あの…{name}です…。こ、今年はよろしくお願いします…」',
    cool: '「{name}だ。…今年1年、勝率で比べる。それだけだ」'
  },
  rematch: {
    friend: '「今年もよろしくね！ 去年は{me}の勝ちだったけど、今年はどうかな？ 楽しみ！」',
    taunt: '「今年も受けて立ってやる。去年と同じ結果にしてやるよ」',
    timid: '「こ、今年もですか…。去年はたまたま勝てただけなので…。でも、受けて立ちます…」',
    cool: '「今年も受けて立つ。…結果は変わらない」'
  },
  pre: {
    friend: '「いよいよだね！ お互い、いい試合にしようね」',
    taunt: '「今回も{me}の勝ちで決まりだな。せいぜい初戦で消えるなよ」',
    timid: '「う、うちの子、今回はちょっと調子が…自信ないです…」',
    cool: '「…大会？ ああ、そういえばそうだったな」'
  },
  postAhead: {
    friend: '「{you}が{pw}勝、{me}が{rw}勝。すごいなあ、{me}もがんばらなきゃ」',
    taunt: '「…チッ。{you}が{pw}勝、{me}が{rw}勝か。次は覚えてろ」',
    timid: '「あの…そちらが{pw}勝で、うちは{rw}勝でした…やっぱり強いですね…」',
    cool: '「{pw}勝と{rw}勝。…ふん」'
  },
  postBehind: {
    friend: '「{me}が{rw}勝で、{you}が{pw}勝。でも、まだまだこれからだよね！」',
    taunt: '「{me}が{rw}勝、{you}が{pw}勝。やっぱりな！」',
    timid: '「うちが{rw}勝で…そちらが{pw}勝…。た、たまたまです、たぶん…」',
    cool: '「{me}が{rw}勝、{you}が{pw}勝。それだけだ」'
  },
  postEven: {
    friend: '「ここまでまったく同じ勝率だね！ どきどきするなあ」',
    taunt: '「ここまで五分か。面白くなってきたじゃねえか」',
    timid: '「お、同じ…ですね…。ど、どうしよう…」',
    cool: '「…並んだか」'
  },
  challenge: {
    friend: '「同じ勝率だなんて！ ねえ、最後に直接対決しようよ。3本勝負で！」',
    taunt: '「勝率が同じだと？ 気に食わねえ。直接ケリをつけようぜ。3本勝負だ！」',
    timid: '「お、同じ勝率…。あの…よかったら、直接…3本勝負で決めませんか…？」',
    cool: '「同じ勝率か。…決着をつける。3本勝負だ」'
  },
  win: {
    friend: '「負けちゃった！ でも楽しかった。{you}、本当に強いね。これ、約束のお守り。受け取って！」',
    taunt: '「…クソッ、今年は{you}の勝ちだ。持ってけ、約束のお守りだ。次は負けねえからな」',
    timid: '「や、やっぱり負けちゃいました…。これ、うちの牧場のお守りです…どうぞ…」',
    cool: '「…{you}の勝ちだ。受け取れ」'
  },
  lose: {
    friend: '「今年は{me}の勝ち！ また来年も勝負しようね」',
    taunt: '「今年も{me}の勝ちだな。また来年だ」',
    timid: '「か、勝っちゃいました…。また来年も、よろしくお願いします…」',
    cool: '「{me}の勝ちだ。…また来年だ」'
  }
} as const;

// ───────────────────────── 見せる情報 ─────────────────────────

function trainerOf(s: Snap, masters: EventMasters, d: RivalDef): NonNullable<GameEvent['trainer']> {
  const tr = rivalTrainer(d, s, masters.regions);
  return { name: d.name, src: tr.portrait, sex: d.sex, rank: tr.rank };
}

function rivalView(s: Snap, c: RivalYear, bars: boolean): NonNullable<GameEvent['rivalView']> {
  const ace = s.progress.cpu.find((x) => x.id === c.aceId);
  return {
    delegateId: c.delegateId,
    aceName: ace?.name ?? c.aceName,
    aceSpeciesId: ace?.speciesId ?? null,
    aceId: ace?.id ?? null,
    aceAttrId: ace?.attrId ?? 0,
    player: c.player,
    rival: c.rival,
    bars,
    ...(c.decider ? { bouts: c.decider.bouts } : {})
  };
}

function seasonTitle(season: Season): string {
  return tournamentTitle('qualifier', season);
}

// ───────────────────────── 各イベント ─────────────────────────

function buildT12(key: string): GameEvent {
  return {
    key,
    id: 'T12',
    title: 'ライバルの予告',
    image: RIVAL_IMAGES.T12,
    emoji: '👤',
    trainer: { name: '？？？', src: '', sex: 'm', rank: 0, silhouette: true },
    text: '表彰式の帰り道。夕暮れの会場の出口に、見知らぬ人影が立っていました。\n「来年、あなたの前に立ちはだかる者が現れる…」\nそう言い残して、人影は去っていきました。',
    choices: [{ id: 'ok', label: '受けて立つ！', disabled: null, primary: true }]
  };
}

function buildT01(s: Snap, masters: EventMasters, key: string): GameEvent {
  const st = rivalState(s.progress);
  const d = rivalForStep(st.step);
  const rematch = !!st.current && st.current.step === st.step && st.current.outcome === 'lose';
  const revenge = isRevengeStep(st.step);
  const stageText = revenge ? 'リベンジ' : `${STAGE_LABEL[d.stage]}の段 ${d.posInStage + 1}人目${d.lastInStage ? '（段の最後）' : ''}`;
  const line = revenge
    ? '「あの日の借りを返しに来た。今の{me}は、あのころとは違う」'
    : rematch
      ? LINES.rematch[d.persona]
      : LINES.intro[d.persona];
  const head = revenge
    ? `${d.name}（${d.ranchName}）が、強くなって帰ってきた！`
    : rematch
      ? `${d.name}（${d.ranchName}）が、今年もやってきた。`
      : `新しいライバル、${d.name}（${d.ranchName}）が現れた！`;
  const ace = rematch ? s.progress.cpu.find((c) => c.id === st.aceId) : undefined;
  const aceText = `エース「${ace?.name ?? d.aceName}」は${STYLE_LABEL[d.style]}。`;
  const n = delegateCandidates(s).length;
  return {
    key,
    id: 'T01',
    title: rematch ? `ライバル宣言：今年も受けて立つ（${stageText}）` : `ライバル宣言（${stageText}）`,
    image: RIVAL_IMAGES.T01,
    emoji: '⚔️',
    trainer: trainerOf(s, masters, d),
    text: `${head}\n${fill(line, d)}\n${aceText}代表を1体選んで、1年間の勝率で勝負！`,
    choices: [{ id: 'accept', label: '代表を選んで受けて立つ', disabled: n === 0 ? '代表に出せる現役がいません' : null, pick: 'delegate', primary: true }]
  };
}

function buildT13(s: Snap, masters: EventMasters, key: string, season: Season, c: RivalYear): GameEvent {
  const d = rivalForStep(c.step);
  const inj: string[] = [];
  const del = s.monsters.find((m) => m.monsterId === c.delegateId);
  if (del && del.injuryDaysLeft > 0) inj.push(del.name);
  const ace = s.progress.cpu.find((x) => x.id === c.aceId);
  if (ace && ace.injuryDays > 0) inj.push(ace.name);
  return {
    key,
    id: 'T13',
    title: `大会前のひとこと：${d.name}`,
    image: RIVAL_IMAGES.T13,
    emoji: '🗯️',
    trainer: trainerOf(s, masters, d),
    rivalView: rivalView(s, c, false),
    text: `${seasonTitle(season)}の${STAGE_PLACE[d.stage]}、${d.name}が待っていた。\n${fill(LINES.pre[d.persona], d)}${inj.length > 0 ? `\n${inj.join('と')}のけがが、なぜか治った！` : ''}`,
    choices: [{ id: 'ok', label: '負けないぞ！', disabled: null, primary: true }]
  };
}

function buildT14(s: Snap, masters: EventMasters, key: string, season: Season, c: RivalYear): GameEvent {
  const d = rivalForStep(c.step);
  const cmp = compareRates(c.player, c.rival);
  const vars = { pw: c.player.v, rw: c.rival.v };
  const line = cmp > 0 ? LINES.postAhead[d.persona] : cmp < 0 ? LINES.postBehind[d.persona] : LINES.postEven[d.persona];
  return {
    key,
    id: 'T14',
    title: `大会後の結果報告：${d.name}`,
    image: RIVAL_IMAGES.T14,
    emoji: '📣',
    trainer: trainerOf(s, masters, d),
    rivalView: rivalView(s, c, true),
    text: `${SEASON_LABEL[season]}の大会のあと、${d.name}が声をかけてきた。\n${fill(line, d, vars)}`,
    choices: [{ id: 'ok', label: 'OK', disabled: null, primary: true }]
  };
}

function buildT15(s: Snap, masters: EventMasters, key: string, c: RivalYear): GameEvent {
  const d = rivalForStep(c.step);
  return {
    key,
    id: 'T15',
    title: `決着戦の申し込み：${d.name}`,
    image: RIVAL_IMAGES.T15,
    emoji: '🔥',
    trainer: trainerOf(s, masters, d),
    rivalView: rivalView(s, c, true),
    text: `今年の勝率は、まったく同じ（${winRatePct(c.player)}%）！\n${fill(LINES.challenge[d.persona], d)}\n先に2本取ったほうの勝ち（勝率・疲労・けがには関係なし）。`,
    choices: [{ id: 'fight', label: '受けて立つ！（3本勝負）', disabled: null, primary: true }]
  };
}

function buildT09(s: Snap, masters: EventMasters, key: string, c: RivalYear): GameEvent {
  const d = rivalForStep(c.step);
  const j = judgeRivalYear(c);
  const won = j === 'win';
  const reward = won ? (isRevengeStep(c.step) ? { grade: 'high' as const, count: 1 } : d.reward) : null;
  const deciderText = c.decider?.done ? `決着戦は ${c.decider.bouts.filter((b) => b === 'p').length}−${c.decider.bouts.filter((b) => b === 'r').length} で${won ? 'あなた' : d.name}の勝ち。\n` : '';
  const last = c.step === RIVALS.length - 1;
  const tail = won
    ? last
      ? '\nついに最強のライバルを倒した！ 来年からはリベンジ戦。'
      : '\n来年は、もっと強いライバルが現れる…。'
    : '\n来年もう一度、同じ相手と勝負！';
  return {
    key,
    id: 'T09',
    title: `年末の結果発表：${won ? '打倒！' : '打倒ならず'}`,
    image: RIVAL_IMAGES.T09,
    emoji: won ? '🏅' : '🌙',
    trainer: trainerOf(s, masters, d),
    rivalView: rivalView(s, c, true),
    text: `${deciderText}${fill(won ? LINES.win[d.persona] : LINES.lose[d.persona], d)}${reward ? `\n${AMULET_NAME[reward.grade]} ×${reward.count} を受け取った！` : ''}${tail}`,
    choices: [{ id: 'ok', label: won ? `お守りを受け取る` : 'また来年！', disabled: null, primary: true }]
  };
}

// ───────────────────────── 時期の判定 ─────────────────────────

/** いま出すライバルのイベント（無ければ null）。結果発表 → 決着戦 → 結果報告 → 大会前 → 宣言 → 予告 の順 */
export function rivalFixedEvent(s: Snap, masters: EventMasters): GameEvent | null {
  const day = s.meta.currentDay;
  const cal = dayToCalendarDate(day);
  const y = cal.year;
  const st = rivalState(s.progress);
  const c = st.current;
  if (c && !c.outcome) {
    // 年末の結果発表（12月、または年をまたいでしまったとき）
    const winterReported = !c.seasons.some((x) => x.season === 'winter') || isDone(s, `T14:${c.year}:winter`);
    if ((y > c.year || cal.month === 12) && winterReported) {
      const j = judgeRivalYear(c);
      if (j === 'decider') {
        // 決着戦の申し込み（受けたら決着戦の画面へ。終わるまでは結果発表を出さない）
        if (!c.decider && !isDone(s, `T15:${c.year}`)) return buildT15(s, masters, `T15:${c.year}`, c);
        if (c.decider && !c.decider.done) return null;
      }
      if (!isDone(s, `T09:${c.year}`)) return buildT09(s, masters, `T09:${c.year}`, c);
    }
    if (c.year === y) {
      for (const season of SEASONS) {
        if (c.seasons.some((x) => x.season === season) && !isDone(s, `T14:${y}:${season}`)) return buildT14(s, masters, `T14:${y}:${season}`, season, c);
      }
      const w = weekInfo(masters.calendar, day);
      if (w.kind === 'qualifier' && w.season && !c.seasons.some((x) => x.season === w.season) && !isDone(s, `T13:${y}:${w.season}`)) {
        return buildT13(s, masters, `T13:${y}:${w.season}`, w.season, c);
      }
    }
    return null;
  }
  // ライバル宣言：2年目以降の1月（冬の全員参加の大会より前なら、途中の年からでも始める）
  const announced = isDone(s, 'T12') || st.history.length > 0;
  if (announced && y >= RIVAL_FIRST_YEAR && (!c || c.year < y) && !isDone(s, `T01:${y}`) && cal.weekOfYear < 44 && delegateCandidates(s).length > 0) {
    return buildT01(s, masters, `T01:${y}`);
  }
  // ライバルの予告：1年目の12月、年間表彰式のあと（それより前のセーブは、その年の表彰式のあと）
  if (!announced && cal.month === 12 && isDone(s, `S09:${y}`)) return buildT12('T12');
  return null;
}

/** デバッグ画面から出す（?debug=1） */
export function debugRivalEvent(s: Snap, masters: EventMasters, id: RivalEventId, key: string): GameEvent | string {
  let c = rivalState(s.progress).current;
  if ((!c || c.outcome) && id !== 'T12' && id !== 'T01') {
    // 対決中でなければ、見た目の確認用に仮の対決を作る（保存はしない）
    const del = delegateCandidates(s)[0];
    if (!del) return '代表に出せる現役がいません';
    const y = dayToCalendarDate(s.meta.currentDay).year;
    c = rivalState(startRivalYear({ s, year: y, delegateId: del.monsterId, regions: masters.regions, species: masters.species })).current;
  }
  const season = weekInfo(masters.calendar, s.meta.currentDay).season ?? 'spring';
  switch (id) {
    case 'T12':
      return buildT12(key);
    case 'T01':
      return delegateCandidates(s).length > 0 ? buildT01(s, masters, key) : '代表に出せる現役がいません';
    case 'T13':
      return c && !c.outcome ? buildT13(s, masters, key, season, c) : '対決中のライバルがいません（先に T01 を出してください）';
    case 'T14':
      return c && !c.outcome ? buildT14(s, masters, key, season, c) : '対決中のライバルがいません（先に T01 を出してください）';
    case 'T15':
      return c && !c.outcome ? buildT15(s, masters, key, c) : '対決中のライバルがいません（先に T01 を出してください）';
    case 'T09':
      return c && !c.outcome ? buildT09(s, masters, key, c) : '対決中のライバルがいません（先に T01 を出してください）';
  }
}

/** 選んだ結果を反映する（印を付けるのは gameEvents.ts 側） */
export function resolveRivalEvent(s: Snap, masters: EventMasters, ev: GameEvent, opts: { monsterIds?: string[] }): GameEventOutcome {
  const y = dayToCalendarDate(s.meta.currentDay).year;
  switch (ev.id) {
    case 'T12':
      return { ok: true, snapshot: s, message: '来年、どんな相手が現れるのだろう…' };
    case 'T01': {
      const id = opts.monsterIds?.[0];
      const del = delegateCandidates(s).find((m) => m.monsterId === id);
      if (!del) return { ok: false, error: '代表にする現役を選んでください' };
      const progress = startRivalYear({ s, year: y, delegateId: del.monsterId, regions: masters.regions, species: masters.species });
      const d = rivalForStep(rivalState(progress).step);
      return { ok: true, snapshot: { ...s, progress }, message: `${del.name} を代表にして、${d.name}と勝負！\n春・夏・秋・冬の全員参加の大会の勝率で比べます（ホームに今年の勝率が出ます）。` };
    }
    case 'T13': {
      const healed = healRivalPair(s);
      return { ok: true, snapshot: healed.snapshot, message: healed.healed.length > 0 ? `なぜか、${healed.healed.join('と')}のけがが治った！ 全員参加の大会で決着をつけよう` : '全員参加の大会で、勝率を上げよう！' };
    }
    case 'T14':
      return { ok: true, snapshot: s, message: '次の全員参加の大会も負けられない！' };
    case 'T15':
      return { ok: true, snapshot: { ...s, progress: startDecider(s.progress) }, message: '決着戦の始まりです！ 先に2本取ったほうの勝ち' };
    case 'T09': {
      const f = finishRivalYear(s.progress, s.meta.currentDay);
      const d = rivalForStep(rivalState(s.progress).step);
      return {
        ok: true,
        snapshot: { ...s, progress: f.progress },
        message: f.reward ? `${d.name}を打倒しました！ ${AMULET_NAME[f.reward.grade]} ×${f.reward.count} を受け取りました（交配・写真誕生で使えます）` : `${d.name}に、今年は届きませんでした。また来年！`
      };
    }
    default:
      return { ok: false, error: '不明なイベントです' };
  }
}
