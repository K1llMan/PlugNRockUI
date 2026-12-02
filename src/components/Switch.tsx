import React from 'react';

import '@/css/Switch.css';

export interface SwitchProps extends React.InputHTMLAttributes<HTMLInputElement> {
}

export const Switch: React.FC<SwitchProps> = ({ checked, onChange, ...props }) => {
    return (
        <label className="Switch">
          <input
            type="checkbox"
            checked={checked}
            onChange={onChange}
          />
          <span className="slider" />
        </label>
    )
}