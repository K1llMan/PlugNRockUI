import { useIntlayer } from "react-intlayer";

import { FlyoutContainer } from "../components/FlyoutContainer";
import { Tuning } from "../components/Tuning";
import { Tabs, type TabItem } from "../components/Tabs";
import { Select } from "../components/Select";

import { useUi } from "../core/store";
import { combineClassNames } from "../core/util";
import { LANE } from "../core/const";
import { GUITAR_HOST } from "../core/session";
import { setPref } from "../core/prefs";

function RenderDriverSelect({ selected }: { selected: string }) {
  const { driverTitle } = useIntlayer("options");

  let opt = GUITAR_HOST.drivers.map((d: string) => ({ value: d, name: d }));

  return <div className="row">
    <label>{driverTitle}</label>
    <Select
      options={opt}
      selectedOption={selected}
      onChange={(value) => {
        setPref('driver', value);
        GUITAR_HOST.stop();
        GUITAR_HOST.init(value);
        GUITAR_HOST.start();
      }}
    />
  </div>;
}

function RenderTuningSelect({ selected }: { selected: string }) {
  const { tuningTitle } = useIntlayer("options");

  return <div className="row">
      <label>{tuningTitle}</label>

    </div>;
}

function MainGuitarControls() {
  let driver = useUi((s) => s.driver);

  return <div className='col'>
      <RenderDriverSelect selected={driver} />
      <RenderTuningSelect selected='' />
  </div>;
}

function GuitarControlsFlyout() {
  const { guitarMainHeader } = useIntlayer("options");

  const tabsData: TabItem[] = [
    {
      id: 'main',
      label: guitarMainHeader,
      content: <MainGuitarControls />,
    },
    /*
    {
      id: 'tones',
      label: tonesHeader,
      content: <TonesContent />,
    },
    */
  ];

  return <div className='flyoutContainer'>
    <Tabs items={tabsData} />
  </div>
}

function GuitarControlsComponent() {
  const { hostConnected, hostDisconnected } = useIntlayer("menu");
  const s = useUi((x) => x);
  const tuning = [-1, -1, -1, -1, -1, -1];

  return <div className='guitarControls stack'>
    <div className='tuning'>
      <div
        className={combineClassNames(['status', 'hostStatus', s.guitarHostConnected ? 'connected' : 'disconnected'])}
        title={s.guitarHostConnected ? hostConnected : hostDisconnected}>
      </div>
      <Tuning tuning={tuning} colors={LANE} />
    </div>
    <div className='pitchTone'>
      Pitch
    </div>
  </div>;
}

export default function GuitarOptions() {
  return <FlyoutContainer
    component={<GuitarControlsComponent />}
    flyout={<GuitarControlsFlyout />}
  />
}