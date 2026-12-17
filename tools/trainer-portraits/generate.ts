/**
 * 全国の CPU トレーナー一人ずつの立ち絵プロンプト集を作る（DEC-20261214-02）。
 *
 *   node --experimental-strip-types tools/trainer-portraits/generate.ts
 *
 * 出力：docs/design/23_全国トレーナーの立ち絵プロンプト（コピペ用）/
 *   - README.md          … 決まり・使い方・地方ごとの人数
 *   - {地方番号}_{地方名}.md … 1人1ブロックのコピペ用プロンプト
 *   - prompts.jsonl      … まとめて流す用（1行1人：file・id・prompt）
 *   - list.csv           … 一覧（保存名・地区・区分・男女・年代・髪など）
 *
 * トレーナーの人数・ID は地区の基準現役数（public/master/regions_districts.json）だけで決まる。
 * 地区や区分の割合を変えたら、このスクリプトを流し直す。
 */
import fs from 'node:fs';
import path from 'node:path';
import { cpuTrainerLook, lookKey, lookLines, trainerClimateOfRegion, trainerPrompt, type CpuTrainerLook } from '../../src/app/cpuTrainerLook.ts';
import { listCpuTrainers } from '../../src/core/game/cpuTrainers.ts';
import type { RegionsDistrictsMaster } from '../../src/core/types/master.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT = path.join(ROOT, 'docs/design/23_全国トレーナーの立ち絵プロンプト（コピペ用）');
const regions = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/master/regions_districts.json'), 'utf8')) as RegionsDistrictsMaster;

const TIER_NAME = ['弱小', '通常', '中堅', '強豪'] as const;
const CLIMATE_NAME = { north: '北国', temperate: '温帯', south: '南国' } as const;

// ID は箱庭に関係なく同じ（名前・ランクは箱庭ごとに違うので使わない）
const trainers = listCpuTrainers(regions, 'prompt');
const districtInfo = new Map<string, { regionId: string; regionName: string; regionNo: number; districtName: string }>();
regions.regions.forEach((r, i) => r.districts.forEach((d) => districtInfo.set(d.id, { regionId: r.id, regionName: r.name, regionNo: i + 1, districtName: d.name })));

// 見た目を決める。同じ見た目（男女・年代・髪型・髪の色・顔の特徴）の人がいたら salt をずらして作り直す
const seen = new Set<string>();
const looks = new Map<string, CpuTrainerLook>();
for (const t of trainers) {
  const climate = trainerClimateOfRegion(districtInfo.get(t.district)!.regionId);
  let salt = 0;
  let look = cpuTrainerLook(t.id, climate, salt);
  while (seen.has(lookKey(look))) look = cpuTrainerLook(t.id, climate, ++salt);
  seen.add(lookKey(look));
  looks.set(t.id, look);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const jsonl: string[] = [];
const csv: string[] = ['file,id,region,district,tier,sex,age,build,skin,hair,face,expression,eyewear,headwear,prop,extra'];
const counts: { no: number; name: string; climate: string; n: number; file: string }[] = [];
const q = (s: string | null) => `"${(s ?? '').replaceAll('"', '""')}"`;

for (const [ri, r] of regions.regions.entries()) {
  const climate = trainerClimateOfRegion(r.id);
  const list = trainers.filter((t) => districtInfo.get(t.district)!.regionId === r.id);
  const fileName = `${String(ri + 1).padStart(2, '0')}_${r.name}.md`;
  const md: string[] = [
    `# ${r.name}地方のトレーナー（${list.length}人・${CLIMATE_NAME[climate]}）`,
    '',
    '決まり・使い方は [README.md](README.md)。**1人ごとに、枠の中をまるごとコピーして貼り付ければそのまま使える。** できた絵は「保存名」で `public/assets/trainers/` に置く。',
    '',
    '自動生成：`node --experimental-strip-types tools/trainer-portraits/generate.ts`（手で直さない）',
    ''
  ];
  for (const d of r.districts) {
    const inD = list.filter((t) => t.district === d.id);
    if (inD.length === 0) continue;
    md.push(`## ${d.name}（${d.id}・${inD.length}人）`, '');
    for (const t of inD) {
      const l = looks.get(t.id)!;
      const file = `${t.id}.png`;
      md.push(`### ${file}（${TIER_NAME[t.tier]}・${l.sex === 'm' ? '男性' : '女性'}・${l.age}）`, '', '```text', trainerPrompt(l), '```', '');
      jsonl.push(JSON.stringify({ file, id: t.id, region: r.name, district: d.name, prompt: trainerPrompt(l) }));
      csv.push([file, t.id, r.name, d.name, TIER_NAME[t.tier], l.sex === 'm' ? '男性' : '女性', l.age, l.build, l.skin, `${l.hairColor}、${l.hair}`, l.face, l.expression, l.eyewear, l.headwear, l.prop, l.extra].map((x) => q(x)).join(','));
    }
  }
  fs.writeFileSync(path.join(OUT, fileName), md.join('\n'));
  counts.push({ no: ri + 1, name: r.name, climate: CLIMATE_NAME[climate], n: list.length, file: fileName });
}

fs.writeFileSync(path.join(OUT, 'prompts.jsonl'), jsonl.join('\n') + '\n');
// Excel で文字化けしないよう BOM を付ける
fs.writeFileSync(path.join(OUT, 'list.csv'), '﻿' + csv.join('\r\n') + '\r\n');

const sample = looks.get(trainers[0]!.id)!;
const readme = `# 23 全国トレーナーの立ち絵プロンプト（コピペ用）

記録室（S11）の「全国のトレーナー」に出す、CPU トレーナー **${trainers.length}人** 一人ずつの立ち絵を、画像生成AIで作るためのプロンプト集。
今までは共通の立ち絵（\`20\`：トレーナー12枚）を名前で割り当てていたため、同じ顔の人が何人も出ていた（使い回し）。

出典：2026-12-14 ユーザーの依頼「全国のトレーナのイメージ画像が使いまわしなのをやめてほしい。ほかのAIに作らせるので、一人ずつのプロンプトを作ってほしい」。決定は \`15\` の \`DEC-20261214-02\`。

自動生成：\`node --experimental-strip-types tools/trainer-portraits/generate.ts\`（このフォルダは毎回作り直すので、手で直さない）

---

## 1. 考え方

- トレーナーは地区ごと・CPU 区分（弱小・通常・中堅・強豪）ごとに決まった人数がいて、**ID（\`tr-地区-区分-番号\`、例：\`tr-D13-2-0\`）はどの箱庭（セーブ）でも同じ**。絵はこの ID で割り当てる。
- 名前・ランクは箱庭ごとに変わるので、**絵には入れない**（ランクは画面の枠の色とバッジで出す。\`20\` と同じ）。
- 男女は ID で決まり、名前の「名」も男女に合わせて選ばれる（絵と名前が食い違わない）。
- 見た目（年代・体格・肌・髪型・髪の色・顔の特徴・表情・メガネ・帽子・小物・ジャケットの着こなしとラインの色）は ID から決める。**男女・年代・髪型・髪の色・顔の特徴の組み合わせが同じ人はいない**。
  - 強豪ほどベテラン（年代が上）が多く、弱小ほど若手が多い。
  - 地方の気候（北国＝ノルミチア、南国＝シコルテ・ツクシオン、ほかは温帯）で、肌の色や小物（マフラー・ニット帽／麦わら帽子・リストバンドなど）を少し寄せる。
- 服装は \`20\` のトレーナーと同じ**青いトレーニングジャケット**にそろえ、牧場ごとの違いはジャケットのラインの色と着こなしで出す。

## 2. 画像の決まり

| 項目 | 値 |
|---|---|
| サイズ | **768×1024 px**（縦長 3:4） |
| 形式 | PNG・**背景透過** |
| 保存名 | **\`{ID}.png\`**（各プロンプトの見出しのとおり。例：\`tr-D13-2-0.png\`） |
| 置き場所 | \`public/assets/trainers/\`（例：\`public/assets/trainers/tr-D13-2-0.png\`） |
| 構図 | 腰から上。体は少し左向き、顔はこちら。頭のてっぺんは上から約8%、頭の高さは画面の約22%（\`20\` と同じ） |
| 絵柄 | 明るいアニメ調のモバイルゲームのキャラクター。太めの濃い茶色の輪郭線（\`20\` と同じ） |
| 文字 | 入れない |

ゲームでは \`20\` の立ち絵と同じく、横20〜80%・縦3〜58%（胸から上）を切り抜き、ランクの色の枠に入れて出す。

## 3. 使い方

1. 地方ごとのファイルを開き、1人ずつ枠の中をまるごとコピーして画像生成AIに貼り付ける。
2. 絵柄をそろえたいときは、\`20\` で作った絵（例：\`public/assets/staff/trainer_m01.png\`）を**絵柄の見本として添付**する。プロンプトに「見本の人物には似せない」と書いてあるので、顔は一人ずつ変わる。
3. できた絵を保存名のとおり \`public/assets/trainers/\` に置く。**置いた分からすぐ使われる**。まだ無い人は、今までどおり共通の立ち絵（\`20\`）→ シルエットの順で代わりに出る。
4. 背景が白で出てきたときは、そのまま置いてよい（あとで透過に直せる）。
5. まとめて流すときは \`prompts.jsonl\`（1行1人：\`file\`・\`id\`・\`prompt\`）、一覧で確かめるときは \`list.csv\` を使う。

## 4. 地方ごとのファイル

| 地方 | 気候 | 人数 | ファイル |
|---|---|---|---|
${counts.map((c) => `| ${c.name} | ${c.climate} | ${c.n}人 | [${c.file}](${encodeURI(c.file)}) |`).join('\n')}
| **合計** | | **${trainers.length}人** | |

## 5. 例（${trainers[0]!.id}.png）

${lookLines(sample)
  .map((x) => `- ${x}`)
  .join('\n')}
`;
fs.writeFileSync(path.join(OUT, 'README.md'), readme);

console.log(`${trainers.length}人分のプロンプトを ${path.relative(ROOT, OUT)} に書き出しました`);
