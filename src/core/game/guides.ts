/**
 * 説明の資料（2026-12-20 ユーザーの依頼）。
 * - 各パラメータの説明：最初のチュートリアル（育成の画面）で見せ、その後もホームの「システム」から見られる
 * - タイプ（属性）相性の表：「システム」から見られる
 * 中身は実際の計算（battleEngine.ts・growth.ts）に合わせた言い方にしている。文言は【仮決め】。
 */
import { STAT_NAMES } from './rules.ts';

export interface StatGuideRow {
  /** 能力の番号（STAT_NAMES の順） */
  k: number;
  name: string;
  /** ひとことで */
  short: string;
  /** くわしく（バトルでどう効くか） */
  detail: string;
}

export const STAT_GUIDE: readonly StatGuideRow[] = [
  { k: 0, name: STAT_NAMES[0], short: 'HPの多さ', detail: '最大HPが増える。高いと倒れにくい。ノックバックにも少し強くなる' },
  { k: 1, name: STAT_NAMES[1], short: '物理技の威力', detail: '殴る・かみつくなど物理技のダメージが上がる。拘束（しばり）を振りほどきやすくなる' },
  { k: 2, name: STAT_NAMES[2], short: '特殊技の威力', detail: '炎・雷など特殊技のダメージが上がる。筋力より高い子は離れて戦うのを好む' },
  { k: 3, name: STAT_NAMES[3], short: '物理技への守り', detail: '受ける物理技のダメージが減る。ノックバックされにくくなる' },
  { k: 4, name: STAT_NAMES[4], short: '特殊技への守り・心の強さ', detail: '受ける特殊技のダメージが減る。ひるみにくく、毒・やけど・恐怖などの状態異常にかかりにくく、治りやすい' },
  { k: 5, name: STAT_NAMES[5], short: '動きの速さ・よけやすさ', detail: '間合いを詰める・離れる速さが上がる。相手の攻撃をよけやすくなる' },
  { k: 6, name: STAT_NAMES[6], short: '当てやすさ・読み', detail: '技が当たりやすくなる。相手の攻撃を読んでカウンターを決めやすくなる' },
  { k: 7, name: STAT_NAMES[7], short: 'スタミナの多さ', detail: '最大スタミナが増える。技を出す・動くのに使うので、高いと長く戦える' }
];

/**
 * 技の種類（物理技・特殊技・妨害技）の説明（2026-12-20 ユーザー「特殊わざと物理技の違いについて説明がない」）。
 * 計算は battleEngine.ts の baseDamage（物理：筋力÷相手の頑丈さ、特殊：知力÷相手の精神力）
 */
export const SKILL_KIND_GUIDE: readonly { name: string; short: string; detail: string }[] = [
  { name: '物理技', short: '筋力で攻め、頑丈さで受ける', detail: 'たいあたり・パンチ・突進など、体を使う技。威力は自分の「筋力」で上がり、相手の「頑丈さ」で減る。近づいて当てる技が多い。やけどになると威力が3割下がる' },
  { name: '特殊技', short: '知力で攻め、精神力で受ける', detail: '炎や光の玉・念の波など、離れて撃つ技が多い。威力は自分の「知力」で上がり、相手の「精神力」で減る。筋力より知力が高い子は、離れて戦うのを好む' },
  { name: '妨害技', short: 'ダメージなしで相手を止める', detail: '咆哮（ほうこう）など。ダメージは与えないが、相手をひるませて動きや準備中の技を止める' }
];

/** 能力のほかに、詳細画面などに出てくる値の説明 */
export const OTHER_GUIDE: readonly { name: string; detail: string }[] = [
  { name: '潜在能力', detail: 'その能力が伸びられる上限。今の値は練習で潜在の値まで伸びる。生まれたときに決まり、親から子へ受け継がれる' },
  { name: '成長タイプ', detail: '早熟・普通・晩成・持続の4つ。伸び盛りの時期と、衰えはじめる時期が変わる' },
  { name: '疲労', detail: '練習・試合でたまる。高いと伸びが悪く、けがをしやすい。100になると大会に出られない。休養で減る' },
  { name: '体質', detail: '寿命の長さに効く（非常虚弱〜非常健康）' },
  { name: '属性', detail: '炎・水・草・雷・地・光・闇。技の属性が相手の属性に強いとダメージ1.2倍、相手の属性が技の属性に強いと0.8倍（システムの「タイプ相性表」）' }
];

export interface TypeChartAttr {
  id: string;
  numId: number;
  name: string;
  strongAgainst: readonly string[];
}

/** 攻める属性 → 守る属性 の倍率（属性マスター attributes.json の strongAgainst から） */
export function typeMultiplier(atk: TypeChartAttr, def: TypeChartAttr, up = 1.2, down = 0.8): number {
  if (atk.strongAgainst.includes(def.id)) return up;
  if (def.strongAgainst.includes(atk.id)) return down;
  return 1;
}
