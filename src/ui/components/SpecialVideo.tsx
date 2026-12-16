import { useEffect, useRef } from 'preact/hooks';
import { specialVideoUrl, type SpecialVideoKey, type VideoCaption } from '../specialVideo.ts';
import '../styles/special-video.css';

/** 再生が始まらないときに諦めるまでの時間（読み込みが遅い・自動再生が止められたとき） */
const START_TIMEOUT_MS = 5000;
/** 動画がどれだけ長くても、ここで打ち切る（いちばん長い動画は11秒） */
const MAX_MS = 16000;

/**
 * 特殊演出動画（docs/design/24）を画面いっぱいに流す。
 * 動画は縦長（9:16）、ゲーム画面は横長（16:9）なので、中央に縦長で出し、左右は同じ動画をぼかして埋める。
 * タップで飛ばせる。終わる・飛ばす・読み込めない、のどれでも onDone を1回だけ呼ぶ。
 * caption があれば、動画の上に文字を重ねる（開会式・決勝前・優勝。2026-12-14）。
 */
export function SpecialVideo(props: { videoKey: SpecialVideoKey; caption?: VideoCaption | null; onDone: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const blurRef = useRef<HTMLCanvasElement>(null);
  const doneRef = useRef(false);
  const onDoneRef = useRef(props.onDone);
  onDoneRef.current = props.onDone;

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    videoRef.current?.pause();
    onDoneRef.current();
  };

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let started = false;
    let raf = 0;
    const startTimer = window.setTimeout(() => !started && finish(), START_TIMEOUT_MS);
    const maxTimer = window.setTimeout(finish, MAX_MS);
    // 左右のぼかしは、動画を小さなキャンバスに写して引き伸ばす（2本目の動画を再生するより軽い）
    const ctx = blurRef.current?.getContext('2d') ?? null;
    const draw = () => {
      if (ctx && v.readyState >= 2) ctx.drawImage(v, 0, 0, ctx.canvas.width, ctx.canvas.height);
      raf = requestAnimationFrame(draw);
    };
    // autoPlay で effect より先に再生が始まることがあるので、描く処理は最初から回しておく
    raf = requestAnimationFrame(draw);
    const onPlaying = () => {
      started = true;
    };
    v.addEventListener('playing', onPlaying);
    if (!v.paused) started = true;
    v.play()?.catch(() => finish());
    return () => {
      clearTimeout(startTimer);
      clearTimeout(maxTimer);
      cancelAnimationFrame(raf);
      v.removeEventListener('playing', onPlaying);
    };
  }, [props.videoKey]);

  return (
    <div class="sv-root" onClick={finish}>
      <canvas ref={blurRef} class="sv-blur" width={16} height={9} />
      <video
        ref={videoRef}
        class="sv-video"
        src={specialVideoUrl(props.videoKey)}
        muted
        playsInline
        autoPlay
        preload="auto"
        disablePictureInPicture
        onEnded={finish}
        onError={finish}
      />
      {props.caption && <Caption caption={props.caption} />}
      <div class="sv-skip">タップでスキップ ▶▶</div>
    </div>
  );
}

/** 1字ずつ順に出すため、字ごとに番号（--i）を付ける */
function Chars(props: { text: string; class?: string }) {
  return (
    <span class={props.class}>
      {Array.from(props.text).map((c, i) => (
        <span key={i} class="sv-ch" style={{ ['--i' as string]: i }}>
          {c}
        </span>
      ))}
    </span>
  );
}

function Caption(props: { caption: VideoCaption }) {
  const c = props.caption;
  if (c.kind === 'opening') {
    return (
      <div class={`sv-cap sv-opening is-${c.style}`}>
        <Chars text={c.text} class="sv-opening-text" />
      </div>
    );
  }
  if (c.kind === 'final') {
    return (
      <div class={`sv-cap sv-final is-${c.tier}`}>
        <div class="sv-final-title">
          <span>{c.title}</span>
        </div>
        <div class="sv-final-main">
          <Chars text="決勝戦" />
          <i class="sv-shine" />
        </div>
        <i class="sv-final-ring" />
      </div>
    );
  }
  return (
    <div class={`sv-cap sv-victory is-${c.tier}`}>
      <div class="sv-victory-main">
        <Chars text="祝" class="sv-victory-iwai" />
        <Chars text="優勝" />
        <i class="sv-shine" />
      </div>
      <Chars text="おめでとう！" class="sv-victory-congrats" />
      <div class="sv-victory-sub">
        <div class="sv-victory-plate">
          <span class="sv-victory-tname">{c.title}</span>
          <span class="sv-victory-seal">制覇</span>
        </div>
        {c.name && (
          <div class="sv-victory-name">
            <b>{c.name}</b>
            <span>が頂点に立った！</span>
          </div>
        )}
      </div>
      <div class="sv-victory-sparkles">
        {Array.from({ length: 14 }, (_, i) => (
          <i key={i} style={{ left: `${8 + ((i * 53) % 84)}%`, top: `${6 + ((i * 37) % 40)}%`, animationDelay: `${1.6 + (i % 7) * 0.35}s` }} />
        ))}
      </div>
    </div>
  );
}
