import React from 'react';
import { useIntlayer } from 'react-intlayer';

import { NAMED_TUNINGS, NOTE_NAMES, OPEN_BASS, OPEN_GTR } from '../core/const';

import '@/css/Tuning.css';

export interface TuningProps extends React.HTMLAttributes<HTMLDivElement> {
  tuning: number[],
  capo?: number,
  colors?: string[]
}

const getNoteName = (n: number) => NOTE_NAMES[((n % 12) + 12) % 12];

const getTuningName = (tuning: number[]) => {
  if (!tuning)
    return { name: '', notes: [] };

  const open = tuning.length === 4 ? OPEN_BASS : OPEN_GTR;
  const t = open.map((_, i) => +((tuning || [])[i] || 0));
  const final = open.map((on, i) => on + t[i]);

  let name = NAMED_TUNINGS[t.join(',')] || 'Custom tuning';
  if (t.every((v) => v === t[0]))
    name = getNoteName(final[0]) + ' Standard';
  else
    if (t[0] === t[1] - 2 && t.slice(1).every((v) => v === t[1]))
      name = 'Drop ' + getNoteName(final[0]);

  return { name: name, notes: final.map((n) => getNoteName(n)) };
}

export const Tuning: React.FC<TuningProps> = ({ tuning, capo = 0, colors }) => {
  const { tuningHint } = useIntlayer("common");
  const { name, notes } = getTuningName(tuning);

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