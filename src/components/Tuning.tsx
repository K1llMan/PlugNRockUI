import React from 'react';
import { useIntlayer } from 'react-intlayer';

import { GuitarTuning } from '../core/tuningUtils';

import '@/css/Tuning.css';

export interface TuningProps extends React.HTMLAttributes<HTMLDivElement> {
  tuning: GuitarTuning,
  capo?: number,
  colors?: string[]
}

export const Tuning: React.FC<TuningProps> = ({ tuning, capo = 0, colors }) => {
  const { tuningHint } = useIntlayer("common");

  return (
    <div className="Tuning" title={tuningHint}>
      {tuning
        ? <>
          <span className='name'>{tuning.name}</span>
          <span className='notes'>{
            tuning.notes.map((n, i) => <span key={i} style={{ color: colors?.[i] || '' }}>{n}</span>)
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