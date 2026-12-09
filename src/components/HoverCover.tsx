import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import '@/css/HoverCover.css';

// Размер увеличенной обложки при наведении: совпадает с размером,
// который хранится в БД поиска (SEARCH_COVER_SIZE в BaseCDLCFormat.ts)
const COVER_PREVIEW_SIZE = 128;
// Максимальный угол наклона обложки, градусы (пример CodePen "3D card": ±25°)
const COVER_TILT_MAX = 25;
// Диапазон яркости в зависимости от позиции курсора (CodePen: 1.5 сверху → 0.5 снизу)
const BRIGHTNESS_TOP = 1.5;
const BRIGHTNESS_BOTTOM = 0.5;

export interface HoverCoverProps {
  src?: string;
}

interface CoverPreviewState {
  left: number;
  top: number;
  // «Рост» из маленькой обложки: смещение от финальной позиции превью
  // к центру обложки и её размер относительно превью
  growX: number;
  growY: number;
  growScale: number;
  rx: number;
  ry: number;
  brightness: number;
}

/**
 * Обложка с 3D-эффектом как у коллекционных карточек Steam (пример CodePen
 * "3D card"): при наведении увеличенная обложка вырастает из маленькой,
 * наклоняется в 3D за курсором и подсвечивается в зависимости от его позиции.
 * Превью рендерится через портал в body, чтобы его не обрезали
 * overflow-контейнеры таблицы.
 */
export const HoverCover: React.FC<HoverCoverProps> = ({ src }) => {
  const coverRef = useRef<HTMLDivElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [preview, setPreview] = useState<CoverPreviewState | null>(null);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  // Наклон и освещение от позиции курсора внутри обложки (нормализованные 0..1).
  // Повторяет mapping из CodePen: rotateY = map(mouseX, 0..1, -25..25),
  // rotateX = map(mouseY, 0..1, 25..-25), brightness = map(mouseY, 0..1, 1.5..0.5)
  const tiltFromEvent = (e: React.MouseEvent, rect: DOMRect) => {
    const nx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const ny = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    return {
      rx: (0.5 - ny) * 2 * COVER_TILT_MAX,
      ry: (nx - 0.5) * 2 * COVER_TILT_MAX,
      brightness: BRIGHTNESS_TOP - ny * (BRIGHTNESS_TOP - BRIGHTNESS_BOTTOM),
    };
  };

  const handleEnter = (e: React.MouseEvent) => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setLeaving(false);
    const cover = coverRef.current;
    if (!cover) return;
    const rect = cover.getBoundingClientRect();

    // Увеличенная обложка позиционируется прямо поверх маленькой (по центру
    // обложки, закрывая её); с зажимом по краям экрана, чтобы не обрезалась
    let left = rect.left + rect.width / 2 - COVER_PREVIEW_SIZE / 2;
    left = Math.min(Math.max(8, left), window.innerWidth - COVER_PREVIEW_SIZE - 8);
    let top = rect.top + rect.height / 2 - COVER_PREVIEW_SIZE / 2;
    top = Math.min(Math.max(8, top), window.innerHeight - COVER_PREVIEW_SIZE - 8);

    // Превью «вырастает» из маленькой обложки: в начале анимации оно
    // совпадает с центром и размером обложки, затем растёт на месте
    const growX = rect.left + rect.width / 2 - (left + COVER_PREVIEW_SIZE / 2);
    const growY = rect.top + rect.height / 2 - (top + COVER_PREVIEW_SIZE / 2);
    const growScale = rect.width / COVER_PREVIEW_SIZE;

    setPreview({ left, top, growX, growY, growScale, ...tiltFromEvent(e, rect) });
  };

  const handleMove = (e: React.MouseEvent) => {
    const cover = coverRef.current;
    if (!cover) return;
    const rect = cover.getBoundingClientRect();
    setPreview((p) => (p ? { ...p, ...tiltFromEvent(e, rect) } : p));
  };

  const handleLeave = () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    setLeaving(true);
    hideTimer.current = setTimeout(() => {
      setPreview(null);
      setLeaving(false);
    }, 150);
  };

  if (!src) {
    return (
      <div className="HoverCover">
        <div className="ph">NO ART</div>
      </div>
    );
  }

  // Тень смещается за наклоном — эффект «физической» карточки
  const shadowX = preview ? preview.ry * 0.8 : 0;
  const shadowY = preview ? 16 - preview.rx * 0.6 : 16;

  return (
    <>
      <div
        ref={coverRef}
        className="HoverCover"
        onMouseEnter={handleEnter}
        onMouseMove={handleMove}
        onMouseLeave={handleLeave}
      >
        <img src={src} alt="" />
      </div>
      {preview && createPortal(
        <div
          className={`cover-preview${leaving ? ' leaving' : ''}`}
          style={{
            left: preview.left,
            top: preview.top,
            '--grow-x': `${preview.growX}px`,
            '--grow-y': `${preview.growY}px`,
            '--grow-scale': preview.growScale,
          } as React.CSSProperties}
        >
          <div
            className="cover-preview-card"
            style={{
              transform: `rotateX(${preview.rx}deg) rotateY(${preview.ry}deg)`,
              boxShadow: `0 2px 8px rgba(0, 0, 0, 0.4), ${shadowX}px ${shadowY}px 28px rgba(0, 0, 0, 0.55)`,
            }}
          >
            <img src={src} alt="" style={{ filter: `brightness(${preview.brightness})` }} />
          </div>
        </div>,
        document.body
      )}
    </>
  );
};