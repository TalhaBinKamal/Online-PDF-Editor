import React from 'react';

export const BrandLogo: React.FC = () => (
  <span className="brand-badge" aria-hidden="true">
    <svg viewBox="0 0 64 64" fill="none">
      <path d="M18 10h19l11 11v33H18z" fill="#fff" />
      <path d="M37 10v11h11z" fill="#9fd8cd" />
      <path d="M25 31h16M25 38h16M25 45h9" stroke="#0b7a6b" strokeWidth="3.5" strokeLinecap="round" />
    </svg>
  </span>
);
