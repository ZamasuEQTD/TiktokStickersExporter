import { setElementSvg, SVG_CLOSE } from './icons';

export interface CloseButtonOptions {
  title?: string;
  top: string;
  right: string;
  size: string;
  zIndex?: string;
  onClick: () => void;
}

export function createCloseButton(options: CloseButtonOptions): HTMLButtonElement {
  const { title, top, right, size, zIndex = '1000', onClick } = options;
  const btnX = document.createElement('button');
  if (title) {
    btnX.title = title;
  }
  setElementSvg(btnX, SVG_CLOSE);
  btnX.style.position = 'absolute';
  btnX.style.top = top;
  btnX.style.right = right;
  btnX.style.width = size;
  btnX.style.height = size;
  btnX.style.display = 'flex';
  btnX.style.alignItems = 'center';
  btnX.style.justifyContent = 'center';
  btnX.style.backgroundColor = 'rgba(255, 255, 255, 0.12)';
  btnX.style.borderRadius = '50%';
  btnX.style.border = 'none';
  btnX.style.color = '#ffffff';
  btnX.style.cursor = 'pointer';
  btnX.style.zIndex = zIndex;
  btnX.style.transition = 'background-color 0.2s, transform 0.2s';

  btnX.addEventListener('mouseenter', () => {
    btnX.style.backgroundColor = 'rgba(254, 44, 85, 0.9)';
    btnX.style.transform = 'scale(1.1)';
  });
  btnX.addEventListener('mouseleave', () => {
    btnX.style.backgroundColor = 'rgba(255, 255, 255, 0.12)';
    btnX.style.transform = 'scale(1)';
  });
  btnX.onclick = onClick;
  return btnX;
}

export interface DragHandleOptions {
  width: string;
  backgroundColor: string;
  margin: string;
}

export function applyFixedViewportOverlay(el: HTMLElement): void {
  el.style.position = 'fixed';
  el.style.top = '0';
  el.style.right = '0';
  el.style.bottom = '0';
  el.style.left = '0';
  el.style.width = 'auto';
  el.style.height = 'auto';
}

export function createDragHandle(options: DragHandleOptions): HTMLDivElement {
  const handle = document.createElement('div');
  handle.style.width = options.width;
  handle.style.height = '4px';
  handle.style.borderRadius = '2px';
  handle.style.backgroundColor = options.backgroundColor;
  handle.style.margin = options.margin;
  return handle;
}
