import React, { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { combineClassNames } from '../core/util';

import '@/css/FlyoutContainer.css';

export type FlyoutAlign = 'left' | 'center' | 'right';

export interface FlyoutContainerProps extends React.HTMLAttributes<HTMLDivElement> {
    show?: boolean,
    component?: ReactNode,
    flyout?: ReactNode,
    align?: FlyoutAlign,
    onShowChange?: (show: boolean) => void
}

const FLYOUT_OPEN_EVENT = 'flyout:open';

export const FlyoutContainer: React.FC<FlyoutContainerProps> = ({ 
    show, 
    component, 
    flyout, 
    align = 'left', 
    onShowChange, 
    ...props 
}) => {
    const [showOptions, setShowOptions] = useState(Boolean(show));
    const id = useId();

    const rootRef = useRef<HTMLDivElement>(null);
    const flyoutContainer = useRef<HTMLDivElement>(null);

    const onShowChangeRef = useRef(onShowChange);
    onShowChangeRef.current = onShowChange;

    const handleVisibilityChange = useCallback((nextShow: boolean) => {
        setShowOptions((prev) => {
            if (prev !== nextShow) {
                onShowChangeRef.current?.(nextShow);
            }
            return nextShow;
        });
    }, []);

    const updatePosition = useCallback(() => {
        const list = flyoutContainer.current;
        if (!list) return;

        const marginOffset = 8;
        const parent = list.parentElement;
        if (!parent) return;

        // 1. Вычисляем базовую позицию по горизонтали в зависимости от align
        let left = parent.offsetLeft;

        if (align === 'center') {
            left = parent.offsetLeft + (parent.offsetWidth - list.offsetWidth) / 2;
        } else if (align === 'right') {
            left = parent.offsetLeft + parent.offsetWidth - list.offsetWidth;
        }

        // 2. Корректируем, чтобы flyout не выходил за правый и левый края экрана
        if (left + list.offsetWidth > document.body.offsetWidth - marginOffset) {
            left = document.body.offsetWidth - list.offsetWidth - marginOffset;
        }
        if (left < marginOffset) {
            left = marginOffset;
        }

        const maxHeight = 200;
        let top = parent.offsetTop + parent.offsetHeight + marginOffset;
        if (top + list.offsetHeight > document.body.offsetHeight) {
            top = parent.offsetTop - (Math.min(list.offsetHeight, maxHeight) + marginOffset);
        }

        list.style.left = `${left}px`;
        list.style.top = `${top}px`;
    }, [align]);

    useEffect(() => {
        if (!showOptions) return;

        const handleClickOutside = (event: MouseEvent) => {
            if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
                handleVisibilityChange(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [showOptions, handleVisibilityChange]);

    useEffect(() => {
        const handleOtherOpen = (e: Event) => {
            const customEvent = e as CustomEvent<string>;
            if (customEvent.detail !== id) {
                handleVisibilityChange(false);
            }
        };

        window.addEventListener(FLYOUT_OPEN_EVENT, handleOtherOpen);
        return () => window.removeEventListener(FLYOUT_OPEN_EVENT, handleOtherOpen);
    }, [id, handleVisibilityChange]);

    useEffect(() => {
        if (showOptions) {
            window.dispatchEvent(new CustomEvent(FLYOUT_OPEN_EVENT, { detail: id }));
        }

        const list = flyoutContainer.current;
        if (!list) return;

        if (showOptions) {
            updatePosition();
        } else {
            list.style.top = '0';
        }

        list.style.visibility = showOptions ? 'visible' : 'hidden';
    }, [showOptions, id, updatePosition]);

    useEffect(() => {
        if (!showOptions) return;

        window.addEventListener('resize', updatePosition);
        return () => window.removeEventListener('resize', updatePosition);
    }, [showOptions, updatePosition]);

    useEffect(() => {
        if (show !== undefined) {
            setShowOptions(show);
        }
    }, [show]);

    return (
        <div
            ref={rootRef}
            className={combineClassNames(['FlyoutContainer', props.className || ''])}
        >
            <div
                className={combineClassNames(['child', showOptions ? 'active' : ''])}
                onClick={() => handleVisibilityChange(!showOptions)}
            >
                {component}
            </div>
            <div ref={flyoutContainer} className='flyout'>
                {flyout}
            </div>
        </div>
    );
};
