import { useEffect, useState } from 'react';
import { useIntlayer } from 'react-intlayer';

import Stage from './ui/Stage';
import Bar from './ui/Bar';

import { useUi } from './core/store';
import { useGlobalInput } from './ui/hooks';
import { boot } from './core/session';
import { STATE } from './core/state';
import { initTauriDragBridge } from './core/tauri/tauriDragBridge';

export default function App() {
  const { appName, dropSong, dropMessage } = useIntlayer("common");
  const [ booted, setBooted ] = useState<boolean>(false);

  const locked = useUi((s) => s.locked);
  const title = useUi((s) => s.title);
  const has = useUi((s) => s.hasSong);
  const drop = useUi((s) => s.dropActive);

  initTauriDragBridge();
  useGlobalInput();

  useEffect(() => { document.body.classList.toggle('locked', locked); }, [locked]);
  useEffect(() => { document.title = (has && title ? title + ' - ' : '') + appName; }, [title, has]);
  useEffect(() => {
    if (booted)
      return;
    void boot(STATE)
      .then(() => setBooted(true));
  }, []);

  if (booted)
    return <>
      <Stage />
      <Bar />
      <div id="drop" className={drop ? 'show' : ''}>
        <div>{dropSong}
          <small>{dropMessage}</small>
        </div>
      </div>
    </>;

  return <></>
}