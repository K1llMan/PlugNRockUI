import { useEffect, useRef, useState } from 'react';
import { useIntlayer } from 'react-intlayer';

import Stage from './ui/Stage';
import Bar from './ui/Bar';

import { useUi } from './core/store';
import { useGlobalInput } from './ui/hooks';
import { boot } from './core/session';
import { openDropped, registerFileInput } from './core/files';
import { inputLocked } from './core/store';
import type { DroppedFile } from './types';
import { initTauriDragBridge } from './core/tauri/tauriDragBridge';

export default function App() {
  const { appName, dropSong, dropMessage } = useIntlayer("common");
  const [ booted, setBooted ] = useState<boolean>(false);

  const locked = useUi((s) => s.locked);
  const title = useUi((s) => s.title);
  const has = useUi((s) => s.hasSong);
  const drop = useUi((s) => s.dropActive);

  const pick = useRef<HTMLInputElement>(null);

  initTauriDragBridge();
  useGlobalInput();

  useEffect(() => { registerFileInput(pick.current); return () => registerFileInput(null); }, []);
  useEffect(() => { document.body.classList.toggle('locked', locked); }, [locked]);
  useEffect(() => { document.title = (has && title ? title + ' - ' : '') + appName; }, [title, has]);
  useEffect(() => {
    if (booted)
      return;
    void boot()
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
      <input id="filePick" ref={pick} type="file" multiple hidden
        onChange={(e) => {
          const f = [...(e.currentTarget.files || [])] as DroppedFile[];
          if (f.length && !inputLocked())
            void openDropped(f);
        }
        } />
    </>;

  return <></>
}