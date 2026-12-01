import React from 'react';
import { useIntlayer } from 'react-intlayer';

import '@/css/Tuning.css';
import { TuningUtils } from '../core/tuningUtils';

export interface TuningProps extends React.HTMLAttributes<HTMLDivElement> {
  tuning: number[],
  capo?: number,
  colors?: string[]
}

export const Tuning: React.FC<TuningProps> = ({ tuning, capo = 0, colors }) => {
  const { tuningHint } = useIntlayer("common");
  const { name, notes } = TuningUtils.getTuningName(tuning);

  return (
    <div className="Tuning" title={tuningHint}>
      {tuning
        ? <>
          <span className='name'>{name}</span>
          <span className='notes'>{
            notes.map((n, i) => <span key={i} style={{ color: colors?.[i] || '' }}>{n}</span>)
          }</span>
          {
            capo 
              ? <span className='capo'>{capo ? 'Capo ' + capo : ''}</span>
              : null
          }
        </>
        : null
      }
    </div>
  )
}