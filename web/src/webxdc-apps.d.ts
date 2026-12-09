declare module 'virtual:webxdc-apps' {
  /** The webxdc apps Postmännche ships, from web/webxdc/apps.json. */
  const apps: import('./dc/webxdc').WebxdcApp[];
  export default apps;
}
