declare module 'virtual:webxdc-apps' {
  /** The webxdc apps Kitepost ships, from web/webxdc/apps.json. */
  const apps: import('./dc/webxdc').WebxdcApp[];
  export default apps;
}
