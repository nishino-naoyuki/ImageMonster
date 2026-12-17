import { useEffect, useState } from 'preact/hooks';
import { isSoundOn, onSoundToggle, playSe, setSoundOn } from '../sound.ts';

/** 効果音のオン・オフ（画面上の帯に置く。2026-12-17） */
export function SoundToggle(props: { class?: string }) {
  const [on, setOn] = useState(isSoundOn());
  useEffect(() => onSoundToggle(setOn), []);
  return (
    <button
      type="button"
      class={props.class ?? 'g-chip g-sound-toggle'}
      data-se="none"
      title={on ? '効果音：オン（押すと消す）' : '効果音：オフ（押すと鳴らす）'}
      aria-pressed={on}
      style={{ cursor: 'pointer', font: 'inherit', color: 'inherit', opacity: on ? 1 : 0.6 }}
      onClick={() => {
        setSoundOn(!on);
        if (!on) playSe('select');
      }}
    >
      {on ? '🔊 音' : '🔇 音'}
    </button>
  );
}
