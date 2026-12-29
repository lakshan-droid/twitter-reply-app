import React from 'react';
import { Fit } from '../types';

const HOW: Record<Fit['how'], string> = { product: 'About what we make', topic: 'A topic of ours', fun: 'Just for fun', none: 'Not for us' };
export const FIT_PASS = 6;

/** How a trend or post relates to us: the score, the account it suits, and one line that says why. */
export const FitLine: React.FC<{ fit: Fit }> = ({ fit }) => {
  const fits = fit.score >= FIT_PASS;
  return (
    <div className="ft-line">
      <p className="ft-head">
        <b className={fits ? 'yes' : undefined}>Fit {fit.score}/10</b>
        <span>{HOW[fit.how]}</span>
        {fits && <span>Best for {fit.name}</span>}
      </p>
      <p>{fit.line}</p>
    </div>
  );
};
