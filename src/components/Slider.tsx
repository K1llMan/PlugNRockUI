import React from 'react';

import '@/css/Slider.css';

export interface SliderProps extends React.InputHTMLAttributes<HTMLInputElement> {
    changeValue?: (value: number) => void
}

export const Slider: React.FC<SliderProps> = ({ min, max, step, value, disabled, changeValue, ...props }) => {
    const ref = React.createRef<HTMLInputElement>();
    const getProgress = (val: number) => (val - min) / (max - min) * 100;
    const change = (value: number) => {
        if (!ref.current)
            return;

        ref.current.style.setProperty('--progress', `${getProgress(value)}%`);
        changeValue?.(value);
    };

    return (<input 
        ref={ref}
        disabled={disabled}
        className="Slider" 
        style={{ ...props.style, '--progress': `${getProgress(value)}%` }}
        type="range"
        min={min} 
        max={max} 
        step={step}
        value={value} 
        onChange={(e) => change(+e.target.value)}
    />);
}