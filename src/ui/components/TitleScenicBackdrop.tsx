import titleBgUrl from '../assets/title_bg.jpg';

/**
 * タイトル画面専用のフルブリード（1280×720）キービジュアル背景。
 * アメリカンポップ風セルルック3Dの1枚絵を全面表示する。
 */
export function TitleScenicBackdrop() {
  return (
    <div class="title-backdrop-layer" aria-hidden="true">
      <img
        src={titleBgUrl}
        alt=""
        class="title-backdrop-image"
        decoding="async"
      />
      <div class="title-backdrop-vignette" />
    </div>
  );
}
