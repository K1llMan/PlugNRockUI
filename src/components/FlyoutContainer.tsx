import React, { useEffect, useState, type ReactNode } from 'react';

import { combineClassNames } from '../core/util';

import '@/css/FlyoutContainer.css';

export interface FlyoutContainerProps extends React.HTMLAttributes<HTMLDivElement> {
    show?: boolean,
    component?: ReactNode,
    flyout?: ReactNode
}

export const FlyoutContainer: React.FC<FlyoutContainerProps> = ({ show, component, flyout, ...props }) => {
    const [showOptions, setShowOptions] = useState(false);
    let flyoutContainer = React.createRef<HTMLDivElement>();

    useEffect(() => {
        let list: HTMLDivElement | null = flyoutContainer.current;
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