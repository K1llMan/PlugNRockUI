import React from 'react';
import { getLocaleName } from 'intlayer';
import { useLocale } from 'react-intlayer';

import { setPref } from '../core/prefs';
import { useUi } from '../core/store';
import { Select } from '../components/Select';


import '@/css/TopMenu.css';
import Options from './Options';
import GuitarOptions from './GuitarOptions';

export interface TopMenuProps extends React.HTMLAttributes<HTMLDivElement> {
}


function LocaleSelector({ locale }: { locale: string }) {
  const { availableLocales, setLocale } = useLocale();

  return <Select
    className='locale'
    selectedOption={locale}
    onChange={(value) => {
      setLocale(value);
      setPref('locale', value);
    }}
    options={availableLocales.map((localeItem) => {
      return {
        value: localeItem,
        name: getLocaleName(localeItem, localeItem)
      }
    })}
  />
}

export const TopMenu: React.FC<TopMenuProps> = (props) => {
  const s = useUi((x) => x);

  return (
    <div className="TopMenu">
      <GuitarOptions />

      <div className='rightControls'>
        <div className='lang'>
          <LocaleSelector locale={s.locale} />
        </div>
        <Options />
      </div>
    </div>
  )
}