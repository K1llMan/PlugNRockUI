import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useIntlayer } from 'react-intlayer';

import {
  IconClick, IconHeadstock, IconLoop, IconMute, IconNext, IconPause, IconPlay, IconPrev, IconRestart, IconSpeed, IconStem, IconSynth, IconTab
} from './Icons';
import { Slider } from '../components/Slider';
import { useShortcuts } from '../components/ShortcutsContext';
import { Select } from '../components/Select';
import { IconButton } from '../components/IconButton';
import { Tuning } from '../components/Tuning';
import { HoverCover } from '../components/HoverCover';

import { useUi, onFrame } from '../core/store';
import { STATE } from '../core/state';
import { clamp, fmt, secColor, secLabel } from '../core/util';
import { ENGINE } from '../core/audio';
import { sectionAt, toneKeyAt, toneLabel } from '../core/chart';
import { selectArrangement } from '../core/chart';
import { setPref } from '../core/prefs';
import { changeStem } from '../core/session';
import { inputLocked } from '../core/store';
import { GuitarTuning } from '../core/tuningUtils';

function SeekBar() {
  const sectionNames = useIntlayer('sections');

  const sections = useUi((s) => s.sections), tones = useUi((s) => s.toneChanges);
  const duration = useUi((s) => s.duration), offMs = useUi((s) => s.offMs), secIdx = useUi((s) => s.secIdx);
  const tl = useRef<HTMLDivElement>(null), head = useRef<HTMLDivElement>(null), played = useRef<HTMLDivElement>(null);
  const curT = useRef<HTMLDivElement>(null), durT = useRef<HTMLDivElement>(null), hint = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  const drag = useRef(false);
  useEffect(() => onFrame((t) => {
    if (curT.current) curT.current.textContent = fmt(t);
    if (durT.current) durT.current.textContent = fmt(STATE.duration);
    if (!tl.current || !head.current || !played.current) return;
    const x = Math.round(clamp(t / (STATE.duration || 1), 0, 1) * tl.current.clientWidth);
    head.current.style.transform = `translateX(${x}px)`;
    played.current.style.width = x + 'px';
  }), []);
  useLayoutEffect(() => {
    const fit = () => {
      for (const el of Array.from(box.current?.children || []) as HTMLDivElement[]) {
        const sp = el.firstElementChild as HTMLElement | null; if (!sp) continue;
        el.classList.remove('tight');
        if (sp.offsetWidth > el.clientWidth - 8) el.classList.add('tight');
      }
    };
    fit();
    if (!tl.current) return;
    const ro = new ResizeObserver(fit); ro.observe(tl.current);
    return () => ro.disconnect();
  }, [sections, duration, offMs]);
  const D = duration || (STATE.beats.length ? STATE.beats[STATE.beats.length - 1].time + 2 : 1), off = offMs / 1000;
  const cells = sections.map((s, i) => ({ s, i, t0: Math.max(0, s.time + off), t1: i + 1 < sections.length ? sections[i + 1].time + off : D })).filter((c) => c.t1 > c.t0);
  const seekTo = (cx: number) => { const r = tl.current!.getBoundingClientRect(); ENGINE.seek(clamp((cx - r.left) / r.width, 0, 1) * (STATE.duration || 0)); };

  return <div id="seek">
    <div className="t" id="tcur" ref={curT}>0:00</div>
    <div id="tl" ref={tl}
      onPointerDown={(e) => {
        if (inputLocked())
          return;
        drag.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        seekTo(e.clientX);
      }}
      onPointerMove={(e) => {
        const r = tl.current!.getBoundingClientRect(), h = hint.current!;
        const tt = clamp((e.clientX - r.left) / r.width, 0, 1) * (STATE.duration || 0), sec = sectionAt(tt);
        h.style.display = 'block';
        h.style.left = clamp(e.clientX, 60, window.innerWidth - 60) + 'px';
        h.style.top = r.top - 7 + 'px';
        const tone = STATE.tones.changes.length ? toneLabel(toneKeyAt(tt - STATE.offMs / 1000)) : '';
        (h.firstElementChild as HTMLElement).textContent = fmt(tt);
        (h.lastElementChild as HTMLElement).textContent = [sec ? secLabel(sec.name, sectionNames) : '', tone].filter(Boolean).join(' · ');
        if (drag.current)
          seekTo(e.clientX);
      }}
      onPointerUp={() => { drag.current = false; }}
      onPointerLeave={() => { if (hint.current) hint.current.style.display = 'none'; drag.current = false; }}>
      <div id="tlsec" ref={box}>
        {cells.length ? cells.map(({ s, t0, t1, i }) =>
          <div key={i} className={'s' + (i === secIdx ? ' cur' : '')} title={secLabel(s.name, sectionNames)}
            style={{ left: 100 * t0 / D + '%', width: 100 * (t1 - t0) / D + '%', background: secColor(s.name) }}>
            <span>{secLabel(s.name, sectionNames)}</span></div>)
          : <div className="s gap" style={{ left: '0%', width: '100%' }}><span style={{ color: 'var(--on-surface)' }}>{sectionNames.noSection}</span></div>}
      </div>
      <div id="tlplayed" ref={played} />
      <div id="tltone">{tones.map((c, i) => {
        const x = (c.t + off) / D;
        return x < 0 || x > 1
          ? null
          : <div className="tn" key={i} style={{ left: 100 * x + '%' }} />;
      }
      )}</div>
      <div id="tlhead" ref={head} />
    </div>
    <div className="t" id="tdur" ref={durT}>0:00</div>
    <div id="syncoff" className={offMs ? 'on' : ''}>{offMs ? (offMs > 0 ? '+' : '') + offMs + 'ms' : ''}</div>
    <div id="tlhint" ref={hint}><b /><span /></div>
  </div>;
}

function ArrangementSelect({ arrangements, selected }: { arrangements: { name: string }[], selected: number }) {
  let opt = [{ value: 0, name: '-' }];
  if (arrangements.length)
    opt = arrangements
      .map((a: { name: string }, i: number) => {
        return {
          name: a.name || 'arr ' + i,
          value: i
        }
      });

  return <div id="path" className={arrangements.length < 2 ? 'one' : ''}>
    <IconHeadstock />
    <Select
      options={opt}
      selectedOption={selected}
      onChange={(value) => { selectArrangement(+value); }}
    />
  </div>
}

function StemSelect({ stems, selected }: { stems: { id: string }[], selected: string }) {
  let opt = [{ value: "", name: "Full mix" }];

  if (stems.length)
    opt.push(...stems
      .map((s: { id: string }) => {
        return {
          value: s.id,
          name: s.id.charAt(0).toUpperCase() + s.id.slice(1)
        }
      })
    );

  return <div id="stem" style={{ display: stems.length > 1 ? 'flex' : 'none' }}>
    <IconStem />
    <Select
      options={opt}
      selectedOption={selected}
      onChange={(value) => { void changeStem(STATE, value); }}
    />
  </div>
}

interface IconButtonInfo {
  id?: string, cmdId: string, on?: boolean, icon: ReactNode
};

function PlayControls() {
  const s = useUi((x) => x);
  const shortcuts = useShortcuts();

  const buttonInfo: IconButtonInfo[] = [
    { cmdId: 'restart', icon: <IconRestart /> },
    { cmdId: 'prevSection', icon: <IconPrev /> },
    { id: 'bPlay', cmdId: 'playPause', icon: s.playing ? <IconPause /> : <IconPlay /> },
    { cmdId: 'nextSection', icon: <IconNext /> },
    { cmdId: 'loopSection', on: s.loop, icon: <IconLoop /> },
    { cmdId: 'tabView', on: s.tabView, icon: <IconTab /> },
  ];

  return <div className='playControls'>
    {buttonInfo.map((info, i) =>
      <IconButton key={i} id={info.id} on={info.on} title={shortcuts.tooltip(info.cmdId)} onClick={shortcuts.action(info.cmdId)}>
        {info.icon}
      </IconButton>
    )}
  </div>;
}

export default function Bar() {
  const { songSpeedHint } = useIntlayer("common");
  const { noSongTitle, noSongInfoHint } = useIntlayer("notice");

  const arrangement = STATE.arrs[STATE.arrIdx];
  const shortcuts = useShortcuts();
  const s = useUi((x) => x);

  return <div id="bar">
    <SeekBar />
    <div id="ctl">
      <div id="song">
        <div id="cover">
          <HoverCover src={s.hasArt && s.cover ? s.cover : undefined} />
        </div>
        <div id="meta">
          <div id="title">{s.title || noSongTitle}</div>
          <div id="sub"><span id="artist">{s.artist || noSongInfoHint}</span><span id="album">{s.album}</span></div>
          <Tuning
            tuning={new GuitarTuning(arrangement?.tuning.slice(0, STATE.nStr))}
            capo={arrangement?.capo}
            colors={s.laneColors}
          />
        </div>
      </div>
      <div id="btns">
        <div className="stack">
          <ArrangementSelect arrangements={s.arrs} selected={s.arrIdx} />
          <StemSelect stems={s.stems} selected={s.stemId} />
        </div>
        <PlayControls />
      </div>

      <div id="tools">
        <div className="stack">
          <div className="vol">
            <button className={'ib' + (s.muted ? ' on' : '')} id="bMute" title={shortcuts.tooltip('mute')} onClick={() => setPref(STATE, 'muted', !STATE.muted)}><IconMute on={s.muted} /></button>
            <Slider min={0} max={100} value={s.master} changeValue={(v) => setPref(STATE, 'master', v / 100)} />
            <span className="val" id="lMaster">{s.master}</span>
          </div>
          <div className="vol" id="spd">
            <button className="ib" id="bSpeed" title={songSpeedHint} onClick={() => { void ENGINE.setSongSpeed(1); }}><IconSpeed /></button>
            <Slider min={20} max={100} value={s.songRate} changeValue={(v) => { void ENGINE.setSongSpeed(v / 100); }} />
            <span className="val" id="lSpeed">{s.songRate}%</span>
          </div>
        </div>
        <div className="stack">
          <div className="vol">
            <button className={'ib' + (s.clickOn ? ' on' : '')} id="bClick" title={shortcuts.tooltip('metronome')} onClick={() => setPref(STATE, 'clickOn', !STATE.clickOn)}><IconClick /></button>
            <Slider min={0} max={100} value={s.clickLevel} changeValue={(v) => setPref(STATE, 'clickLevel', v / 100)} />
            <span className="val" id="lClick">{s.clickLevel}</span>
          </div>
          <div className="vol">
            <button className={'ib' + (s.synthOn ? ' on' : '')} id="bSynth" title={shortcuts.tooltip('noteSynth')} onClick={() => setPref(STATE, 'synthOn', !STATE.synthOn)}><IconSynth /></button>
            <Slider min={0} max={100} value={s.synthLevel} changeValue={(v) => setPref(STATE, 'synthLevel', v / 100)} />
            <span className="val" id="lSynth">{s.synthLevel}</span>
          </div>
        </div>
        <div id="stats">
          <div className="status" id="bpm">{s.bpm ? s.bpm.toFixed(1) : '—'}</div>
          <div className="status" id="fps">{s.fps} FPS{s.autoScale && s.dynScale < 0.999 ? ' · ' + Math.round(s.dynScale * 100) + '%' : ''}</div>
        </div>
      </div>
    </div>
  </div>;
}