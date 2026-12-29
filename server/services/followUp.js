const HOUR = 60 * 60 * 1000;
const WINDOW = 24 * HOUR;

/**
 * Follow-up is a recommendation, not an automatic send.
 * Meta's standard messaging window is 24 hours after the customer's last message.
 * outsideWindow means a real Messenger follow-up should not be sent.
 */
export function assessFollowUp(conversation, now = Date.now()) {
  const lastInboundAt = conversation.lastInboundAt || conversation.last_inbound_at || null;
  const lastMessageAt = conversation.lastMessageAt || conversation.last_message_at || null;
  const lastDirection = conversation.lastDirection || conversation.last_direction || null;
  const snoozedUntil = conversation.snoozedUntil || conversation.snoozed_until || null;
  if (!lastInboundAt) {
    return { eligible: false, withinWindow: true, outsideWindow: false, bucket: null };
  }

  const sinceIn = now - new Date(lastInboundAt).getTime();
  const withinWindow = sinceIn <= WINDOW;
  const closed = conversation.stage === 'order_confirmed' || conversation.stage === 'not_interested';
  const snoozed = Boolean(snoozedUntil) && new Date(snoozedUntil).getTime() > now;
  let bucket = null;
  if (lastDirection === 'out' && lastMessageAt) {
    const sinceOut = now - new Date(lastMessageAt).getTime();
    if (sinceOut >= WINDOW) bucket = '24h';
    else if (sinceOut >= 6 * HOUR) bucket = '6h';
  }

  return {
    eligible: Boolean(bucket) && !closed && !snoozed,
    withinWindow,
    outsideWindow: !withinWindow,
    bucket,
  };
}
