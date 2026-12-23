/** The trial build runs without a server, inside a page that blocks location, microphone, downloads and sharing. Controls that need those are not shown. */
export const TRIAL = import.meta.env.VITE_TRIAL === '1';
/** Shown inside another site's frame, which never grants location. The same files opened from an address of their own do get it. */
export const BOXED = TRIAL && globalThis.top !== globalThis.self;
