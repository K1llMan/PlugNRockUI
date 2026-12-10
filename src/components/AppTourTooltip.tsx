import React from 'react';
import { type TooltipRenderProps } from 'react-joyride';

import '@/css/AppTourTooltip.css';
import { IconClose } from '../ui/Icons';

export const AppTourTooltip: React.FC<TooltipRenderProps> = ({
  continuous, index, size, step, 
  backProps, closeProps, primaryProps, skipProps, tooltipProps,
}) => {
  const isLastStep = index === size - 1;

  return (
    <div {...tooltipProps} className='AppTourTooltip'>
      {/* Верхняя панель с прогрессом и кнопкой закрытия */}
      <div className='header'>
        <span style={{ fontSize: 12, opacity: 0.7 }}>
          {index + 1} / {size}
        </span>
        <button {...closeProps} className='close'>
          <IconClose />
        </button>
      </div>

      {/* Заголовок и текст шага */}
      {step.title && (
        <div className='title'>
          {step.title}
        </div>
      )}
      <div className='content'>
        {step.content}
      </div>

      {/* Нижняя панель навигации */}
      <div className='footer'>
        {!isLastStep ? (
          <button {...skipProps} className='skip'>
            {skipProps.title}
          </button>
        ) : (
          <span />
        )}

        <div style={{ display: 'flex', gap: 8 }}>
          {index > 0 && (
            <button {...backProps} className='back'>
              {backProps.title}
            </button>
          )}

          {continuous && (
            <button {...primaryProps} className='primary'>
              {primaryProps.title}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
