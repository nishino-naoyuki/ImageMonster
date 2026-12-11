import { useEffect, useRef } from 'preact/hooks';

const LOGO_URL = '/assets/logo.png';

export interface DrawerAction {
  id: string;
  label: string;
  disabled?: boolean;
  onSelect: () => void;
}

/**
 * モーダル `<dialog>` ＋ スクロールスナップによるナビゲーションドロワー（modern-web-guidance: navigation-drawer 準拠）。
 */
export function NavDrawer(props: {
  open: boolean;
  onClose: () => void;
  triggerRef: { current: HTMLButtonElement | null };
  worldLabel?: string;
  actions: DrawerAction[];
}) {
  const { open, onClose, triggerRef, worldLabel, actions } = props;
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);

  const closeAnimated = () => {
    const scroller = scrollerRef.current;
    if (!scroller) {
      dialogRef.current?.close();
      onClose();
      return;
    }
    scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    const scroller = scrollerRef.current;
    const sheet = sheetRef.current;
    if (!dialog || !scroller || !sheet) return;

    const threshold = 1 / Math.max(1, window.innerWidth);
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        if (entry.intersectionRatio < threshold && dialog.open) {
          dialog.close();
          triggerRef.current?.setAttribute('aria-expanded', 'false');
          onClose();
        }
        if (entry.intersectionRatio === 1) {
          triggerRef.current?.setAttribute('aria-expanded', 'true');
        }
      },
      { root: dialog, threshold: [threshold, 1] }
    );
    observer.observe(sheet);

    let fallbackCleanup: (() => void) | undefined;
    if (!CSS.supports('animation-timeline: scroll()')) {
      const onScroll = () => {
        const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / Math.max(1, sheet.offsetWidth)));
        dialog.style.setProperty('--drawer-backdrop', String(ratio));
      };
      scroller.addEventListener('scroll', onScroll);
      fallbackCleanup = () => scroller.removeEventListener('scroll', onScroll);
    }

    return () => {
      observer.disconnect();
      fallbackCleanup?.();
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    const scroller = scrollerRef.current;
    if (!dialog || !scroller) return;

    if (open && !dialog.open) {
      dialog.showModal();
      if (!CSS.supports('scroll-initial-target', 'nearest')) {
        scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' as ScrollBehavior });
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            scroller.scrollTo({ left: 0, behavior: 'auto' });
          });
        });
      } else {
        scroller.scrollTo({ left: 0, behavior: 'auto' });
      }
    } else if (!open && dialog.open) {
      closeAnimated();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      id="imamon-nav-drawer"
      class="Drawer"
      aria-label="ゲームメニュー"
      onClick={(e) => {
        if (sheetRef.current && !sheetRef.current.contains(e.target as Node)) {
          closeAnimated();
        }
      }}
      onCancel={(e) => {
        if (e.cancelable) {
          e.preventDefault();
          closeAnimated();
        }
      }}
    >
      <div ref={scrollerRef} class="Drawer-scroller">
        <nav ref={sheetRef} class="Drawer-sheet" aria-label="メニュー項目">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
            <div>
              <img src={LOGO_URL} alt="IMAMON" class="drawer-logo-img" />
              {worldLabel && (
                <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--ink-muted)', marginTop: '4px' }}>
                  {worldLabel}
                </div>
              )}
            </div>
            <button
              type="button"
              class="pop-btn is-sm"
              aria-label="メニューを閉じる"
              autoFocus
              onClick={closeAnimated}
            >
              ✕
            </button>
          </div>

          <ul class="drawer-nav-list">
            {actions.map((act) => (
              <li key={act.id}>
                <button
                  type="button"
                  class="pop-btn is-full"
                  style={{ justifyContent: 'flex-start' }}
                  disabled={act.disabled}
                  onClick={() => {
                    closeAnimated();
                    act.onSelect();
                  }}
                >
                  {act.label}
                </button>
              </li>
            ))}
            <li>
              <a
                href="/debug.html"
                class="pop-btn is-full"
                style={{ justifyContent: 'flex-start', textDecoration: 'none' }}
              >
                🔧 デバッグシミュレーター（開発用）
              </a>
            </li>
          </ul>
        </nav>
      </div>
    </dialog>
  );
}
