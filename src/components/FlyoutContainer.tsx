import React, { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { combineClassNames } from '../core/util';

import '@/css/FlyoutContainer.css';

export interface FlyoutContainerProps extends React.HTMLAttributes<HTMLDivElement> {
    show?: boolean,
    component?: ReactNode,
    flyout?: ReactNode,
    onShowChange?: (show: boolean) => void
}

const FLYOUT_OPEN_EVENT = 'flyout:open';

export const FlyoutContainer: React.FC<FlyoutContainerProps> = ({ show, component, flyout, onShowChange, ...props }) => {
    const [showOptions, setShowOptions] = useState(false);
    const id = useId();

    const rootRef = useRef<HTMLDivElement>(null);
    const flyoutContainer = useRef<HTMLDivElement>();

    useEffect(() => {
        if (!showOptions) return;

        const handleClickOutside = (event: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
                setShowOptions(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [showOptions]);

    useEffect(() => {
        // Слушаем открытие других окон
        const handleOtherOpen = (e: Event) => {
            const customEvent = e as CustomEvent<string>;
            if (customEvent.detail !== id)
                setShowOptions(false);
        };

        window.addEventListener(FLYOUT_OPEN_EVENT, handleOtherOpen);
        return () => window.removeEventListener(FLYOUT_OPEN_EVENT, handleOtherOpen);
    }, [id]);

    useEffect(() => {
        onShowChange?.(showOptions);

        // Если открываем текущее окно — сообщаем остальным, чтобы закрылись
        if (showOptions)
            window.dispatchEvent(new CustomEvent(FLYOUT_OPEN_EVENT, { detail: id }));

        let list: HTMLDivElement | undefined = flyoutContainer.current;
        if (list == null)
            return;

        if (showOptions) {
            let marginOffset = 8;

            let parent: HTMLElement | null = list.parentElement;

            if (parent == null)
                return;

            let left = parent.offsetLeft;
            if (left + list.offsetWidth > document.body.offsetWidth)
                left = document.body.offsetWidth - list.offsetWidth - marginOffset;

            let maxHeight = 200;
            let top = parent.offsetTop + parent.offsetHeight + marginOffset;
            if (top + list.offsetHeight > document.body.offsetHeight)
                top = parent.offsetTop - (Math.min(list.offsetHeight, maxHeight) + marginOffset);

            list.style.left = `${left}px`;
            list.style.top = `${top}px`;
        }
        else
            list.style.top = `0`;

        list.style.visibility = showOptions ? 'visible' : 'hidden';
    }, [showOptions]);

    useEffect(() => {
        setShowOptions(show || false);
    }, [show])

    return <div
        ref={rootRef}
        className={combineClassNames(['FlyoutContainer', props.className || ''])}
    >
        <div className={combineClassNames(['child', showOptions ? 'active' : ''])} onClick={(e) => setShowOptions(!showOptions)}>
            {component}
        </div>
        <div ref={flyoutContainer} className='flyout'>
            {flyout}
        </div>
    </div>
}