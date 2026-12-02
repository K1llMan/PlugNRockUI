import React, { useState, useEffect, useMemo } from 'react';
import { useIntlayer } from 'react-intlayer';

import { Switch } from './Switch';

import type { GuitarTuning } from '../core/tuningUtils';

import '@/css/GuitarTuner.css';

export interface GuitarTunerProps {
  /** Объект с данными ожидаемого строя */
  tuning: GuitarTuning;
  /** Текущая проигрываемая нота */
  currentNote: number;
  colors?: string[];
  /** Контролируемое состояние активности тюнера */
  isEnabled?: boolean;
  /** Начальное состояние активности (если не передан isEnabled) */
  defaultEnabled?: boolean;
  /** Колбэк изменения состояния активности */
  onToggle?: (enabled: boolean) => void;
}

const midiToFrequency = (midi: number): number => {
  return 440 * Math.pow(2, (midi - 69) / 12);
};

const getCentsDifference = (currentFreq: number, targetFreq: number): number => {
  return 1200 * Math.log2(currentFreq / targetFreq);
};

/** Перевод полярных координат в декартовы (0° — строго вверх) */
const polarToCartesian = (cx: number, cy: number, r: number, angleInDegrees: number) => {
  const angleInRadians = ((angleInDegrees - 90) * Math.PI) / 180.0;
  return {
    x: cx + r * Math.cos(angleInRadians),
    y: cy + r * Math.sin(angleInRadians),
  };
};

/** Построение SVG-дуги */
const describeArc = (cx: number, cy: number, r: number, startAngle: number, endAngle: number) => {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return ['M', start.x, start.y, 'A', r, r, 0, largeArcFlag, 0, end.x, end.y].join(' ');
};

/** Плавный CSS-градиент в точке отклонения от -50 до +50 центов */
const getColorAtCents = (cents: number): string => {
  const clamped = Math.max(-50, Math.min(50, cents));
  if (clamped < 0) {
    const t = Math.round(((clamped + 50) / 50) * 100);
    return `color-mix(in srgb, var(--tuner-tune-color) ${t}%, var(--tuner-flat-color))`;
  }
  const t = Math.round((clamped / 50) * 100);
  return `color-mix(in srgb, var(--tuner-sharp-color) ${t}%, var(--tuner-tune-color))`;
};

export const GuitarTuner: React.FC<GuitarTunerProps> = ({
  tuning,
  currentNote,
  colors,
  isEnabled: controlledEnabled,
  defaultEnabled = true,
  onToggle,
}) => {
  const {
    waitingForSound, inTune, tuneUp, tuneDown, targetLabel,
    currentLabel, hzUnit, centUnit, tunerOff
  } = useIntlayer('guitarTuner');

  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [internalEnabled, setInternalEnabled] = useState<boolean>(defaultEnabled);

  const isEnabled = controlledEnabled !== undefined ? controlledEnabled : internalEnabled;

  const handleToggle = () => {
    const nextState = !isEnabled;
    if (controlledEnabled === undefined) {
      setInternalEnabled(nextState);
    }
    onToggle?.(nextState);
  };

  useEffect(() => {
    setSelectedIndex(0);
  }, [tuning.name]);

  const targetNote = tuning.notes?.[selectedIndex] ?? 'A4';
  const targetFrequency = useMemo(
    () => midiToFrequency(tuning.midiNotes?.[selectedIndex] ?? 69),
    [tuning.midiNotes, selectedIndex]
  );

  const activeNote = isEnabled ? currentNote : null;
  const hasSignal = Boolean(activeNote && activeNote > 0);

  const metrics = useMemo(() => {
    if (!isEnabled) {
      return {
        cents: 0,
        clampedCents: 0,
        needleAngle: 0,
        isInTune: false,
        activeColor: 'var(--on-surface-variant)',
        statusText: tunerOff,
      };
    }

    if (!activeNote || activeNote <= 0) {
      return {
        cents: 0,
        clampedCents: 0,
        needleAngle: 0,
        isInTune: false,
        activeColor: 'var(--on-surface)',
        statusText: waitingForSound,
      };
    }

    const cents = getCentsDifference(activeNote, targetFrequency);
    const clampedCents = Math.max(-50, Math.min(50, cents));
    const needleAngle = (clampedCents / 50) * 125;
    const absCents = Math.abs(cents);
    const activeColor = absCents <= 5 ? 'var(--tuner-tune-color)' : getColorAtCents(clampedCents);

    if (absCents <= 5) {
      return {
        cents,
        clampedCents,
        needleAngle,
        isInTune: true,
        activeColor,
        statusText: inTune,
      };
    }

    return {
      cents,
      clampedCents,
      needleAngle,
      isInTune: false,
      activeColor,
      statusText: cents < 0 ? tuneUp : tuneDown,
    };
  }, [isEnabled, activeNote, targetFrequency, waitingForSound, inTune, tuneUp, tuneDown, tunerOff]);

  // 41 радиальное деление (шаг 2.5 цента от -50 до +50)
  const ticks = useMemo(() => {
    const count = 41;
    const items = [];
    for (let i = 0; i < count; i++) {
      const tickCents = -50 + (i / (count - 1)) * 100;
      const angle = (tickCents / 50) * 125;
      const baseColor = getColorAtCents(tickCents);

      let isLit = false;
      if (hasSignal) {
        if (metrics.clampedCents < 0 && tickCents <= 0 && tickCents >= metrics.clampedCents) {
          isLit = true;
        } else if (metrics.clampedCents > 0 && tickCents >= 0 && tickCents <= metrics.clampedCents) {
          isLit = true;
        } else if (Math.abs(metrics.clampedCents) <= 5 && Math.abs(tickCents) <= 5) {
          isLit = true;
        }
      }

      items.push({ tickCents, angle, baseColor, isLit, isCenter: tickCents === 0 });
    }
    return items;
  }, [hasSignal, metrics.clampedCents]);

  const cx = 160;
  const cy = 155;

  const activeArcPath =
    hasSignal && Math.abs(metrics.needleAngle) > 1
      ? describeArc(
        cx,
        cy,
        118,
        Math.min(0, metrics.needleAngle),
        Math.max(0, metrics.needleAngle)
      )
      : '';

  return (
    <div className={`GuitarTuner ${!isEnabled ? 'tuner-disabled' : ''}`}>
      {/* Верхняя строка статуса и переключатель питания */}
      <div className="tuner-header">
        <div className="tuner-freq-info">
          {isEnabled ? (
            <>
              <span>{targetLabel}{' '}<strong>{targetFrequency.toFixed(1)} {hzUnit}</strong></span>
              <span>{`${currentLabel.value} ${(activeNote || 0).toFixed(1)} ${hzUnit.value}`}</span>
            </>
          ) : (
            <span>{targetLabel}{' '}<strong>{targetFrequency.toFixed(1)} {hzUnit}</strong></span>
          )}
        </div>
        <Switch checked={isEnabled} onChange={handleToggle} />
      </div>

      {/* Полукруглая / дуговая диаграмма */}
      <div className="tuner-dial-card">
        <svg viewBox="0 0 320 265" className="tuner-svg">
          <defs>
            {/* Маска фоновой дуги */}
            <mask id="tunerBgArcMask">
              <path
                d={describeArc(cx, cy, 118, -125, 125)}
                fill="none"
                stroke="#ffffff"
                strokeWidth="14"
                strokeLinecap="butt"
              />
            </mask>

            {/* Маска активной части дуги (от 0° до текущей стрелки) */}
            <mask id="tunerActiveArcMask">
              {activeArcPath && (
                <path
                  d={activeArcPath}
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="14"
                  strokeLinecap="butt"
                />
              )}
            </mask>
          </defs>

          {/* Внешняя фоновая дуга через conic-gradient + SVG mask */}
          <foreignObject x="0" y="0" width="320" height="265" mask="url(#tunerBgArcMask)">
            <div className="tuner-conic-gradient tuner-conic-bg" />
          </foreignObject>

          {/* Активная подсветка дуги от 0 до текущей ноты через conic-gradient + SVG mask */}
          {activeArcPath && (
            <foreignObject x="0" y="0" width="320" height="265" mask="url(#tunerActiveArcMask)">
              <div className="tuner-conic-gradient tuner-conic-active" />
            </foreignObject>
          )}

          {/* Внутренние сегментированные деления */}
          {ticks.map((t, idx) => {
            const p1 = polarToCartesian(cx, cy, t.isCenter ? 90 : 94, t.angle);
            const p2 = polarToCartesian(cx, cy, 105, t.angle);
            return (
              <line
                key={idx}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={isEnabled ? t.baseColor : 'var(--outline-variant)'}
                strokeWidth={t.isCenter ? 3.5 : 2.5}
                opacity={t.isLit ? 1 : 0.25}
              />
            );
          })}

          {/* Центральная верхняя метка 0 центов */}
          <polygon
            points={`${cx - 9},14 ${cx + 9},14 ${cx},25`}
            fill={
              !isEnabled
                ? 'var(--outline-variant)'
                : metrics.isInTune
                  ? 'var(--tuner-tune-color)'
                  : 'var(--on-surface)'
            }
          />

          {/* Подвижная стрелка-указатель */}
          <g
            className="tuner-needle"
            style={{
              transformOrigin: `${cx}px ${cy}px`,
              transform: `rotate(${metrics.needleAngle}deg)`,
            }}
          >
            <polygon
              points={`${cx - 3.5},26 ${cx + 3.5},26 ${cx},76`}
              fill={hasSignal ? metrics.activeColor : 'var(--outline)'}
            />
          </g>

          {/* Крупная настраиваемая нота в центре */}
          <text
            x={cx}
            y={cy + 14}
            textAnchor="middle"
            fontSize="68"
            fontWeight="700"
            fill={
              !isEnabled
                ? 'var(--on-surface-variant)'
                : hasSignal
                  ? colors?.[selectedIndex] || metrics.activeColor
                  : 'var(--on-surface)'
            }
          >
            {targetNote}
          </text>

          {/* Показатель отклонения в центах снизу по центру */}
          <text
            x={cx}
            y={cy + 85}
            textAnchor="middle"
            fontSize="22"
            fontWeight="600"
            fill={isEnabled ? 'var(--on-surface)' : 'var(--on-surface-variant)'}
          >
            {hasSignal ? `${metrics.cents > 0 ? '+' : ''}${Math.round(metrics.cents)}` : '0'}
            <tspan fontSize="14" fontWeight="400" fill="var(--on-surface-variant)" dx="5">
              {centUnit}
            </tspan>
          </text>

          {/* Подписи краев шкалы -50 и +50 */}
          <text
            x="38"
            y="248"
            textAnchor="middle"
            fontSize="15"
            fontWeight="700"
            fill={isEnabled ? 'var(--tuner-flat-color)' : 'var(--outline)'}
          >
            -50
          </text>
          <text
            x="282"
            y="248"
            textAnchor="middle"
            fontSize="15"
            fontWeight="700"
            fill={isEnabled ? 'var(--tuner-sharp-color)' : 'var(--outline)'}
          >
            +50
          </text>
        </svg>

        <div className="tuner-status-text" style={{ color: metrics.activeColor }}>
          {metrics.statusText}
        </div>
      </div>

      {/* Нижняя секция: кнопки выбора ноты в один ряд */}
      <div className="strings-selector">
        <div className="strings-row">
          {tuning.notes?.map((note, i) => {
            const isSelected = i === selectedIndex;

            return (
              <button
                key={`${note}-${i}`}
                type="button"
                className={`string-btn ${isSelected ? 'selected' : ''}`}
                style={{ color: isEnabled ? colors?.[i] || '' : '' }}
                onClick={() => setSelectedIndex(i)}
                aria-pressed={isSelected}
                disabled={!isEnabled}
              >
                <span className="btn-note-name">{note}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
