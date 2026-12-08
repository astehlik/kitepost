import { t } from '../i18n';
import { callSeconds, callState, type CallMessage } from './calls';

/** What a call message says, like the texts core's update_text() gives it. */
export function callText(m: CallMessage, now = Date.now()): string {
  const incoming = m.from !== 'self';
  const video = m.call.video;
  switch (callState(m, now)) {
    case 'missed':
      return t('call.missed');
    case 'declined':
      return t('call.declined');
    case 'canceled':
      return t('call.canceled');
    case 'completed': {
      const minutes = Math.floor(callSeconds(m.call) / 60);
      const duration =
        minutes === 0 ? t('call.underMinute') : minutes === 1 ? t('call.minute') : t('call.minutes', { n: minutes });
      return `${callTitle(incoming, video)}, ${duration}`;
    }
    default:
      return callTitle(incoming, video);
  }
}

function callTitle(incoming: boolean, video: boolean): string {
  if (incoming) return t(video ? 'call.incomingVideo' : 'call.incoming');
  return t(video ? 'call.outgoingVideo' : 'call.outgoing');
}
