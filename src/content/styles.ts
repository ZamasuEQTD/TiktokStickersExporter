import { ELEMENT_IDS, TIKTOK_SELECTORS } from './selectors';

export const ensureModalAnimationsStyle = (): void => {
  if (typeof document === 'undefined') return;
  if (!document.getElementById(ELEMENT_IDS.modalAnimationsStyle)) {
    const animStyle = document.createElement('style');
    animStyle.id = ELEMENT_IDS.modalAnimationsStyle;
    animStyle.textContent = `
      @keyframes ttSlideUp {
        from { transform: translateY(100%); }
        to { transform: translateY(0); }
      }
      @keyframes ttDateFlash {
        0% { background-color: rgba(254, 44, 85, 0.28); }
        100% { background-color: transparent; }
      }
      .tt-review-checkbox {
        appearance: none;
        -webkit-appearance: none;
        width: 15px;
        height: 15px;
        border-radius: 4px;
        border: none;
        background-color: rgba(255, 255, 255, 0.12);
        cursor: pointer;
        position: relative;
        transition: background-color 0.15s ease;
        flex-shrink: 0;
        margin: 0;
      }
      .tt-review-checkbox:checked {
        background-color: #fe2c55;
      }
      .tt-review-checkbox:checked::after {
        content: '';
        position: absolute;
        left: 4.5px;
        top: 1.5px;
        width: 4px;
        height: 8px;
        border: solid #ffffff;
        border-width: 0 2px 2px 0;
        transform: rotate(45deg);
      }
      .tt-settings-select,
      .tt-settings-input {
        width: 100%;
        height: 36px;
        padding: 0 11px;
        border-radius: 8px;
        border: none;
        background-color: rgba(255, 255, 255, 0.07);
        color: #ffffff;
        font-size: 13px;
        font-weight: 500;
        outline: none;
        box-sizing: border-box;
        transition: background-color 0.15s ease;
      }
      .tt-settings-select {
        cursor: pointer;
      }
      .tt-settings-select:hover,
      .tt-settings-input:hover {
        background-color: rgba(255, 255, 255, 0.1);
      }
      .tt-settings-select:focus,
      .tt-settings-input:focus {
        background-color: rgba(255, 255, 255, 0.12);
      }
      .tt-settings-select option {
        background-color: #252525;
        color: #ffffff;
      }
      .tt-settings-input::-webkit-inner-spin-button,
      .tt-settings-input::-webkit-outer-spin-button {
        -webkit-appearance: none;
        margin: 0;
      }
      .tt-settings-input[type="number"] {
        -moz-appearance: textfield;
        padding-right: 26px;
      }
      .tt-date-jump-highlight {
        border-radius: 8px;
        animation: ttDateFlash 1.2s ease-out;
      }
      .tt-cal-day-active {
        transition: background-color 0.14s, border-color 0.14s, transform 0.12s;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-cal-day-active:not([data-selected="all"]):hover {
          background-color: rgba(254, 44, 85, 0.22) !important;
          border-color: #fe2c55 !important;
          transform: scale(1.06);
        }
        .tt-cal-day-active[data-selected="all"]:hover {
          filter: brightness(1.1);
          transform: scale(1.06);
        }
      }
      .tt-date-accordion-trigger {
        cursor: default;
        user-select: none;
        border-radius: 8px;
        padding: 4px 0;
      }
      .tt-accordion-chevron {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: rgba(255, 255, 255, 0.65);
        transition: transform 0.18s ease, color 0.15s ease;
        flex-shrink: 0;
      }
      .tt-accordion-chevron[data-expanded="true"] {
        transform: rotate(90deg);
        color: #ffffff;
      }
      .tt-sticker-grid-item {
        aspect-ratio: 1 / 1;
        border-radius: 8px;
        background-color: transparent;
        transition: transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .tt-grid-edit-btn {
        position: absolute;
        right: 5px;
        bottom: 5px;
        width: 24px;
        height: 24px;
        padding: 0;
        border: 1px solid rgba(255, 255, 255, 0.22);
        border-radius: 7px;
        background-color: rgba(18, 18, 22, 0.86);
        color: #ffffff;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        opacity: 0;
        z-index: 6;
        transition: opacity 0.14s ease, background-color 0.14s ease, border-color 0.14s ease, transform 0.12s ease;
      }
      .tt-sticker-grid-item:hover .tt-grid-edit-btn,
      .tt-grid-edit-btn:focus-visible {
        opacity: 1;
      }
      .tt-grid-edit-btn:hover {
        background-color: #fe2c55;
        border-color: #fe2c55;
        transform: scale(1.06);
      }
      .tt-grid-edit-btn:active {
        transform: scale(0.94);
      }
      .tt-media-type-filter {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 3px;
        border-radius: 8px;
        background-color: rgba(255, 255, 255, 0.07);
        border: none;
        flex-shrink: 0;
        user-select: none;
      }
      .tt-media-type-filter-btn {
        height: 28px;
        padding: 0 11px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: rgba(255, 255, 255, 0.65);
        font-size: 12px;
        font-weight: 600;
        font-family: inherit;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .tt-media-type-filter-btn:hover:not([data-active="true"]) {
        color: #ffffff;
        background-color: rgba(255, 255, 255, 0.08);
      }
      .tt-media-type-filter-btn[data-active="true"] {
        background-color: #fe2c55;
        color: #ffffff;
        font-weight: 700;
      }
      .tt-sticker-grid-item.tt-sticker-expired {
        overflow: hidden;
        background-color: #1b1b1b;
      }
      .tt-sticker-grid-item.tt-sticker-expired::after {
        content: '';
        position: absolute;
        inset: 0;
        border: 1px dashed rgba(255, 255, 255, 0.26);
        border-radius: inherit;
        pointer-events: none;
        z-index: 3;
        box-sizing: border-box;
        transition: border-color 0.16s ease;
      }
      .tt-sticker-grid-item.tt-sticker-deleted {
        overflow: hidden;
        background-color: #181818;
      }
      .tt-sticker-grid-item.tt-sticker-cached-rescued {
        overflow: hidden;
      }
      .tt-sticker-grid-item.tt-sticker-deleted::after {
        content: '';
        position: absolute;
        inset: 0;
        border: 1px solid rgba(255, 255, 255, 0.10);
        border-radius: inherit;
        pointer-events: none;
        z-index: 3;
        box-sizing: border-box;
        transition: border-color 0.16s ease;
      }
      .tt-sticker-expired-badge,
      .tt-sticker-deleted-badge,
      .tt-sticker-cached-badge {
        position: absolute;
        top: 4px;
        width: 19px;
        height: 19px;
        border-radius: 50%;
        background-color: rgba(18, 18, 18, 0.8);
        border: 1px solid rgba(255, 255, 255, 0.14);
        display: flex;
        align-items: center;
        justify-content: center;
        pointer-events: none;
        z-index: 4;
        box-sizing: border-box;
        backdrop-filter: blur(4px);
      }
      .tt-sticker-expired-badge,
      .tt-sticker-deleted-badge {
        right: 4px;
      }
      .tt-sticker-cached-badge {
        left: 4px;
        color: #2ed573;
      }
      .tt-sticker-expired-badge {
        color: #f5a623;
      }
      .tt-sticker-deleted-badge {
        color: #ff5c77;
      }
      .tt-day-expired-pill,
      .tt-day-deleted-pill {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        font-size: 11px;
        font-weight: 600;
        padding: 2px 7px;
        border-radius: 12px;
        line-height: 1.25;
        flex-shrink: 0;
        background-color: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.1);
      }
      .tt-day-expired-pill {
        color: #f5a623;
      }
      .tt-day-deleted-pill {
        color: #ff5c77;
      }
      .tt-expired-preview-strip {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-wrap: wrap;
        gap: 8px;
        margin: 0 auto 14px auto;
      }
      .tt-expired-preview-tile {
        position: relative;
        width: 54px;
        height: 54px;
        border-radius: 9px;
        overflow: hidden;
        background-color: #242424;
        border: 1px dashed rgba(255, 255, 255, 0.24);
        box-sizing: border-box;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .tt-expired-preview-tile.tt-preview-single {
        width: 64px;
        height: 64px;
        border-radius: 11px;
      }
      .tt-expired-preview-tile.tt-preview-deleted {
        border-style: solid;
        border-color: rgba(255, 255, 255, 0.12);
      }
      .tt-expired-preview-tile img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
        filter: grayscale(100%);
        opacity: 0.72;
      }
      .tt-expired-preview-count-tile {
        position: relative;
        width: 58px;
        height: 58px;
        border-radius: 10px;
        background-color: rgba(255, 255, 255, 0.05);
        border: 1px dashed rgba(255, 255, 255, 0.24);
        box-sizing: border-box;
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 3px;
      }
      .tt-expired-preview-count-tile.tt-preview-deleted {
        border-style: solid;
        border-color: rgba(255, 255, 255, 0.12);
      }
      .tt-expired-preview-count-tile.tt-preview-compact {
        width: 54px;
        height: 54px;
        border-radius: 9px;
      }
      .tt-expired-preview-count-num {
        font-size: 15px;
        font-weight: 700;
        line-height: 1;
      }
      .tt-expired-preview-mini-badge {
        position: absolute;
        top: 3px;
        right: 3px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background-color: rgba(18, 18, 18, 0.84);
        border: 1px solid rgba(255, 255, 255, 0.14);
        display: flex;
        align-items: center;
        justify-content: center;
        pointer-events: none;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-sticker-grid-item:hover {
          transform: scale(1.08);
          z-index: 20;
        }
        .tt-sticker-grid-item.tt-sticker-expired:hover {
          transform: scale(1.04);
        }
        .tt-sticker-grid-item.tt-sticker-expired:hover::after {
          border-color: rgba(255, 255, 255, 0.46);
        }
        .tt-sticker-grid-item.tt-sticker-deleted:hover {
          transform: scale(1.02);
        }
        .tt-sticker-grid-item.tt-sticker-deleted:hover::after {
          border-color: rgba(255, 255, 255, 0.22);
        }
      }
      .tt-sidebar-history-btn {
        display: inline-flex !important;
        align-items: center !important;
        border: none !important;
        border-radius: 8px !important;
        background: transparent !important;
        color: rgba(255, 255, 255, 0.92) !important;
        cursor: pointer !important;
        box-sizing: border-box !important;
        font-family: inherit !important;
        font-size: 16px !important;
        font-weight: 600 !important;
        line-height: 1.2 !important;
        opacity: 1 !important;
        visibility: visible !important;
        transition: background-color 0.16s ease, color 0.16s ease, transform 0.14s ease !important;
        outline: none !important;
      }
      .tt-sidebar-history-btn[data-theme="light"] {
        color: rgba(22, 24, 35, 0.9) !important;
      }
      .tt-sidebar-history-icon {
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        width: 24px !important;
        height: 24px !important;
        flex-shrink: 0 !important;
        color: inherit !important;
      }
      .tt-sidebar-history-icon svg {
        display: block !important;
        width: 24px !important;
        height: 24px !important;
        stroke: currentColor !important;
        fill: none !important;
      }
      .tt-sidebar-history-label {
        white-space: nowrap !important;
        overflow: hidden !important;
        text-overflow: ellipsis !important;
        color: inherit !important;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-sidebar-history-btn:hover {
          background-color: rgba(255, 255, 255, 0.08) !important;
          color: #ffffff !important;
        }
        .tt-sidebar-history-btn[data-theme="light"]:hover {
          background-color: rgba(22, 24, 35, 0.06) !important;
          color: #161823 !important;
        }
        .tt-sidebar-history-btn:hover .tt-sticky-peel {
          stroke: #fe2c55 !important;
        }
      }
      .tt-sidebar-history-btn[data-active="true"] {
        color: #fe2c55 !important;
      }
      .tt-sidebar-history-btn[data-active="true"] .tt-sticky-peel {
        stroke: #25f4ee !important;
      }
      .tt-sidebar-history-tooltip {
        background-color: #252525;
        color: #ffffff;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 8px;
        padding: 6px 10px;
        font-family: sans-serif;
        font-size: 12px;
        font-weight: 600;
        white-space: nowrap;
        box-shadow: none;
      }
      .tt-mobile-history-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 34px;
        height: 34px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        background-color: rgba(255, 255, 255, 0.08);
        color: #ffffff;
        cursor: pointer;
        padding: 0;
        flex-shrink: 0;
        transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
      }
      .tt-mobile-history-btn[data-active="true"] {
        color: #fe2c55;
        border-color: rgba(254, 44, 85, 0.65);
        background-color: rgba(254, 44, 85, 0.16);
      }
      .tt-mobile-history-btn[data-active="true"] .tt-sticky-peel {
        stroke: #25f4ee;
      }
      .tt-video-clip-action-btn {
        position: relative;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 4px;
        background: transparent;
        border: none;
        padding: 0;
        margin: 2px 0 0 0;
        cursor: pointer;
        color: rgba(255, 255, 255, 0.92);
        font-family: inherit;
        outline: none;
        transition: transform 0.14s ease, color 0.14s ease;
      }
      .tt-video-clip-action-btn[data-layout="horizontal"] {
        flex-direction: row;
        gap: 6px;
        margin: 0 0 0 8px;
      }
      .tt-video-clip-action-btn[data-layout="browse-inline"] {
        flex-direction: row;
        align-items: center;
        justify-content: center;
        gap: 5px;
        align-self: stretch;
        padding: 0 12px;
        margin: 0;
        border: none;
        border-left: 1px solid rgba(255, 255, 255, 0.12);
        background: transparent;
        color: #ffffff;
        font-size: 13px;
        font-weight: 700;
        white-space: nowrap;
        flex-shrink: 0;
        cursor: pointer;
        transition: background-color 0.16s ease, color 0.16s ease;
      }
      .tt-video-clip-action-btn[data-layout="browse-inline"][data-theme="light"] {
        border-left-color: rgba(22, 24, 35, 0.12);
        color: #161823;
      }
      .tt-video-clip-action-btn[data-layout="browse-inline"] .tt-video-clip-label {
        font-size: 13px;
        font-weight: 700;
        color: inherit;
      }
      .tt-video-clip-action-btn[data-layout="browse-inline"]:hover {
        background-color: rgba(254, 44, 85, 0.14);
        color: #fe2c55;
      }
      .tt-new-feature-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 1px 6px;
        border-radius: 999px;
        background-color: #fe2c55;
        color: #ffffff;
        font-size: 9px;
        font-weight: 800;
        letter-spacing: 0.4px;
        line-height: 14px;
        text-transform: uppercase;
        pointer-events: none;
        flex-shrink: 0;
      }
      .tt-video-clip-action-btn[data-layout="vertical"] .tt-new-feature-badge {
        position: absolute;
        top: -5px;
        right: -10px;
        z-index: 2;
      }
      .tt-video-clip-action-btn[data-theme="light"] {
        color: rgba(22, 24, 35, 0.88);
      }
      .tt-video-clip-circle {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 50%;
        background-color: rgba(255, 255, 255, 0.12);
        color: #ffffff;
        transition: background-color 0.16s ease, color 0.16s ease, transform 0.14s ease;
        flex-shrink: 0;
      }
      .tt-video-clip-action-btn[data-bare="true"] .tt-video-clip-circle {
        background-color: transparent !important;
        border-radius: 0;
      }
      .tt-video-clip-action-btn[data-theme="light"] .tt-video-clip-circle {
        background-color: rgba(22, 24, 35, 0.06);
        color: #161823;
      }
      .tt-video-clip-label {
        font-size: 12px;
        font-weight: 700;
        line-height: 16px;
        letter-spacing: 0.01em;
        white-space: nowrap;
        color: rgba(255, 255, 255, 0.85);
      }
      .tt-video-clip-action-btn[data-theme="light"] .tt-video-clip-label {
        color: rgba(22, 24, 35, 0.78);
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-video-clip-action-btn[data-bare="false"]:hover .tt-video-clip-circle {
          background-color: #fe2c55;
          color: #ffffff;
          transform: scale(1.06);
        }
        .tt-video-clip-action-btn[data-bare="true"]:hover .tt-video-clip-circle {
          color: #fe2c55;
          transform: scale(1.08);
        }
        .tt-video-clip-action-btn:hover .tt-video-clip-label {
          color: #fe2c55;
        }
      }
      .tt-video-clip-action-btn:active .tt-video-clip-circle {
        transform: scale(0.94);
      }
      .tt-clip-timeline-track {
        position: relative;
        height: 24px;
        user-select: none;
        touch-action: none;
        cursor: pointer;
      }
      .tt-clip-timeline-rail {
        position: absolute;
        left: 0;
        right: 0;
        top: 50%;
        height: 4px;
        transform: translateY(-50%);
        border-radius: 999px;
        background-color: rgba(255, 255, 255, 0.24);
        pointer-events: none;
      }
      .tt-clip-timeline-selection {
        position: absolute;
        top: 50%;
        height: 4px;
        transform: translateY(-50%);
        border-radius: 999px;
        background-color: #fe2c55;
        pointer-events: none;
      }
      .tt-clip-segments-layer {
        position: absolute;
        left: 0;
        right: 0;
        top: 50%;
        height: 16px;
        transform: translateY(-50%);
        pointer-events: none;
        z-index: 2;
      }
      .tt-clip-segment-block {
        position: absolute;
        top: 0;
        height: 16px;
        border-radius: 4px;
        background-color: rgba(254, 44, 85, 0.88);
        border: 1px solid rgba(255, 255, 255, 0.18);
        color: #ffffff;
        font-size: 9px;
        font-weight: 700;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: visible;
        cursor: pointer;
        pointer-events: auto;
        box-sizing: border-box;
        transition: background-color 0.12s ease, border-color 0.12s ease;
      }
      .tt-clip-segment-block:hover {
        background-color: #fe2c55;
        border-color: rgba(255, 255, 255, 0.55);
      }
      .tt-clip-segment-block[data-selected="true"] {
        background-color: #fe2c55;
        border-color: #ffffff;
      }
      .tt-clip-seg-edge {
        position: absolute;
        top: 50%;
        width: 10px;
        height: 26px;
        transform: translateY(-50%);
        cursor: ew-resize;
        z-index: 4;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .tt-clip-seg-edge::after {
        content: '';
        width: 4px;
        height: 22px;
        border-radius: 999px;
        background-color: #ffffff;
        transition: background-color 0.12s ease, transform 0.12s ease;
      }
      .tt-clip-seg-edge-l {
        left: -5px;
      }
      .tt-clip-seg-edge-r {
        right: -5px;
      }
      .tt-clip-seg-edge:hover::after {
        background-color: #25f4ee;
        transform: scaleX(1.25);
      }
      .tt-clip-segment-chip-del {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 14px;
        height: 14px;
        margin-left: 2px;
        border-radius: 999px;
        border: none;
        background: rgba(255, 255, 255, 0.14);
        color: rgba(255, 255, 255, 0.85);
        font-size: 10px;
        line-height: 1;
        padding: 0;
        cursor: pointer;
      }
      .tt-clip-segment-chip-del:hover {
        background: #fe2c55;
        color: #ffffff;
      }
      .tt-clip-segments-bar {
        display: none;
        align-items: center;
        gap: 6px;
        overflow-x: auto;
        scrollbar-width: none;
      }
      .tt-clip-segments-bar::-webkit-scrollbar {
        display: none;
      }
      .tt-clip-segment-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 26px;
        padding: 0 8px 0 10px;
        border-radius: 6px;
        border: none;
        background-color: rgba(255, 255, 255, 0.08);
        color: rgba(255, 255, 255, 0.78);
        font-size: 11px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        cursor: pointer;
        flex-shrink: 0;
        user-select: none;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .tt-clip-segment-chip:hover {
        background-color: rgba(255, 255, 255, 0.14);
        color: #ffffff;
      }
      .tt-clip-segment-chip[data-selected="true"] {
        background-color: rgba(254, 44, 85, 0.2);
        color: #ffffff;
      }
      .tt-clip-segment-clear {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-left: auto;
        height: 26px;
        padding: 0 10px;
        border-radius: 6px;
        border: none;
        background: rgba(255, 255, 255, 0.08);
        color: rgba(255, 255, 255, 0.72);
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        flex-shrink: 0;
        user-select: none;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .tt-clip-segment-clear:hover {
        background: rgba(254, 44, 85, 0.18);
        color: #fe2c55;
      }
      .tt-clip-split-group {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 2px;
        border-radius: 999px;
        background-color: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.12);
      }
      .tt-clip-split-btn {
        height: 28px;
        min-width: 28px;
        padding: 0 8px;
        border: none;
        border-radius: 999px;
        background: transparent;
        color: rgba(255, 255, 255, 0.82);
        font-size: 11px;
        font-weight: 700;
        font-family: inherit;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .tt-clip-split-btn:hover:not(:disabled) {
        background-color: rgba(255, 255, 255, 0.12);
        color: #ffffff;
      }
      .tt-clip-split-btn[data-active="true"] {
        background-color: #fe2c55;
        color: #ffffff;
      }
      .tt-clip-split-btn:disabled {
        opacity: 0.4;
        cursor: not-allowed;
      }
      .tt-clip-timeline-playhead {
        position: absolute;
        top: 50%;
        width: 2px;
        height: 14px;
        border-radius: 1px;
        background-color: #ffffff;
        pointer-events: none;
        transform: translate(-50%, -50%);
        z-index: 3;
      }
      .tt-clip-timeline-handle {
        position: absolute;
        top: 50%;
        width: 6px;
        height: 18px;
        border-radius: 3px;
        background-color: #ffffff;
        cursor: ew-resize;
        z-index: 4;
        transform: translate(-50%, -50%);
        transition: background-color 0.12s ease, transform 0.12s ease;
      }
      .tt-clip-timeline-handle::before {
        content: '';
        position: absolute;
        top: -6px;
        bottom: -6px;
        left: -9px;
        right: -9px;
      }
      .tt-clip-timeline-handle:hover,
      .tt-clip-timeline-handle[data-dragging="true"] {
        background-color: #fe2c55;
        transform: translate(-50%, -50%) scale(1.15);
      }
      .tt-clip-frame-handle {
        position: absolute;
        top: 50%;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background-color: #fe2c55;
        border: 2px solid #ffffff;
        box-sizing: border-box;
        cursor: ew-resize;
        z-index: 4;
        transform: translate(-50%, -50%);
        transition: transform 0.12s ease;
      }
      .tt-clip-frame-handle::before {
        content: '';
        position: absolute;
        top: -8px;
        bottom: -8px;
        left: -8px;
        right: -8px;
      }
      .tt-clip-frame-handle:hover,
      .tt-clip-frame-handle[data-dragging="true"] {
        transform: translate(-50%, -50%) scale(1.18);
      }
      .tt-clip-mode-switch {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 3px;
        border-radius: 999px;
        background-color: rgba(14, 14, 14, 0.72);
        backdrop-filter: blur(8px);
        border: 1px solid rgba(255, 255, 255, 0.12);
      }
      .tt-clip-mode-btn {
        border: none;
        border-radius: 999px;
        padding: 5px 11px;
        background-color: transparent;
        color: rgba(255, 255, 255, 0.74);
        font-size: 12px;
        font-weight: 500;
        line-height: 1.2;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .tt-clip-mode-btn:hover:not(:disabled):not([data-selected="true"]) {
        color: #ffffff;
        background-color: rgba(255, 255, 255, 0.1);
      }
      .tt-clip-mode-btn[data-selected="true"] {
        background-color: #fe2c55;
        color: #ffffff;
        font-weight: 700;
      }
      .tt-clip-mode-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .tt-clip-settings-pill-btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 34px;
        padding: 0 12px;
        border-radius: 999px;
        border: none;
        background-color: #fe2c55;
        color: #ffffff;
        font-size: 12px;
        font-weight: 700;
        white-space: nowrap;
        cursor: pointer;
        transition: filter 0.14s ease, transform 0.12s ease;
      }
      .tt-clip-settings-pill-btn:hover:not(:disabled) {
        filter: brightness(1.08);
      }
      .tt-clip-settings-pill-btn[data-open="true"] {
        filter: brightness(1.06);
      }
      .tt-clip-settings-pill-btn:active:not(:disabled) {
        transform: scale(0.96);
      }
      .tt-clip-settings-pill-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .tt-clip-settings-caret {
        display: inline-flex;
        opacity: 0.75;
        transition: transform 0.15s ease;
      }
      .tt-clip-settings-pill-btn[data-open="true"] .tt-clip-settings-caret {
        transform: rotate(180deg);
      }
      .tt-clip-settings-popover {
        position: absolute;
        top: calc(100% + 6px);
        right: 0;
        width: 214px;
        padding: 10px;
        border-radius: 12px;
        background-color: rgba(16, 16, 18, 0.94);
        backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.65);
        display: flex;
        flex-direction: column;
        gap: 9px;
        z-index: 20;
        box-sizing: border-box;
      }
      .tt-clip-popover-section {
        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .tt-clip-popover-label {
        font-size: 12.5px;
        font-weight: 500;
        color: rgba(255, 255, 255, 0.62);
        white-space: nowrap;
      }
      .tt-clip-preset-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .tt-clip-preset-dims {
        font-size: 11px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        color: rgba(255, 255, 255, 0.5);
      }
      .tt-clip-preset-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 6px;
      }
      .tt-clip-preset-btn {
        height: 36px;
        padding: 0;
        border-radius: 8px;
        border: none;
        background-color: rgba(255, 255, 255, 0.08);
        color: rgba(255, 255, 255, 0.8);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        user-select: none;
        transition: background-color 0.14s ease, color 0.14s ease, transform 0.12s ease;
      }
      .tt-clip-preset-btn:hover:not(:disabled):not([data-active="true"]) {
        background-color: rgba(255, 255, 255, 0.15);
        color: #ffffff;
      }
      .tt-clip-preset-btn:active:not(:disabled) {
        transform: scale(0.95);
      }
      .tt-clip-preset-btn[data-active="true"] {
        background-color: rgba(254, 44, 85, 0.18);
        color: #fe2c55;
      }
      .tt-clip-mode-tabs {
        display: grid;
        grid-template-columns: 1fr 1fr;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        user-select: none;
      }
      .tt-clip-mode-tab {
        padding: 0 0 9px;
        background: transparent;
        border: none;
        border-bottom: 2px solid transparent;
        color: rgba(255, 255, 255, 0.48);
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        transition: color 0.15s ease, border-color 0.15s ease;
      }
      .tt-clip-mode-tab:hover:not([data-selected="true"]) {
        color: rgba(255, 255, 255, 0.85);
      }
      .tt-clip-mode-tab[data-selected="true"] {
        color: #ffffff;
        border-bottom-color: #fe2c55;
      }
      .tt-clip-popover-grid {
        display: inline-grid;
        grid-auto-flow: column;
        grid-auto-columns: auto;
        gap: 2px;
        padding: 3px;
        border-radius: 8px;
        background-color: rgba(255, 255, 255, 0.06);
        user-select: none;
      }
      .tt-clip-popover-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .tt-clip-format-pill-group {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 3px;
        border-radius: 8px;
        background-color: rgba(14, 14, 14, 0.68);
        backdrop-filter: blur(8px);
        border: 1px solid rgba(255, 255, 255, 0.1);
      }
      .tt-clip-format-btn {
        border: none;
        border-radius: 6px;
        height: 28px;
        padding: 0 10px;
        background-color: transparent;
        color: rgba(255, 255, 255, 0.65);
        font-size: 12px;
        font-weight: 600;
        line-height: 1.25;
        cursor: pointer;
        white-space: nowrap;
        user-select: none;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .tt-clip-format-btn:hover:not(:disabled):not([data-selected="true"]) {
        background-color: rgba(255, 255, 255, 0.12);
        color: #ffffff;
      }
      .tt-clip-format-btn[data-selected="true"] {
        background-color: rgba(255, 255, 255, 0.16);
        color: #ffffff;
        font-weight: 700;
      }
      .tt-clip-format-btn:disabled {
        opacity: 0.38;
        cursor: not-allowed;
      }
      .tt-clip-sub-pill-btn {
        border: none;
        border-radius: 6px;
        height: 28px;
        padding: 0 10px;
        background-color: transparent;
        color: rgba(255, 255, 255, 0.65);
        font-size: 12px;
        font-weight: 600;
        line-height: 1.25;
        cursor: pointer;
        white-space: nowrap;
        user-select: none;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .tt-clip-sub-pill-btn:hover:not(:disabled):not([data-selected="true"]) {
        background-color: rgba(255, 255, 255, 0.12);
        color: #ffffff;
      }
      .tt-clip-sub-pill-btn[data-selected="true"] {
        background-color: rgba(255, 255, 255, 0.16);
        color: #ffffff;
        font-weight: 700;
      }
      .tt-clip-sub-pill-btn:disabled {
        opacity: 0.38;
        cursor: not-allowed;
      }
      .tt-clip-audio-pill {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 4px 8px 4px 10px;
        border-radius: 8px;
        background-color: rgba(14, 14, 14, 0.68);
        backdrop-filter: blur(8px);
        border: 1px solid rgba(255, 255, 255, 0.1);
      }
      .tt-clip-switch {
        position: relative;
        width: 32px;
        height: 18px;
        border-radius: 999px;
        background-color: rgba(255, 255, 255, 0.22);
        border: none;
        padding: 0;
        cursor: pointer;
        transition: background-color 0.15s ease;
        flex-shrink: 0;
      }
      .tt-clip-switch[data-checked="true"] {
        background-color: #fe2c55;
      }
      .tt-clip-switch:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .tt-clip-switch-knob {
        position: absolute;
        top: 2px;
        left: 2px;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background-color: #ffffff;
        transition: transform 0.15s ease;
      }
      .tt-clip-switch[data-checked="true"] .tt-clip-switch-knob {
        transform: translateX(14px);
      }
      .tt-clip-save-icon-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 38px;
        height: 38px;
        border-radius: 50%;
        border: none;
        background-color: #fe2c55;
        color: #ffffff;
        cursor: pointer;
        flex-shrink: 0;
        transition: transform 0.14s ease, filter 0.14s ease, opacity 0.14s ease;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-clip-save-icon-btn:hover:not(:disabled) {
          filter: brightness(1.08);
          transform: scale(1.06);
        }
      }
      .tt-clip-save-icon-btn:active:not(:disabled) {
        transform: scale(0.95);
      }
      .tt-clip-save-icon-btn:disabled {
        opacity: 0.55;
        cursor: not-allowed;
      }
      .tt-clip-crop-action-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 38px;
        height: 38px;
        box-sizing: border-box;
        border-radius: 50%;
        border: none;
        background-color: rgba(255, 255, 255, 0.1);
        color: #ffffff;
        cursor: pointer;
        padding: 0;
        flex-shrink: 0;
        transition: background-color 0.14s ease, color 0.14s ease, transform 0.14s ease;
      }
      .tt-clip-crop-action-btn[data-active="true"] {
        color: #ffffff;
        background-color: #fe2c55;
      }
      .tt-clip-crop-action-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      [data-tt-cropping="true"] .tt-clip-stage-tools {
        display: none !important;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-clip-crop-action-btn:hover:not(:disabled) {
          background-color: rgba(255, 255, 255, 0.2);
          transform: scale(1.05);
        }
        .tt-clip-crop-action-btn[data-active="true"]:hover:not(:disabled) {
          background-color: rgba(254, 44, 85, 0.3);
        }
      }
      .tt-clip-crop-action-btn:active:not(:disabled) {
        transform: scale(0.94);
      }
      .tt-clip-ctrl-icon-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 30px;
        height: 30px;
        border-radius: 50%;
        border: none;
        background-color: transparent;
        color: #ffffff;
        cursor: pointer;
        padding: 0;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .tt-clip-ctrl-icon-btn[data-active="true"] {
        color: #fe2c55;
        background-color: rgba(254, 44, 85, 0.16);
      }
      .tt-clip-ctrl-icon-btn:disabled {
        opacity: 0.4;
        cursor: not-allowed;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-clip-ctrl-icon-btn:hover:not(:disabled) {
          background-color: rgba(255, 255, 255, 0.14);
        }
        .tt-clip-ctrl-icon-btn[data-active="true"]:hover:not(:disabled) {
          background-color: rgba(254, 44, 85, 0.26);
        }
      }
      .tt-clip-crop-preview-layer {
        position: absolute;
        pointer-events: none;
        overflow: hidden;
        z-index: 2;
      }
      .tt-clip-crop-preview-box {
        position: absolute;
        box-sizing: border-box;
        border: 1px dashed rgba(255, 255, 255, 0.6);
        border-radius: 0;
        box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.54);
      }
      .tt-clip-crop-layer {
        position: absolute;
        overflow: hidden;
        z-index: 8;
        touch-action: none;
        user-select: none;
        cursor: crosshair;
      }
      .tt-clip-crop-box {
        position: absolute;
        box-sizing: border-box;
        border: 1.5px solid rgba(255, 255, 255, 0.9);
        border-radius: 0;
        box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.64);
        cursor: move;
      }
      .tt-clip-crop-grid {
        position: absolute;
        inset: 0;
        border-radius: inherit;
        overflow: hidden;
        pointer-events: none;
        opacity: 0.32;
        transition: opacity 0.14s ease;
      }
      .tt-clip-crop-box[data-dragging="true"] .tt-clip-crop-grid {
        opacity: 0.68;
      }
      .tt-clip-crop-grid-line {
        position: absolute;
        background-color: rgba(255, 255, 255, 0.42);
      }
      .tt-clip-crop-handle {
        position: absolute;
        z-index: 2;
      }
      .tt-clip-crop-handle-corner {
        width: 28px;
        height: 28px;
        color: #ffffff;
        transition: color 0.12s ease;
      }
      .tt-clip-crop-handle-corner svg {
        position: absolute;
        display: block;
        pointer-events: none;
      }
      .tt-clip-crop-handle-corner:hover,
      .tt-clip-crop-box[data-dragging="true"] .tt-clip-crop-handle-corner {
        color: #fe2c55;
      }
      .tt-clip-crop-handle[data-crop-handle="nw"] {
        top: -8px;
        left: -8px;
        cursor: nwse-resize;
      }
      .tt-clip-crop-handle[data-crop-handle="nw"] svg {
        top: 6.5px;
        left: 6.5px;
      }
      .tt-clip-crop-handle[data-crop-handle="ne"] {
        top: -8px;
        right: -8px;
        cursor: nesw-resize;
      }
      .tt-clip-crop-handle[data-crop-handle="ne"] svg {
        top: 6.5px;
        right: 6.5px;
        transform: rotate(90deg);
      }
      .tt-clip-crop-handle[data-crop-handle="sw"] {
        bottom: -8px;
        left: -8px;
        cursor: nesw-resize;
      }
      .tt-clip-crop-handle[data-crop-handle="sw"] svg {
        bottom: 6.5px;
        left: 6.5px;
        transform: rotate(-90deg);
      }
      .tt-clip-crop-handle[data-crop-handle="se"] {
        bottom: -8px;
        right: -8px;
        cursor: nwse-resize;
      }
      .tt-clip-crop-handle[data-crop-handle="se"] svg {
        bottom: 6.5px;
        right: 6.5px;
        transform: rotate(180deg);
      }
      .tt-clip-crop-handle[data-crop-handle="n"] {
        top: -7px;
        left: 22px;
        right: 22px;
        height: 14px;
        cursor: ns-resize;
      }
      .tt-clip-crop-handle[data-crop-handle="s"] {
        bottom: -7px;
        left: 22px;
        right: 22px;
        height: 14px;
        cursor: ns-resize;
      }
      .tt-clip-crop-handle[data-crop-handle="w"] {
        left: -7px;
        top: 22px;
        bottom: 22px;
        width: 14px;
        cursor: ew-resize;
      }
      .tt-clip-crop-handle[data-crop-handle="e"] {
        right: -7px;
        top: 22px;
        bottom: 22px;
        width: 14px;
        cursor: ew-resize;
      }
      .tt-clip-crop-hud {
        position: absolute;
        inset: 0;
        z-index: 10;
        pointer-events: none;
        opacity: 1;
        transition: opacity 0.14s ease;
      }
      .tt-clip-crop-hud[data-hidden="true"] {
        opacity: 0;
      }
      .tt-clip-crop-hud[data-hidden="true"] * {
        pointer-events: none !important;
      }
      .tt-clip-crop-back-btn {
        position: absolute;
        top: 12px;
        left: 14px;
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 38px;
        height: 38px;
        box-sizing: border-box;
        border-radius: 50%;
        border: none;
        background-color: rgba(255, 255, 255, 0.12);
        backdrop-filter: blur(8px);
        color: #ffffff;
        cursor: pointer;
        padding: 0;
        transition: background-color 0.15s ease, transform 0.14s ease;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-clip-crop-back-btn:hover {
          background-color: #fe2c55;
        }
      }
      .tt-clip-crop-back-btn:active {
        transform: scale(0.94);
      }
      .tt-clip-crop-top-right {
        position: absolute;
        top: 12px;
        right: 14px;
        pointer-events: auto;
        display: inline-flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
      }
      .tt-clip-crop-ratio-btn {
        position: relative;
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 38px;
        height: 38px;
        box-sizing: border-box;
        padding: 0;
        border-radius: 50%;
        border: none;
        background-color: rgba(255, 255, 255, 0.12);
        backdrop-filter: blur(8px);
        color: #ffffff;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: -0.02em;
        cursor: pointer;
        flex-shrink: 0;
        transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.14s ease;
      }
      .tt-clip-crop-ratio-btn[data-active="true"] {
        background-color: #fe2c55;
        border-color: #fe2c55;
        color: #ffffff;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-clip-crop-ratio-btn:hover:not([data-active="true"]) {
          background-color: rgba(255, 255, 255, 0.18);
          transform: scale(1.05);
        }
        .tt-clip-crop-ratio-btn[data-active="true"]:hover {
          filter: brightness(1.08);
          transform: scale(1.05);
        }
      }
      .tt-clip-crop-ratio-btn:active {
        transform: scale(0.94);
      }
      .tt-clip-crop-done-btn {
        position: absolute;
        bottom: 12px;
        right: 14px;
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 38px;
        height: 38px;
        box-sizing: border-box;
        border-radius: 50%;
        border: none;
        background-color: #fe2c55;
        color: #ffffff;
        cursor: pointer;
        padding: 0;
        flex-shrink: 0;
        transition: filter 0.14s ease, transform 0.14s ease;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-clip-crop-done-btn:hover {
          filter: brightness(1.08);
          transform: scale(1.05);
        }
      }
      .tt-clip-crop-done-btn:active {
        transform: scale(0.94);
      }
      .tt-clip-studio {
        width: min(92vw, 860px);
        max-width: 100%;
        height: min(84vh, 600px);
        display: grid;
        grid-template-columns: minmax(0, 1fr) 276px;
        background-color: #252525;
        overflow: hidden;
        box-sizing: border-box;
      }
      .tt-clip-left-col {
        display: flex;
        flex-direction: column;
        background-color: #1b1b1b;
        min-width: 0;
        min-height: 0;
      }
      .tt-clip-right-col {
        background-color: #252525;
        border-left: none;
        padding: 18px 18px 16px;
        display: flex;
        flex-direction: column;
        gap: 14px;
        overflow-y: auto;
        box-sizing: border-box;
      }
      .tt-clip-sidebar-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .tt-clip-sidebar-title {
        font-size: 15px;
        font-weight: 700;
        color: #ffffff;
        letter-spacing: -0.01em;
      }
      .tt-clip-preset-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 6px;
      }
      .tt-clip-preset-btn {
        border: none;
        background-color: rgba(255, 255, 255, 0.08);
        color: rgba(255, 255, 255, 0.82);
        height: 36px;
        padding: 0;
        border-radius: 8px;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        text-align: center;
        line-height: 1.2;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2px;
        user-select: none;
        transition: background-color 0.15s ease, color 0.15s ease;
      }
      .tt-clip-preset-btn small {
        font-size: 9.5px;
        font-weight: 500;
        opacity: 0.72;
      }
      .tt-clip-preset-btn[data-selected="true"] {
        background-color: #fe2c55;
        color: #ffffff;
        font-weight: 700;
      }
      .tt-clip-preset-btn[data-selected="true"] small {
        opacity: 0.92;
      }
      .tt-clip-preset-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .tt-clip-studio-save-btn {
        width: 100%;
        height: 42px;
        border-radius: 8px;
        border: none;
        background-color: #fe2c55;
        color: #ffffff;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 9px;
        transition: filter 0.14s ease, transform 0.12s ease, opacity 0.14s ease;
      }
      @media (hover: hover) and (pointer: fine) {
        .tt-clip-studio-save-btn:hover:not(:disabled) {
          filter: brightness(1.07);
        }
      }
      .tt-clip-studio-save-btn:active:not(:disabled) {
        transform: scale(0.98);
      }
      .tt-clip-studio-save-btn:disabled {
        opacity: 0.55;
        cursor: not-allowed;
      }
      .tt-clip-meta-hint {
        text-align: center;
        font-size: 11px;
        color: rgba(255, 255, 255, 0.48);
        font-variant-numeric: tabular-nums;
      }
    `;
    document.head.appendChild(animStyle);
  }
};

export const ensureScannerSpinStyle = (): void => {
  if (typeof document === 'undefined') return;
  if (!document.getElementById(ELEMENT_IDS.scannerSpinStyle)) {
    const spinStyle = document.createElement('style');
    spinStyle.id = ELEMENT_IDS.scannerSpinStyle;
    spinStyle.textContent = `@keyframes ttSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`;
    document.head.appendChild(spinStyle);
  }
};

export const ensureGlobalMessagesLayoutStyles = (): void => {
  if (typeof document === 'undefined') return;
  if (!document.getElementById(ELEMENT_IDS.messagesLayoutStyles)) {
    const style = document.createElement('style');
    style.id = ELEMENT_IDS.messagesLayoutStyles;
    style.textContent = `
      /* ========================================================================== */
      /* 1. UNIFICACIÓN DE COLOR DE FONDO ENTRE HEADER Y LISTA (#121212)             */
      /* Exclusivamente dentro del contenedor de mensajes / lista de chats           */
      /* ========================================================================== */
      div[class*="DivMessageDrawerContainer"],
      div[class*="DivConversationListContainer"],
      div[data-e2e="dm-new-conversation-list"],
      div[class*="DivConversationListHeader"],
      div[class*="DivChatRoomListHeader"],
      div[class*="DivDrawerHeader"],
      div[class*="DivMessageDrawerContainer"] div[class*="DivHeaderContainer"],
      div[class*="DivMessageDrawerContainer"] div[class*="DivTitleContainer"],
      div[class*="DivConversationListContainer"] div[class*="DivHeaderContainer"],
      div[class*="DivConversationListContainer"] div[class*="DivTitleContainer"],
      div[class*="DivDrawerContainer"] header,
      div[class*="DivMessageDrawerContainer"] header {
        background-color: #121212 !important;
        background: #121212 !important;
        border-color: transparent !important;
        border-bottom: none !important;
        box-shadow: none !important;
      }

      /* Eliminar pseudo-elementos de sombra o gradiente bajo el header de mensajes */
      div[class*="DivMessageDrawerContainer"] div[class*="DivHeaderContainer"]::after,
      div[class*="DivMessageDrawerContainer"] div[class*="DivHeaderContainer"]::before,
      div[class*="DivConversationListContainer"] div[class*="DivHeaderContainer"]::after,
      div[class*="DivConversationListContainer"] div[class*="DivHeaderContainer"]::before,
      div[class*="DivDrawerHeader"]::after,
      div[class*="DivDrawerHeader"]::before {
        display: none !important;
        box-shadow: none !important;
        background: none !important;
      }

      /* ========================================================================== */
      /* 2. EXPANSIÓN DE TARJETAS DE CONVERSACIÓN AL 100% DEL ANCHO DE LA COLUMNA   */
      /* ========================================================================== */
      div[data-e2e="dm-new-conversation-list"],
      div[data-e2e="dm-new-conversation-list"] [class*="DivListContent"],
      div[data-conversation-id] {
        width: 100% !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
      }

      /* La tarjeta de conversación dentro de cada fila */
      div[data-conversation-id] > * {
        width: 100% !important;
        max-width: 100% !important;
        box-sizing: border-box !important;
        display: flex !important;
        align-items: center !important;
      }

      /* Avatares: tamaño fijo estrictamente circular (nunca deformar ni estirar) */
      div[data-conversation-id] [class*="Avatar"],
      div[data-conversation-id] [class*="avatar"],
      div[data-conversation-id] [role="img"] {
        width: 48px !important;
        height: 48px !important;
        min-width: 48px !important;
        min-height: 48px !important;
        max-width: 48px !important;
        max-height: 48px !important;
        border-radius: 50% !important;
        flex: 0 0 48px !important;
        flex-shrink: 0 !important;
        flex-grow: 0 !important;
      }

      div[data-conversation-id] img {
        width: 48px !important;
        height: 48px !important;
        min-width: 48px !important;
        min-height: 48px !important;
        max-width: 48px !important;
        max-height: 48px !important;
        border-radius: 50% !important;
        object-fit: cover !important;
        flex-shrink: 0 !important;
      }

      div[data-conversation-id] svg {
        flex-shrink: 0 !important;
      }
    `;
    document.head.appendChild(style);
  }
};

export const findMessagesHeading = (): HTMLHeadingElement | undefined => {
  const h2s = Array.from(document.querySelectorAll('h2'));
  return h2s.find(
    (h2) =>
      h2.innerText.includes('Messages') ||
      h2.innerText.includes('Mensajes') ||
      (h2.className && h2.className.includes('H2Semibold'))
  );
};

export const syncHeaderAndConversationCards = (): void => {
  ensureGlobalMessagesLayoutStyles();

  // 1. Unificar fondo del header de mensajes a #121212
  const messagesH2 = findMessagesHeading();
  if (messagesH2 && messagesH2.parentElement) {
    let curr: HTMLElement | null = messagesH2.parentElement;
    for (let i = 0; i < 4 && curr; i++) {
      if (
        curr === document.body ||
        curr.id === 'main-content-messages' ||
        curr.matches('[class*="SideNav"], [class*="BaseBody"], [class*="Navigation"]')
      ) {
        break;
      }
      curr.style.setProperty('background-color', '#121212', 'important');
      curr.style.setProperty('background', '#121212', 'important');
      curr.style.setProperty('box-shadow', 'none', 'important');
      curr.style.setProperty('border', 'none', 'important');
      curr.style.setProperty('border-bottom', 'none', 'important');
      curr = curr.parentElement;
    }
  }

  // 2. Expandir el contenedor de la lista y asegurar fondo uniforme #121212
  const convList = document.querySelector(TIKTOK_SELECTORS.conversationList) as HTMLElement | null;
  if (convList) {
    convList.style.setProperty('background-color', '#121212', 'important');
    convList.style.setProperty('background', '#121212', 'important');
    convList.style.setProperty('width', '100%', 'important');
    convList.style.setProperty('box-sizing', 'border-box', 'important');
  }

  // 3. Expandir las tarjetas de conversación usando data-conversation-id
  const rows = document.querySelectorAll(TIKTOK_SELECTORS.conversationRow);
  rows.forEach((row) => {
    const rowEl = row as HTMLElement;
    rowEl.style.setProperty('width', '100%', 'important');
    rowEl.style.setProperty('max-width', '100%', 'important');
    rowEl.style.setProperty('box-sizing', 'border-box', 'important');

    const card = rowEl.firstElementChild as HTMLElement | null;
    if (card) {
      card.style.setProperty('width', '100%', 'important');
      card.style.setProperty('max-width', '100%', 'important');
      card.style.setProperty('box-sizing', 'border-box', 'important');
      card.style.setProperty('display', 'flex', 'important');
      card.style.setProperty('align-items', 'center', 'important');

      const avatarEl = card.querySelector(
        'img, [class*="Avatar"], [class*="avatar"]'
      ) as HTMLElement | null;
      if (avatarEl) {
        avatarEl.style.setProperty('width', '48px', 'important');
        avatarEl.style.setProperty('height', '48px', 'important');
        avatarEl.style.setProperty('min-width', '48px', 'important');
        avatarEl.style.setProperty('min-height', '48px', 'important');
        avatarEl.style.setProperty('max-width', '48px', 'important');
        avatarEl.style.setProperty('max-height', '48px', 'important');
        avatarEl.style.setProperty('border-radius', '50%', 'important');
        avatarEl.style.setProperty('flex', '0 0 48px', 'important');
        avatarEl.style.setProperty('flex-shrink', '0', 'important');
      }
    }
  });
};
