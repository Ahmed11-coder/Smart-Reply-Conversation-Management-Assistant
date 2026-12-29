import { SIMULATED_NOTICE } from '../domain.js';
import { httpError } from '../httpError.js';

const simulatedAdapter = {
  name: 'simulated',
  deliversToFacebook: false,
  async send() {
    return {
      adapter: 'simulated',
      deliversToFacebook: false,
      deliveryStatus: 'simulated_saved',
    };
  },
};

function messengerNotEnabledAdapter() {
  return {
    name: 'messenger',
    deliversToFacebook: false,
    async send() {
      throw httpError(
        501,
        'إرسال ماسنجر الحقيقي لسه مش متفعل. مفيش رسالة اتبعتت على فيسبوك.',
        'MESSENGER_NOT_ENABLED',
      );
    },
  };
}

export function getAdapter(conversation, config) {
  if (conversation.channel === 'messenger' && config.messagingMode === 'messenger') {
    return messengerNotEnabledAdapter();
  }
  return simulatedAdapter;
}

export function describeMessaging(conversation, config) {
  const realRequested = config.messagingMode === 'messenger';
  return {
    mode: 'simulated',
    deliversToFacebook: false,
    realDeliveryEnabled: false,
    channel: conversation?.channel || 'simulated',
    notice: realRequested
      ? `${SIMULATED_NOTICE} إعداد ماسنجر الحقيقي لسه مش متفعل، فالإرسال فضل جوه التطبيق.`
      : SIMULATED_NOTICE,
  };
}
