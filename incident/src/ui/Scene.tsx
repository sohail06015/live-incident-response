/** A friendly picture of what this is: people, a drone and one shared map. Decoration only. */
export function Scene() {
  return (
    <svg className="scenery" viewBox="0 0 480 240" aria-hidden="true">
      <rect width="480" height="240" fill="#bfe6ff" />
      <circle cx="404" cy="56" r="26" fill="#ffd34d" />
      <g fill="#ffffff">
        <ellipse cx="92" cy="50" rx="34" ry="12" />
        <ellipse cx="116" cy="42" rx="24" ry="12" />
        <ellipse cx="318" cy="36" rx="28" ry="9" />
      </g>
      <path d="M0 158 Q90 116 190 150 T480 132 V240 H0Z" fill="#7fd0a0" />
      <path d="M0 188 Q130 156 260 184 T480 174 V240 H0Z" fill="#3fae78" />
      <path d="M180 240 Q230 200 206 186 L236 184 Q272 204 244 240Z" fill="#f4e3b8" />
      <g>
        <path d="M262 118h84v66h-84z" fill="#f28b50" />
        <path d="M254 120l50-30 50 30z" fill="#c4502b" />
        <path d="M274 134h16v16h-16zM318 134h16v16h-16z" fill="#fff3c9" />
        <path d="M296 156h16v28h-16z" fill="#7a3318" />
        <path d="M318 96c-10-10-2-18-4-30 14 6 22 22 12 32z" fill="#ff5a36" />
        <path d="M319 95c-4-6 0-10 0-16 7 5 9 11 4 17z" fill="#ffd34d" />
      </g>
      <g className="float">
        <path d="M168 78 L226 98 L160 164 Z" fill="#2f7bf0" opacity="0.22" />
        <g stroke="#17365f" strokeWidth="4" strokeLinecap="round">
          <path d="M146 60l44 20M190 60l-44 20" />
        </g>
        <g fill="#ffffff" stroke="#17365f" strokeWidth="3">
          <ellipse cx="144" cy="57" rx="17" ry="5" />
          <ellipse cx="192" cy="57" rx="17" ry="5" />
        </g>
        <rect x="153" y="60" width="30" height="20" rx="8" fill="#2f7bf0" stroke="#17365f" strokeWidth="3" />
        <circle cx="168" cy="82" r="6" fill="#17365f" />
      </g>
      <g stroke="#ffffff" strokeWidth="4">
        <path d="M388 196c-16-20-20-26-20-36a20 20 0 0 1 40 0c0 10-4 16-20 36z" fill="#e0457b" />
        <circle cx="70" cy="184" r="19" fill="#ffb020" />
        <circle cx="118" cy="204" r="19" fill="#8e5cf0" />
        <circle cx="426" cy="212" r="17" fill="#0f9d8a" />
      </g>
      <circle cx="388" cy="160" r="7" fill="#ffffff" />
      <g fill="#ffffff">
        <circle cx="70" cy="179" r="5.5" />
        <path d="M59 194a11 9 0 0 1 22 0z" />
        <circle cx="118" cy="199" r="5.5" />
        <path d="M107 214a11 9 0 0 1 22 0z" />
        <circle cx="426" cy="207" r="5" />
        <path d="M416 221a10 8 0 0 1 20 0z" />
      </g>
    </svg>
  );
}
