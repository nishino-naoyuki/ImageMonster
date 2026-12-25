import { useMemo, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { cpuPedigree, cpuToMonster, pedigreeLookup } from '../../app/breeding.ts';
import type { Snap } from '../../core/game/dayProcessor.ts';
import { commonAncestorIds } from '../../core/genetics/commonAncestors.ts';
import type { CpuMonster } from '../../core/game/state.ts';
import type { AppMasters } from '../masterLoader.ts';
import { Tabs } from './GameUi.tsx';
import { PedigreeHalf, PedigreeShowToggle, type PedigreeShow } from './PedigreeTree.tsx';

type CpuTab = 'stats' | 'pedigree';

/**
 * 他牧場のモンスターの小窓（記録室のランキング・トレーナー一覧から開く）の「能力・技」「血統表」タブ（2026-12-21 ユーザー指示）。
 * 血統表は自牧場の詳細画面と同じ形（父の側・母の側、4代前まで、名前／種族の切り替え）。
 * CPU 牧場の種付けで生まれた子は本当の両親と祖先、親を持たない古い CPU は種モンスターと同じ擬似血統（breeding.ts の cpuPedigree）
 */
export function CpuMonsterTabs(props: { c: CpuMonster; snapshot: Snap; masters: AppMasters; children: ComponentChildren }) {
  const { c, snapshot: s, masters } = props;
  const [tab, setTab] = useState<CpuTab>('stats');
  const [show, setShow] = useState<PedigreeShow>('name');
  const ped = useMemo(() => {
    const p = cpuPedigree(cpuToMonster(c, s, masters), s, masters);
    const lookup = pedigreeLookup(s, [p.monster], p.ancestors);
    const crossIds = commonAncestorIds(p.monster, lookup);
    return { monster: p.monster, lookup, crossIds };
  }, [c.id, s.progress.cpu, s.progress.cpuAncestors]);
  return (
    <div class="g-cpu-tabs">
      <div class="g-tabs-row">
        <Tabs<CpuTab>
          tabs={[
            ['stats', '能力・技'],
            ['pedigree', '血統表']
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === 'pedigree' && ped.crossIds.size > 0 && (
          <span class="g-muted g-ped-legend">
            <b class="g-ped-legend-cross">赤い文字</b>：父の側と母の側の両方に出てくる祖先（インブリード）
          </span>
        )}
        {tab === 'pedigree' && <PedigreeShowToggle value={show} onChange={setShow} />}
      </div>
      {tab === 'stats' && props.children}
      {tab === 'pedigree' && (
        <div class="g-panel g-ped-view is-fit g-cpu-ped">
          <section class="g-ped-half is-full">
            <PedigreeHalf rootId={ped.monster.sireId} lookup={ped.lookup} masters={masters} withRoot={{ label: '父', side: 'sire' }} labelPrefix="父" crossIds={ped.crossIds} show={show} depth={3} />
          </section>
          <section class="g-ped-half is-full">
            <PedigreeHalf rootId={ped.monster.damId} lookup={ped.lookup} masters={masters} withRoot={{ label: '母', side: 'dam' }} labelPrefix="母" crossIds={ped.crossIds} show={show} depth={3} />
          </section>
        </div>
      )}
    </div>
  );
}
