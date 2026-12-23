/** The trial build runs without a server, inside a page that blocks location, microphone, downloads and sharing. Controls that need those are not shown. */
export const TRIAL = import.meta.env.VITE_TRIAL === '1';
