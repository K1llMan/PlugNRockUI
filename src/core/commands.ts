import { getCurrentWindow } from "@tauri-apps/api/window";

import type { CommandItem } from "./shortcutsUtils";
import { KeyboardKey } from "./keyboardKeys";
import { setPref } from "./prefs";
import type { App } from "./app";

export function getCommands(commandTitles: Record<string, any>, app: App): CommandItem[] {
    // Локальные алиасы внедрённых зависимостей (композиционный корень) для таблицы команд.
    const { engine: ENGINE, chart: CHART, state: STATE, loop: LOOP, ui } = app;
    const commands: CommandItem[] = [
        {
            id: 'fullScreen',
            category: '',
            title: commandTitles.fullScreen,
            defaultKey: KeyboardKey.F11,
            when: undefined,
            action: async () => { 
                const appWindow = getCurrentWindow();
                const isFull = await appWindow.isFullscreen();
                await appWindow.setFullscreen(!isFull);
            }
        },        
        {
            id: 'options',
            category: '',
            title: commandTitles.options,
            defaultKey: KeyboardKey.KeyO,
            when: undefined,
            action: () => { ui.set({ cfgOpen: !ui.get().cfgOpen }) }
        },
        {
            id: 'search',
            category: '',
            title: commandTitles.search,
            defaultKey: KeyboardKey.KeyS,
            when: undefined,
            action: () => { ui.set({ searchOpen: !ui.get().searchOpen }) }
        },
        {
            id: 'guitarOptions',
            category: '',
            title: commandTitles.guitarOptions,
            defaultKey: KeyboardKey.KeyG,
            when: undefined,
            action: () => { ui.set({ guitarCfgOpen: !ui.get().guitarCfgOpen }) }
        },        
        {
            id: 'playPause',
            category: '',
            title: commandTitles.playPause,
            defaultKey: KeyboardKey.Space,
            when: undefined,
            action: () => ENGINE.togglePlay()
        },
        {
            id: 'restart',
            category: '',
            title: commandTitles.restart,
            defaultKey: KeyboardKey.KeyR,
            when: undefined,
            action: () => ENGINE.seek(0)
        },
        {
            id: 'prevSection',
            category: '',
            title: commandTitles.prevSection,
            defaultKey: KeyboardKey.BracketLeft,
            when: undefined,
            action: () => {
                const s = CHART.sectionAt(STATE.time - 0.25);
                ENGINE.seek(s ? (s.start > STATE.time - 0.6 ? (CHART.sectionAt(s.start - 0.1) || s).start : s.start) : 0);
            }
        },
        {
            id: 'nextSection',
            category: '',
            title: commandTitles.nextSection,
            defaultKey: KeyboardKey.BracketRight,
            when: undefined,
            action: () => {
                const x = CHART.sectionAt(STATE.time + 0.05);
                if (x && x.idx + 1 < STATE.sections.length)
                    ENGINE.seek(STATE.sections[x.idx + 1].time);
                else
                    ENGINE.seek(STATE.duration - 0.05);
            }
        },
        {
            id: 'loopSection',
            category: '',
            title: commandTitles.loopSection,
            defaultKey: KeyboardKey.KeyL,
            when: undefined,
            action: () => LOOP.toggleSectionLoop()
        },
        {
            id: 'tabView',
            category: '',
            title: commandTitles.tabView,
            defaultKey: KeyboardKey.KeyT,
            when: undefined,
            action: () => {
                setPref(STATE, 'tabView', !STATE.tabView, app);
            }
        },
        {
            id: 'mute',
            category: '',
            title: commandTitles.mute,
            defaultKey: KeyboardKey.KeyM,
            when: undefined,
            action: () => {
                setPref(STATE, 'muted', !STATE.muted, app);
            }
        },
        {
            id: 'metronome',
            category: '',
            title: commandTitles.metronome,
            defaultKey: KeyboardKey.KeyC,
            when: undefined,
            action: () => {
                setPref(STATE, 'clickOn', !STATE.clickOn, app);
            }
        },
        {
            id: 'noteSynth',
            category: '',
            title: commandTitles.noteSynth,
            defaultKey: KeyboardKey.KeyN,
            when: undefined,
            action: () => {
                setPref(STATE, 'synthOn', !STATE.synthOn, app);
            }
        },
        {
            id: 'stepBackward',
            category: '',
            title: commandTitles.stepBackward,
            defaultKey: KeyboardKey.ArrowLeft,
            when: undefined,
            action: () => {
                ENGINE.seek(STATE.time - 1);
            }
        },
        {
            id: 'fastStepBackward',
            category: '',
            title: commandTitles.fastStepBackward,
            defaultKey: `${KeyboardKey.Shift}+${KeyboardKey.ArrowLeft}`,
            when: undefined,
            action: () => {
                ENGINE.seek(STATE.time - 5);
            }
        },
        {
            id: 'stepForward',
            category: '',
            title: commandTitles.stepForward,
            defaultKey: KeyboardKey.ArrowRight,
            when: undefined,
            action: () => {
                ENGINE.seek(STATE.time + 1);
            }
        },
        {
            id: 'fastStepForward',
            category: '',
            title: commandTitles.fastStepForward,
            defaultKey: `${KeyboardKey.Shift}+${KeyboardKey.ArrowRight}`,
            when: undefined,
            action: () => {
                ENGINE.seek(STATE.time + 5);
            }
        },
        {
            id: 'offsetPlus',
            category: '',
            title: commandTitles.offsetPlus,
            defaultKey: KeyboardKey.Period,
            when: undefined,
            action: () => {
                CHART.applyOffset(STATE.offMs + 1);
            }
        },
        {
            id: 'offsetMinus',
            category: '',
            title: commandTitles.offsetMinus,
            defaultKey: KeyboardKey.Comma,
            when: undefined,
            action: () => {
                CHART.applyOffset(STATE.offMs - 1);
            }
        }
    ];

    for (let k = 1; k < 7; k++)
        commands.push(
            {
                id: `arrangement${k}`,
                category: '',
                title: `${commandTitles.arrangement} ${k}`,
                defaultKey: k.toString(),
                when: undefined,
                action: () => {
                    const i = +k - 1; if (i < STATE.arrs.length)
                        CHART.selectArrangement(i);
                }
            }
        );

    return commands;
}