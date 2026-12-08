export const composerAnalyticsStyles = String.raw`
.dsh-qa-analytics__trigger{display:inline-flex;flex:none;align-items:center;justify-content:center;gap:4px;min-height:32px;padding:4px 8px;border:0;border-radius:999px;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:16px;font-variant-numeric:tabular-nums;cursor:pointer}
.dsh-qa-analytics__trigger:hover,.dsh-qa-analytics__trigger[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsh-qa-analytics__trigger:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dsh-qa-analytics__trigger:active{transform:translateY(1px)}
.dsh-qa-analytics__trigger svg{flex:none;width:16px;height:16px;fill:none;stroke:var(--dsw-alias-border-l2);stroke-width:1.75}
.dsh-qa-analytics__trigger .dsh-qa-analytics__ring{stroke:var(--dsh-qa-accent,var(--dsw-alias-state-business-primary));stroke-linecap:round}
.dsh-qa-composer__toolbar:has(.dsh-qa-analytics__trigger) .dsh-qa-modes{max-width:55%}
.dsh-qa-composer__toolbar:has(.dsh-qa-analytics__trigger) .dsh-qa-modes__trigger>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-qa-composer-settings__popup.dsh-qa-analytics__popup{width:304px}
.dsh-qa-analytics__heading,.dsh-qa-analytics__note{margin:0;padding:8px 12px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:16px}
.dsh-qa-analytics__heading{font-weight:500}
.dsh-qa-analytics__popup .dsh-qa-analytics__row{gap:8px}
.dsh-qa-analytics__row svg{color:var(--dsw-alias-label-secondary)}
.dsh-qa-analytics__row svg:last-child{width:12px;height:12px}
.dsh-qa-analytics__label{display:grid;flex:1;min-width:0}
.dsh-qa-analytics__label small{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:16px}
.dsh-qa-analytics__value,.dsh-qa-analytics__metrics dd,.dsh-qa-analytics__reading strong{white-space:nowrap;font-variant-numeric:tabular-nums}
.dsh-qa-analytics__value,.dsh-qa-analytics__reading strong{font-weight:500}
.dsh-qa-analytics__reading{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin:4px 12px 0;padding:8px 0;border-top:1px solid var(--dsw-alias-border-l2);font-size:12px;line-height:16px}
.dsh-qa-analytics__reading span,.dsh-qa-analytics__metrics dt{color:var(--dsw-alias-label-secondary)}
.dsh-qa-analytics__reading strong{font-size:14px;line-height:20px}
.dsh-qa-analytics__metrics{display:grid;gap:8px;margin:0;padding:4px 12px 12px;font-size:12px;line-height:16px}
.dsh-qa-analytics__metrics>div{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.dsh-qa-analytics__metrics dt{display:flex;align-items:center;gap:8px}
.dsh-qa-analytics__metrics dd{margin:0}
.dsh-qa-analytics__bar{display:flex;overflow:hidden;height:6px;margin:0 12px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-2)}
.dsh-qa-analytics__bar span,.dsh-qa-analytics__swatch{flex:none;background:var(--dsw-alias-state-business-primary)}
.dsh-qa-analytics__swatch{width:8px;height:8px;border-radius:2px}
.dsh-qa-analytics__popup [data-part=system]{background:var(--dsw-alias-label-dimmed)}
.dsh-qa-analytics__popup [data-part=tools]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 52%,var(--dsw-alias-label-tertiary))}
@media(max-width:440px){.dsh-qa-composer__toolbar:has(.dsh-qa-analytics__trigger){gap:6px}}
@media(pointer:coarse){.dsh-qa-analytics__trigger,.dsh-qa-analytics__popup .dsh-qa-composer-settings__back{min-height:44px}}
`;
