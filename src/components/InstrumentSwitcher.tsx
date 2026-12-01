import React, { useState } from 'react';
import { useIntlayer } from 'react-intlayer';

import type { InstrumentType } from '../core/const';

import '@/css/InstrumentSwitcher.css';

interface InstrumentSwitcherProps {
  /** Текущее выбранное значение (для контролируемого режима) */
  value?: InstrumentType;
  /** Значение по умолчанию (для неконтролируемого режима) */
  defaultValue?: InstrumentType;
  /** Колбэк при изменении выбора */
  onChange?: (value: InstrumentType) => void;
}

export const InstrumentSwitcher: React.FC<InstrumentSwitcherProps> = ({
  value,
  defaultValue = 'guitar',
  onChange,
}) => {
  const { guitar, bass } = useIntlayer("options");
  
  const [internalValue, setInternalValue] = useState<InstrumentType>(defaultValue);

  const options: { value: InstrumentType; label: string }[] = [
    { value: 'guitar', label: guitar },
    { value: 'bass', label: bass },
  ];

  // Определяем, управляется ли компонент извне
  const isControlled = value !== undefined;
  const activeValue = isControlled ? value : internalValue;

  const handleSelect = (newValue: InstrumentType) => {
    if (newValue === activeValue) return;

    if (!isControlled) {
      setInternalValue(newValue);
    }
    onChange?.(newValue);
  };

  return (
    <div
      role="radiogroup"
      className='InstrumentSwitcher'
    >
      {options.map((option) => {
        const isActive = activeValue === option.value;

        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={isActive}
            onClick={() => handleSelect(option.value)}
            className={isActive ? 'active' : ''}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
};
