import React from 'react';

import '@/css/IconButton.css';
import { combineClassNames } from '../core/util';

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    on?: boolean
}

export const IconButton: React.FC<IconButtonProps> = ({ on, id, title, onClick, children, ...props }) => {
    return (<button 
        id={id}
        className={combineClassNames(['IconButton', on ? 'on' : '', props.className || ''])}
        style={{ ...props.style }}
        title={title}
        onClick={onClick}
    >
        {children}
    </button>);
}