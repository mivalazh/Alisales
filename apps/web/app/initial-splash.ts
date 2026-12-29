/**
 * Critical CSS for the frame-1 brand splash (`#ali-initial-splash`).
 *
 * It is inlined in the document head rather than living in globals.css on
 * purpose: the layer has to paint before the stylesheet is parsed, otherwise a
 * cold app launch shows a white screen until React hydrates. Everything here
 * uses literal brand colours with no custom properties for the same reason.
 *
 * Every session load paints it on every viewport. There is no sessionStorage
 * or cookie skip. The gesture is a light SVG character-turn reveal: the emblem
 * rises, the ALI SALES letters turn in one by one with a springy settle, an
 * orange light sweeps the finished lockup, then the layer reveals the page.
 *
 * Timeline (hard stop at 3000ms CSS + 3200ms client cleanup):
 *   0ms     emblem springs in
 *   70ms    its three strokes arrive in order
 *   220ms   wordmark letters turn in, 55ms apart
 *   790ms   orange light sweeps across the lockup
 *   2450ms  fade out while scaling up a hair
 *   3000ms  hidden by the CSS animation; the node is detached by 3200ms
 *
 * `prefers-reduced-motion: reduce` hides it instantly with display:none and
 * the client cleanup removes the node immediately.
 */
export const INITIAL_SPLASH_CSS = `
/* Paint the document itself before any stylesheet arrives. */
html,body{background:#F4F1EC}
html[data-theme='dark'],html[data-theme='dark'] body{background:#111144}
#ali-initial-splash{position:fixed;inset:0;z-index:300;display:flex;align-items:center;justify-content:center;background:#F4F1EC;pointer-events:none;will-change:opacity,transform;animation:ali-splash-out 3000ms cubic-bezier(.4,0,.2,1) forwards}
html[data-theme='dark'] #ali-initial-splash{background:#111144}
html[data-theme='dark'] #ali-initial-splash .ali-splash-letter{color:#FFFFFF}
html[data-theme='dark'] #ali-initial-splash .ali-splash-letter--sales{color:#F98513}
html[data-theme='dark'] #ali-initial-splash svg path:first-of-type{fill:#FFFFFF}
/* Emblem on top, wordmark directly below it. */
#ali-initial-splash .ali-splash-mark{position:relative;display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:clamp(10px,2.4vw,18px);direction:ltr;overflow:hidden;padding:12px 20px;perspective:760px;animation:ali-splash-mark 680ms cubic-bezier(.34,1.55,.64,1) both}
#ali-initial-splash svg{display:block;height:clamp(56px,11vw,88px);width:auto;overflow:visible;filter:drop-shadow(0 8px 18px rgba(17,17,68,.16))}
#ali-initial-splash svg path{transform-origin:50% 60%;animation:ali-splash-path 560ms cubic-bezier(.34,1.5,.64,1) both}
#ali-initial-splash svg path:nth-child(2){animation-delay:70ms}
#ali-initial-splash svg path:nth-child(3){animation-delay:140ms}
#ali-initial-splash .ali-splash-word{display:inline-flex;align-items:baseline;font-family:Vazirmatn,Tahoma,system-ui,sans-serif;font-size:clamp(22px,4.8vw,34px);font-weight:900;letter-spacing:.14em;white-space:nowrap;transform-style:preserve-3d}
#ali-initial-splash .ali-splash-letter{display:inline-block;color:#111144;opacity:0;transform-origin:50% 50%;backface-visibility:hidden;animation:ali-splash-turn 700ms cubic-bezier(.2,.82,.2,1) both}
#ali-initial-splash .ali-splash-letter--sales{color:#F98513}
#ali-initial-splash .ali-splash-space{display:inline-block;width:.34em}
/* 55ms stagger over ALI then SALES, starting as the emblem settles. */
#ali-initial-splash .ali-splash-letter:nth-child(1){animation-delay:220ms}
#ali-initial-splash .ali-splash-letter:nth-child(2){animation-delay:275ms}
#ali-initial-splash .ali-splash-letter:nth-child(3){animation-delay:330ms}
#ali-initial-splash .ali-splash-letter:nth-child(5){animation-delay:385ms}
#ali-initial-splash .ali-splash-letter:nth-child(6){animation-delay:440ms}
#ali-initial-splash .ali-splash-letter:nth-child(7){animation-delay:495ms}
#ali-initial-splash .ali-splash-letter:nth-child(8){animation-delay:550ms}
#ali-initial-splash .ali-splash-letter:nth-child(9){animation-delay:605ms}
#ali-initial-splash .ali-splash-sweep{position:absolute;top:-25%;bottom:-25%;left:0;width:38%;opacity:0;pointer-events:none;background:linear-gradient(100deg,rgba(249,133,19,0) 0%,rgba(249,133,19,.85) 48%,rgba(255,232,199,.95) 62%,rgba(249,133,19,0) 100%);filter:blur(1px);transform:translateX(-160%) skewX(-18deg);animation:ali-splash-sweep 760ms cubic-bezier(.4,0,.2,1) 790ms both}
@keyframes ali-splash-mark{0%{opacity:0;transform:scale(.9) translateY(10px)}100%{opacity:1;transform:scale(1) translateY(0)}}
@keyframes ali-splash-path{0%{opacity:0;transform:translateY(10px) scale(.96)}100%{opacity:1;transform:translateY(0) scale(1)}}
@keyframes ali-splash-turn{0%{opacity:0;transform:translateY(12px) rotateY(-90deg) scale(.86)}60%{opacity:1}100%{opacity:1;transform:translateY(0) rotateY(0) scale(1)}}
@keyframes ali-splash-sweep{0%{opacity:0;transform:translateX(-160%) skewX(-18deg)}18%{opacity:1}70%,100%{opacity:0;transform:translateX(360%) skewX(-18deg)}}
/* Hold the finished lockup, then reveal the page under it. */
@keyframes ali-splash-out{0%,82%{opacity:1;transform:scale(1);visibility:visible}100%{opacity:0;transform:scale(1.04);visibility:hidden}}
@media (prefers-reduced-motion:reduce){
  /* Instant dismiss, not a shortened fade. */
  #ali-initial-splash{display:none!important;animation:none!important}
}
`;
