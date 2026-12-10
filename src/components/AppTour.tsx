import { useEffect, useMemo } from 'react';
import { useJoyride, type Props, type Step } from 'react-joyride';
import { useIntlayer } from 'react-intlayer';

import { IconButton } from './IconButton';
import { IconGuide } from '../ui/Icons';
import { AppTourTooltip } from './AppTourTooltip';

const getSteps = (dict: any): Step[] => {
  return [
    { target: '.lang', content: dict.langHint },

    { target: '.guitarControls', content: dict.guitarOptionsHint },
    {
      target: '.mainGuitarControls', placement: 'right', content: dict.guitarOptionsMainHint,
      spotlightPadding: { top: 4, bottom: 4 },
      before: async () => {
        document.querySelector<HTMLElement>('.guitarControls')?.click();
      },
      after: async () => {
        document.querySelector<HTMLElement>('.guitarControls')?.click();
      },
    },
    {
      target: '.mainGuitarControls .row:first-child', placement: 'right', content: dict.selectDriverHint,
      spotlightPadding: { left: 4, right: 4 },
      before: async () => {
        document.querySelector<HTMLElement>('.guitarControls')?.click();
      },
      after: async () => {
        document.querySelector<HTMLElement>('.guitarControls')?.click();
      },
    },

    { target: '.Search .FlyoutContainer .child', content: dict.searchHint },
    { target: '.chart', placement: 'center', beaconPlacement: 'bottom', content: dict.chartHint },
    { target: '#bar', placement: 'top', beaconPlacement: 'top', content: dict.barHint },
    { target: '.rightControls .buttons > *:last-child', content: dict.optionsHint },
  ];
};

const getOptions = (dict: any, steps: Step[]): Props => {
  return {
    steps,
    continuous: true,
    tooltipComponent: AppTourTooltip,
    options: {
      showProgress: true,
      primaryColor: 'var(--primary)',
      arrowColor: 'var(--surface-container-high)',
      backgroundColor: 'var(--surface-container-high)',
      textColor: 'var(--on-surface)',
      spotlightPadding: 4,
      zIndex: 999,
    },
    locale: {
      open: dict.openDialogHint,
      next: dict.nextBtnLabel,
      nextWithProgress: `${dict.nextBtnLabel} ({current} / {total})`,
      back: dict.backBtnLabel,
      last: dict.lastBtnLabel,
      skip: dict.skipBtnLabel,
      close: dict.closeBtnLabel,
    },
    styles: {
      spotlight: {},
      tooltip: {
        font: 'inherit',
        fontSize: 16,
        border: '1px solid var(--outline-variant)',
        borderRadius: 6,
      },
      floater: {
        pointerEvents: 'auto',
      },
    },
  }
}

export interface AppTourProps extends React.HTMLAttributes<HTMLDivElement> {
}

export const AppTour: React.FC<AppTourProps> = ({ }) => {
  const dict = useIntlayer("guide");
  const steps = useMemo(() => getSteps(dict), [dict]);

  const { controls, state, Tour } = useJoyride(getOptions(dict, steps));

  // Блокируем всплытие mousedown из тултипа до document, пока тур запущен
  useEffect(() => {
    if (state.status !== 'running') return;

    const stopJoyrideMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('#react-joyride-portal')) {
        e.stopPropagation();
      }
    };

    // Фаза capture (true) срабатывает раньше обычных слушателей на document
    document.addEventListener('mousedown', stopJoyrideMouseDown, true);
    return () => {
      document.removeEventListener('mousedown', stopJoyrideMouseDown, true);
    };
  }, [state.status]);

  return (
    <>
      <IconButton
        title={dict.guideHint}
        onClick={() => controls.start()}
      >
        <IconGuide />
      </IconButton>
      {Tour}
    </>
  );
};
